"""Candidate page endpoints: the profile, interviews and feedback, documents and activity.

Each endpoint first checks that the user can read the Job Applicant. Interviews,
feedback and offers are read through `frappe.get_list`, so their own permissions
apply: a user who cannot read them gets None for that part.

The candidate's stage is `custom_nh_stage`, one of the stages of their job (see
`next_hire.utils.pipeline`). The journey shows the job's stages (see `_journey`).
"""

import inspect
import json
from html import unescape

import frappe
from frappe import _
from frappe.desk.doctype.notification_log.notification_log import (
	enqueue_create_notification,
	get_title,
	get_title_html,
)
from frappe.desk.notifications import extract_mentions, notify_mentions
from frappe.utils import cint, flt, get_fullname, now_datetime, strip_html
from frappe.utils.html_utils import sanitize_html

from next_hire.api.evaluation import evaluation_score, feedback_answers
from next_hire.utils import (
	NOT_CANCELLED,
	SUBMITTED,
	accepted_invites,
	applicant_status_options,
	candidate_replies,
	feedback_reminders,
	first_assignee,
	interview_ended,
	interview_panels,
	interview_rounds,
	number_format,
	page_size,
	round_of,
	submitted_feedback,
	user_info,
)
from next_hire.utils.constants import (
	COMMENT,
	COMMENT_NOTE,
	COMMUNICATION,
	CONTACT,
	EMAIL_TEMPLATE,
	EMPLOYEE,
	EXPECTED_SKILL_SET,
	FILE,
	HIRING_MANAGERS_FIELD,
	HR_SETTINGS,
	INTERVIEW,
	INTERVIEW_FEEDBACK,
	INTERVIEW_TYPE,
	INTERVIEW_TYPE_QUESTION,
	INTERVIEW_UNDECIDED,
	JOB_APPLICANT,
	JOB_HIRING_MANAGER,
	JOB_OFFER,
	JOB_OPENING,
	NOTIFICATION_MENTION,
	SKILL_ASSESSMENT,
	STAGE_EMAIL_AUTO,
	STAGE_LOG,
	STATUS_LOG,
	SYSTEM_MANAGER,
	SYSTEM_USER,
	TODO,
	TODO_OPEN,
	USER,
)
from next_hire.utils.email import outgoing_accounts, preferred_sender, template_sender
from next_hire.utils.field_layout import CONTACT_FIELDS, SALARY_FIELDS, editable_in, panel_sections
from next_hire.utils.offer import existing_offer, offer_defaults, offer_exists_message
from next_hire.utils.pipeline import email_context, is_assignment_link, job_stages, queue_stage_emails
from next_hire.utils.resume import applicant_skills, is_reading, reread
from next_hire.utils.settings import get_settings

RATING_STARS = 5
MAX_INTERVIEWS = 50
MAX_DOCUMENTS = 100
MAX_ACTIVITY = 100
MAX_OTHER_APPLICATIONS = 20
# Status Log rows read for the status history. A candidate changes status a few times.
MAX_STATUS_CHANGES = 200
TEXT_LENGTH = 600

UTM_PARTS = ("source", "medium", "campaign", "term", "content")
UTM_FIELDS = tuple(f"custom_nh_utm_{part}" for part in UTM_PARTS)
ASSIGNMENT_FIELDS = ("custom_nh_assignment_deadline", "custom_nh_assignment_link")

FRAPPE_NOTIFIES_EDITED_MENTIONS = "previous_content" in inspect.signature(notify_mentions).parameters

APPLICANT_FIELDS = [
	"name",
	"applicant_name",
	"email_id",
	"phone_number",
	"country",
	"designation",
	"job_title",
	"status",
	"source",
	"source_name",
	"employee_referral",
	"applicant_rating",
	"cover_letter",
	"resume_attachment",
	"resume_link",
	"currency",
	"lower_range",
	"upper_range",
	"creation",
	"modified",
	"owner",
	"_assign",
	"custom_nh_stage",
	"custom_nh_stage_since",
	"custom_nh_skills",
	"custom_nh_match_score",
	"custom_nh_match_details",
	"custom_nh_resume_flags",
	"custom_nh_current_title",
	"custom_nh_current_company",
	"custom_nh_notice_period",
	"custom_nh_previous_application",
	"custom_nh_rejection_reason",
	"custom_nh_application_answers",
	*ASSIGNMENT_FIELDS,
	*UTM_FIELDS,
]

ANSWERS_FIELD = ("custom_nh_application_answers",)
PROFILE_FIELDS = ("custom_nh_current_title", "custom_nh_current_company", "custom_nh_notice_period")

# The fields the profile panel edits in place, as Desk's form does. Saved with
# `frappe.client.set_value`, so Frappe checks the permissions and validates.
EDITABLE_FIELDS = (
	*CONTACT_FIELDS,
	"country",
	"designation",
	*SALARY_FIELDS,
	"source",
	"source_name",
	*PROFILE_FIELDS,
	# The Overview tab's resume menu: upload, replace or remove the file, set or clear the link.
	"resume_attachment",
	"resume_link",
	# The Overview tab's Assignment card.
	*ASSIGNMENT_FIELDS,
)


@frappe.whitelist(methods=["GET"])
def get_candidate(name: str) -> dict:
	"""The profile: applicant fields, the job, the stage journey and the latest email.

	Contact details and emails go only to users who may email the candidate
	(`can_email`); in stock HRMS those are the recruiting roles, so an interviewer who
	can read applicants on a site does not get them. The expected salary goes only to
	users who may read the salary fields (`can_see_salary`): the fields' permission
	level, as Desk shows them. A site that keeps salary on level 1 and gives level 1
	read to a role (for example "Interviewer with Salary Access") decides it there.
	"""
	_check_applicant(name)
	applicant = frappe.db.get_value(JOB_APPLICANT, name, APPLICANT_FIELDS, as_dict=True)
	other_applications = _other_applications(name, applicant.email_id)
	can_email = _can_email(name)
	if not can_email:
		applicant.update({field: None for field in CONTACT_FIELDS})
	can_see_salary = _can_read_fields(SALARY_FIELDS)
	if not can_see_salary:
		applicant.update({field: None for field in SALARY_FIELDS})
	history = _status_history(applicant)
	assignee = first_assignee(applicant._assign)
	can_write = bool(frappe.has_permission(JOB_APPLICANT, "write", doc=name))
	layout = panel_sections(name, can_email, can_see_salary, can_write)
	return {
		**{
			field: applicant[field]
			for field in APPLICANT_FIELDS
			if field not in ("owner", "_assign") and not field.startswith("custom_nh_")
		},
		**{field: applicant[field] for field in PROFILE_FIELDS},
		"stage": applicant.custom_nh_stage,
		"stage_since": applicant.custom_nh_stage_since,
		"stages": _stages(applicant.job_title),
		# The site's Job Applicant statuses, for Change status.
		"statuses": applicant_status_options(),
		"skills": applicant_skills(applicant),
		"match": _match(applicant),
		# What `resume_check` found in the resume or cover letter, for the Skills and match section.
		"resume_flags": _json(applicant.custom_nh_resume_flags) or [],
		"cover_letter": unescape(strip_html(applicant.cover_letter or "")).strip() or None,
		"job": _job(applicant.job_title),
		"referrer": _referrer(applicant.source_name),
		# The recruiter who handles the candidate: their first assignment, the Owner of Candidates.
		"assignee": user_info([assignee]).get(assignee) if assignee else None,
		# Only the hiring team (who may edit the candidate) sees why they were rejected.
		"rejection_reason": applicant.custom_nh_rejection_reason if can_write else None,
		"assignment_deadline": applicant.custom_nh_assignment_deadline,
		"assignment": _assignment(applicant),
		"previous_application": _previous_application(applicant.custom_nh_previous_application),
		"other_applications": other_applications,
		# The application form's answers that no Job Applicant field holds, in order.
		# Only for users who may read the field's permission level, as with the salary.
		"answers": _answers(applicant.custom_nh_application_answers)
		if _can_read_fields(ANSWERS_FIELD)
		else [],
		"utm": {
			part: applicant[f"custom_nh_utm_{part}"]
			for part in UTM_PARTS
			if applicant[f"custom_nh_utm_{part}"]
		},
		"journey": _journey(applicant),
		"status_since": history[-1]["on"] if history else applicant.creation,
		"can_write": can_write,
		"reading": is_reading(name),
		"can_email": can_email,
		"can_see_salary": can_see_salary,
		# The candidate's open Job Offer for this job and designation (View job offer), when
		# the user may read offers, and whether they may make one (Create job offer).
		"offer": _offer(name),
		"can_create_offer": can_write and bool(frappe.has_permission(JOB_OFFER, "create")),
		# How the expected salary's currency writes numbers ("#,##,###.##" for INR), as Desk does.
		"salary_format": number_format(applicant.currency) if can_see_salary else None,
		# The user's side panel sections (Candidate Field Layout), each field with its value.
		"layout": layout,
		# The fields this user may edit in the profile panel.
		"editable": _editable_fields(name, can_email, editable_in(layout)),
		# Ask "Send the stage emails?" when moving to a stage with email (Next Hire Settings).
		"ask_stage_emails": get_settings().stage_email_mode != STAGE_EMAIL_AUTO,
	}


def _offer(name: str) -> dict | None:
	if not frappe.has_permission(JOB_OFFER, "read"):
		return None
	offer = existing_offer(name)
	if not offer or not frappe.has_permission(JOB_OFFER, "read", doc=offer.name):
		return None
	return {"name": offer.name, "status": offer.status, "docstatus": offer.docstatus}


@frappe.whitelist(methods=["GET"])
def get_other_applications(name: str) -> dict:
	"""The candidate's other applications (`_other_applications`), for an app that lists
	them on the Job Applicant form in Desk."""
	_check_applicant(name)
	return _other_applications(name, frappe.db.get_value(JOB_APPLICANT, name, "email_id"))


@frappe.whitelist(methods=["GET"])
def get_offer_defaults(name: str) -> dict:
	"""The values a new Job Offer to the candidate starts with, for Create job offer.
	Refuses, naming the offer, when the candidate already has an open offer for this job
	and designation. Read on the candidate and create on Job Offer."""
	_check_applicant(name)
	frappe.has_permission(JOB_OFFER, "create", throw=True)
	offer = existing_offer(name)
	if offer:
		frappe.throw(offer_exists_message(offer, name), title=_("Job Offer exists"))
	return offer_defaults(name)


@frappe.whitelist(methods=["POST"])
def set_owner(name: str, user: str | None = None) -> dict | None:
	"""Make `user` the candidate's owner: their one open assignment (ToDo), as Add
	candidate sets it and the Candidates list shows it. The other open assignments are
	closed. Without `user`, the candidate has no owner. Returns the new owner."""
	_check_applicant(name)
	frappe.has_permission(JOB_APPLICANT, "write", doc=name, throw=True)
	# A user ID only: a filter list here would match users by pattern.
	if user is not None and not isinstance(user, str):
		frappe.throw(_("Pick one user"), frappe.ValidationError)
	if user and not frappe.db.exists(USER, {"name": user, "enabled": 1, "user_type": SYSTEM_USER}):
		frappe.throw(_("User {0} does not exist, is disabled or is not a desk user").format(user))
	# Frappe's assign_to shares the candidate with an assignee who cannot read it so we will refuse instead.
	if user and not frappe.has_permission(JOB_APPLICANT, "read", doc=name, user=user):
		frappe.throw(_("{0} cannot see this candidate").format(user), frappe.PermissionError)
	from frappe.desk.form.assign_to import add, remove

	current = frappe.get_all(
		TODO,
		filters={"reference_type": JOB_APPLICANT, "reference_name": name, "status": TODO_OPEN},
		pluck="allocated_to",
	)
	for other in set(current) - {user}:
		remove(JOB_APPLICANT, name, other)
	if user and user not in current:
		add({"assign_to": [user], "doctype": JOB_APPLICANT, "name": name})
	return user_info([user]).get(user) if user else None


@frappe.whitelist(methods=["GET"])
def get_interviews(name: str) -> dict:
	"""The candidate's interviews with their panel and feedback, newest first.

	`interviews` is None when the user cannot read Interview. Feedback lists only what
	the user may read. The panel shows who submitted, from `submitted_feedback`, so a
	reviewer who cannot read the others' feedback still sees who is pending.
	"""
	_check_applicant(name)
	interviews = _interviews(name) if frappe.has_permission(INTERVIEW, "read") else None
	return {
		"interviews": interviews,
		# The candidate's round types whose evaluation form is still empty, and whether
		# the user may set forms up (the Evaluation tab offers it).
		"empty_forms": _empty_forms(
			{row["interview_type"] for row in interviews or [] if row["interview_type"]}
		),
		"can_edit_forms": bool(frappe.has_permission(INTERVIEW_TYPE, "write")),
	}


def _empty_forms(types: set[str]) -> list[str]:
	"""The Interview Types with no skill and no question on their evaluation form. Read
	without permissions: only whether the rows exist."""
	if not types:
		return []
	filled = set(
		frappe.get_all(
			EXPECTED_SKILL_SET,
			filters={"parent": ["in", list(types)], "parenttype": INTERVIEW_TYPE},
			pluck="parent",
			distinct=True,
		)
	) | set(
		frappe.get_all(
			INTERVIEW_TYPE_QUESTION,
			filters={"parent": ["in", list(types)], "parenttype": INTERVIEW_TYPE},
			pluck="parent",
			distinct=True,
		)
	)
	return sorted(types - filled)


@frappe.whitelist(methods=["GET"])
def get_documents(name: str) -> dict:
	"""Files attached to the candidate, newest first, and the assignment links.

	Reads File without its doctype permissions, the same as the Desk form sidebar
	(`frappe.desk.form.load.get_attachments`): attachments follow the permission of
	the document they are attached to, which `_check_applicant` checked.
	"""
	_check_applicant(name)
	resume = frappe.db.get_value(JOB_APPLICANT, name, ["resume_attachment", *ASSIGNMENT_FIELDS], as_dict=True)
	files = frappe.get_all(
		FILE,
		fields=["name", "file_name", "file_url", "file_size", "is_private", "creation", "owner"],
		filters={"attached_to_doctype": JOB_APPLICANT, "attached_to_name": name},
		order_by="creation desc",
		limit=MAX_DOCUMENTS,
	)
	return {
		"assignment_links": _assignment(resume)["links"],
		"rows": [
			{
				"name": row.name,
				"file_name": row.file_name or row.file_url,
				"file_url": row.file_url,
				"size": cint(row.file_size),
				"is_private": cint(row.is_private),
				"added_on": row.creation,
				"is_resume": bool(resume.resume_attachment) and row.file_url == resume.resume_attachment,
			}
			for row in files
		],
	}


@frappe.whitelist(methods=["GET"])
def get_activity(name: str, limit: int = 50, kinds: str | list | None = None) -> dict:
	"""What happened to the candidate, newest first: application, status and stage changes,
	notes, emails, interviews, feedback and offers. At most `limit` items. `kinds` keeps
	only those kinds (the Activity tab's categories), still `limit` of them."""
	_check_applicant(name)
	limit = page_size(limit, MAX_ACTIVITY)
	kinds = set(frappe.parse_json(kinds) if isinstance(kinds, str) else kinds or [])
	applicant = frappe.db.get_value(
		JOB_APPLICANT, name, ["name", "creation", "owner", "status"], as_dict=True
	)
	items = [{"kind": "applied", "on": applicant.creation, "by": applicant.owner}]
	items += [
		{"kind": "status", "on": row["on"], "by": row["by"], "from": row["from"], "to": row["status"]}
		for row in _status_history(applicant)
		if row["from"]
	]
	# Stage moves, from the Stage Log. Its first row (no from_stage) is the application.
	items += [
		{
			"kind": "stage",
			"on": row.changed_on,
			"by": row.changed_by,
			"from": row.from_stage,
			"to": row.to_stage,
		}
		for row in frappe.get_list(
			STAGE_LOG,
			fields=["changed_on", "changed_by", "from_stage", "to_stage"],
			filters={"applicant": name, "from_stage": ["is", "set"]},
			order_by="changed_on desc",
			limit=limit,
		)
	]
	items += _notes(name, limit)
	if _can_email(name):
		items += _emails(name, limit)
	if frappe.has_permission(INTERVIEW, "read"):
		items += _interview_activity(name, limit)
	if frappe.has_permission(INTERVIEW_FEEDBACK, "read"):
		items += _feedback_activity(name, limit)
	if frappe.has_permission(JOB_OFFER, "read"):
		items += [
			{"kind": "offer", "on": row.creation, "by": row.owner, "status": row.status}
			for row in frappe.get_list(
				JOB_OFFER,
				fields=["creation", "owner", "status"],
				filters=[["job_applicant", "=", name], NOT_CANCELLED],
				order_by="creation desc",
				limit=limit,
			)
		]

	if kinds:
		items = [item for item in items if item["kind"] in kinds]
	items.sort(key=lambda item: str(item["on"]), reverse=True)
	items = items[:limit]
	return {"items": items, "people": user_info(item["by"] for item in items)}


@frappe.whitelist(methods=["POST"])
def update_note(name: str, content: str) -> None:
	"""Change the user's own note. The people tagged by the edit are notified."""
	note = _note(name)
	doc = frappe.get_doc(COMMENT, note.name)
	before = set(extract_mentions(doc.content or ""))
	doc.content = content
	doc.save(ignore_permissions=True)
	if FRAPPE_NOTIFIES_EDITED_MENTIONS:
		return
	added = [user for user in dict.fromkeys(extract_mentions(doc.content or "")) if user not in before]
	if added:
		_notify_mentions(doc, added)


@frappe.whitelist(methods=["POST"])
def delete_note(name: str) -> None:
	"""Delete the user's own note (a System Manager deletes anyone's)."""
	note = _note(name, deleting=True)
	frappe.delete_doc(COMMENT, note.name, ignore_permissions=True)


@frappe.whitelist(methods=["GET"])
def get_email(name: str, communication: str) -> dict:
	"""One email of the candidate in full, for "Read more" in Activity and a reminder's
	"Reminded" link. The same checks as the Activity list: the candidate can be read and
	emailed, and the email is one of `_email_references`. The content is shown as HTML,
	so it is sanitized."""
	_check_applicant(name)
	if not _can_email(name):
		frappe.throw(_("Not permitted to read the emails of {0}").format(name), frappe.PermissionError)
	row = None
	for reference in _email_references(name):
		row = frappe.db.get_value(
			COMMUNICATION,
			{"name": communication, "communication_type": "Communication", **reference},
			[
				"communication_date",
				"creation",
				"sent_or_received",
				"sender",
				"sender_full_name",
				"recipients",
				"subject",
				"content",
			],
			as_dict=True,
		)
		if row:
			break
	if not row:
		frappe.throw(_("Email {0} not found").format(communication), frappe.DoesNotExistError)
	return {
		"on": row.communication_date or row.creation,
		"sent": row.sent_or_received == "Sent",
		"sender": row.sender_full_name or row.sender,
		"sender_email": row.sender,
		"recipients": row.recipients,
		"subject": row.subject,
		"message": sanitize_html(row.content or ""),
	}


@frappe.whitelist(methods=["GET"])
def get_email_options(name: str) -> dict:
	"""What Send email offers besides the addresses: the accounts the email can go out
	from (every Email Account with Enable Outgoing on, as Desk's From list) and the
	one to start with: the Outgoing Email Account of Next Hire Settings, else the
	user's own, else the site's default. Only users who may email the candidate."""
	_check_applicant(name)
	if not _can_email(name):
		frappe.throw(_("Not permitted to email {0}").format(name), frappe.PermissionError)
	accounts = outgoing_accounts()
	return {"accounts": accounts, "default": preferred_sender(accounts)}


@frappe.whitelist(methods=["GET"])
def render_email_template(name: str, template: str) -> dict:
	"""An Email Template rendered for the candidate, for Send email's Template picker:
	the subject and the message (sanitized HTML), with the same context as a stage email
	(`pipeline.email_context`), and the sender address the template names, if any.
	The user needs email on the candidate and read on the template."""
	if not isinstance(template, str) or not template:
		frappe.throw(_("Pick an Email Template"))
	_check_applicant(name)
	if not _can_email(name):
		frappe.throw(_("Not permitted to email {0}").format(name), frappe.PermissionError)
	frappe.has_permission(EMAIL_TEMPLATE, "read", doc=template, throw=True)
	doc = frappe.get_doc(JOB_APPLICANT, name)
	row = next((row for row in job_stages(doc.job_title) if row.stage == doc.get("custom_nh_stage")), None)
	context = _preview_context(email_context(doc, row), doc)
	template_doc = frappe.get_doc(EMAIL_TEMPLATE, template)
	rendered = template_doc.get_formatted_email(context)
	return {
		"subject": rendered["subject"],
		"message": sanitize_html(rendered["message"] or ""),
		"sender": template_sender(template_doc, context),
	}


def _preview_context(context: dict, doc) -> dict:
	"""The stage email context for a preview the user asked for, not one the system
	sends: the applicant fields of a permission level the user cannot read are left
	out, at the top level and in `job_applicant`, and the job is left out when the
	user cannot read it. The sent email still renders whole."""
	meta = frappe.get_meta(JOB_APPLICANT)
	levels = meta.get_permlevel_access("read")
	hidden = {df.fieldname for df in meta.fields if df.permlevel not in levels}
	for fieldname in hidden:
		context.pop(fieldname, None)
	context["job_applicant"] = frappe._dict(
		{field: value for field, value in doc.as_dict().items() if field not in hidden}
	)
	if context.get("job_opening") and not frappe.has_permission(JOB_OPENING, "read", doc=doc.job_title):
		context["job_opening"] = None
	return context


@frappe.whitelist(methods=["GET"])
def search_email_addresses(name: str, txt: str = "", limit: int = 10) -> list[dict]:
	"""Addresses for Send email's To, Cc and Bcc pickers, as Desk suggests them: the
	candidate, then enabled desk users (Desk's `search_link`, when the user may select User)
	and Contacts (when the user may read them) whose name or address matches `txt`. Each
	row: `email`, `label`, `image`. Only users who may email the candidate."""
	_check_applicant(name)
	if not _can_email(name):
		frappe.throw(_("Not permitted to email {0}").format(name), frappe.PermissionError)
	txt = txt.strip() if isinstance(txt, str) else ""
	limit = page_size(limit, 20)
	rows: dict[str, dict] = {}

	def add(email: str | None, label: str | None, image: str | None = None) -> None:
		email = (email or "").strip().lower()
		if email and "@" in email and email not in rows and len(rows) < limit:
			rows[email] = {"email": email, "label": (label or "").strip() or email, "image": image}

	applicant = frappe.db.get_value(JOB_APPLICANT, name, ["applicant_name", "email_id"], as_dict=True)
	if applicant and (not txt or txt.lower() in f"{applicant.applicant_name} {applicant.email_id}".lower()):
		add(applicant.email_id, applicant.applicant_name)
	if frappe.has_permission(USER, "select"):
		from frappe.desk.search import search_link

		users = [
			user["value"]
			for user in search_link(
				USER, txt, filters={"enabled": 1, "user_type": SYSTEM_USER}, page_length=limit
			)
		]
		# One query for the found users' email, name and photo. A user's ID is the email they
		# were created with, so send to their email now.
		people = {}
		if users:
			for row in frappe.get_all(
				USER, filters={"name": ["in", users]}, fields=["name", "email", "full_name", "user_image"]
			):
				people[row.name] = row
		for user in users:
			if person := people.get(user):
				add(person.email, person.full_name, person.user_image)
	if txt and len(rows) < limit and frappe.has_permission(CONTACT, "read"):
		from frappe.email import get_contact_list

		for contact in get_contact_list(txt, page_length=limit):
			add(contact.get("value"), contact.get("description"))
	return list(rows.values())


def _stages(job: str | None) -> list[dict]:
	"""The stages of the candidate's job, in order, with their time limits and whether
	entering them sends an email."""
	return [
		{
			"stage": row.stage,
			"time_limit": cint(row.time_limit) or None,
			"has_email": bool(row.candidate_email_template or row.team_email_template),
		}
		for row in job_stages(job)
	]


@frappe.whitelist(methods=["POST"])
def set_stage(name: str, stage: str, send_emails: int | str | None = None) -> dict:
	"""Move the candidate to a stage of their job. `send_emails` (1 or 0) is the user's
	answer to "Send the stage emails?"; without it, Next Hire Settings decide.
	The save checks write permission and that the stage is one of the job's.
	Returns `interview`: the Interview the stage created, or None, and `emails_skipped`:
	the stage emails were wanted but the site has no outgoing Email Account."""
	doc = frappe.get_doc(JOB_APPLICANT, name)
	doc.custom_nh_stage = stage
	if send_emails is not None and send_emails != "":
		doc.flags.send_stage_emails = bool(cint(send_emails))
	doc.save()
	return {
		"interview": doc.flags.get("stage_interview"),
		"emails_skipped": bool(doc.flags.get("stage_emails_skipped")),
	}


def _referrer(employee: str | None) -> dict | None:
	"""The employee in Source Name (who referred the candidate, as the careers referral
	link sets it), with their name and photo. Read without Employee permissions: the
	candidate already links the employee, and only the name and photo are shown."""
	if not employee:
		return None
	row = frappe.db.get_value(EMPLOYEE, employee, ["employee_name", "image"], as_dict=True) or {}
	return {"employee": employee, "name": row.get("employee_name") or employee, "image": row.get("image")}


def _match(applicant: frappe._dict) -> dict:
	"""The match score and each provider's result. The score is None, not 0, when no
	provider could score the candidate: a Percent column stores an empty value as 0."""
	providers = _json(applicant.custom_nh_match_details) or []
	return {"score": applicant.custom_nh_match_score if providers else None, "providers": providers}


def _json(value):
	if not value or isinstance(value, list | dict):
		return value
	try:
		return json.loads(value)
	except ValueError:
		return None


def _answers(value) -> list[dict]:
	"""The rows of `custom_nh_application_answers` that have the expected shape: a question and
	an answer, both text. Anything else in the field is left out."""
	rows = _json(value)
	if not isinstance(rows, list):
		return []
	answers = []
	for row in rows:
		if not isinstance(row, dict) or not isinstance(row.get("question"), str) or not row["question"]:
			continue
		answer = row.get("answer")
		answers.append({"question": row["question"], "answer": answer if isinstance(answer, str) else ""})
	return answers


def _can_email(name: str) -> bool:
	return bool(frappe.has_permission(JOB_APPLICANT, "email", doc=name))


def _can_read_fields(fieldnames: tuple[str, ...]) -> bool:
	"""The user may read every one of these Job Applicant fields: their permission
	levels. Read on the document itself is checked by `_check_applicant`."""
	meta = frappe.get_meta(JOB_APPLICANT)
	levels = meta.get_permlevel_access("read")
	return all(
		(df := meta.get_field(fieldname)) is None or df.permlevel in levels for fieldname in fieldnames
	)


def _editable_fields(name: str, can_email: bool, extra: list[str] | tuple = ()) -> list[str]:
	"""EDITABLE_FIELDS and `extra` (the side panel's fields) the user may change: write
	on the candidate, and each field's permission level for write, as Desk allows.
	Contact details only for users who see them. A Link field also needs select on the
	doctype it links to, or its picker has nothing to offer (an Interviewer cannot read
	Job Applicant Source in stock HRMS)."""
	if not frappe.has_permission(JOB_APPLICANT, "write", doc=name):
		return []
	meta = frappe.get_meta(JOB_APPLICANT)
	levels = meta.get_permlevel_access("write")
	return [
		fieldname
		for fieldname in dict.fromkeys((*EDITABLE_FIELDS, *extra))
		if (df := meta.get_field(fieldname))
		and df.permlevel in levels
		and not df.read_only
		and (can_email or fieldname not in CONTACT_FIELDS)
		and (df.fieldtype != "Link" or frappe.has_permission(df.options, "select"))
	]


def _check_applicant(name: str) -> None:
	if not frappe.db.exists(JOB_APPLICANT, name):
		frappe.throw(_("Job Applicant {0} not found").format(name), frappe.DoesNotExistError)
	frappe.has_permission(JOB_APPLICANT, "read", doc=name, throw=True)


def _job(job_name: str | None) -> dict | None:
	if not job_name or not frappe.has_permission(JOB_OPENING, "read", doc=job_name):
		return None
	job = frappe.db.get_value(JOB_OPENING, job_name, ["name", "job_title", "salary_per"], as_dict=True)
	if not job:
		return None
	# The job's pay period: Job Applicant has none, so the expected salary reads it from the job.
	return {"name": job.name, "title": job.job_title or job.name, "salary_per": job.salary_per}


def _assignment(applicant: frappe._dict) -> dict:
	"""The candidate's assignment: when it is due and the links to their work. Links a
	browser would run as code are left out (`is_assignment_link`)."""
	lines = (applicant.custom_nh_assignment_link or "").splitlines()
	return {
		"deadline": applicant.custom_nh_assignment_deadline,
		"links": [link for line in lines if (link := line.strip()) and is_assignment_link(link)],
	}


def _deciders(applicant: str, jobs: set[str]) -> dict:
	"""Who decides an interview, on the Interview tab: System Managers, users with the
	hiring manager role of Next Hire Settings and the candidate's owner (`anyone`), and
	the hiring managers of each job (`jobs`). Others see the status only. Write
	permission on the Interview is still needed."""
	user = frappe.session.user
	roles = set(frappe.get_roles(user))
	role = get_settings().hiring_manager_role
	owner = first_assignee(frappe.db.get_value(JOB_APPLICANT, applicant, "_assign"))
	rows = (
		frappe.get_all(
			JOB_HIRING_MANAGER,
			filters={
				"parent": ["in", list(jobs)],
				"parenttype": JOB_OPENING,
				"parentfield": HIRING_MANAGERS_FIELD,
			},
			fields=["parent", "user"],
		)
		if jobs
		else []
	)
	managers = {}
	for row in rows:
		managers.setdefault(row.parent, set()).add(row.user)
	return {
		"anyone": SYSTEM_MANAGER in roles or bool(role and role in roles) or owner == user,
		"jobs": managers,
	}


def _previous_application(name: str | None) -> dict | None:
	"""The application this one was added again from (Add from talent pool): its job
	and date, when the user may read it."""
	if not name or not frappe.has_permission(JOB_APPLICANT, "read", doc=name):
		return None
	row = frappe.db.get_value(JOB_APPLICANT, name, ["name", "job_title", "creation"], as_dict=True)
	if not row:
		return None
	job = _job(row.job_title)
	return {"name": row.name, "job_title": job["title"] if job else row.job_title, "applied_on": row.creation}


def _other_applications(name: str, email: str | None) -> dict:
	"""The other applications with the same email, newest first, the ones the user may
	read: the same person applied again or to another job. Found when asked, so a
	deleted application or a changed email never leaves a stale list. `more` when the
	email has more than MAX_OTHER_APPLICATIONS."""
	email = (email or "").strip()
	if not email:
		return {"count": 0, "more": False, "rows": []}
	rows = frappe.get_list(
		JOB_APPLICANT,
		fields=["name", "applicant_name", "job_title", "status", "custom_nh_stage", "creation"],
		filters=[["email_id", "=", email], ["name", "!=", name]],
		order_by="creation desc",
		limit=MAX_OTHER_APPLICATIONS + 1,
	)
	more = len(rows) > MAX_OTHER_APPLICATIONS
	rows = rows[:MAX_OTHER_APPLICATIONS]
	jobs = {row.job_title for row in rows if row.job_title}
	titles = dict(
		frappe.get_list(
			JOB_OPENING, filters={"name": ["in", list(jobs)]}, fields=["name", "job_title"], as_list=True
		)
		if jobs
		else []
	)
	return {
		"count": len(rows),
		"more": more,
		"rows": [
			{
				"name": row.name,
				"applicant_name": row.applicant_name,
				"job_title": row.job_title,
				"job_title_label": titles.get(row.job_title) or row.job_title,
				"status": row.status,
				"stage": row.custom_nh_stage,
				"creation": row.creation,
			}
			for row in rows
		],
	}


def _status_history(applicant: frappe._dict) -> list[dict]:
	"""Each status the candidate had, oldest first, with when and by whom it was set.

	Built from the Status Log (`pipeline.log_status_change`). A candidate from before
	Next Hire has rows only for the changes the backfill found (`patches.fill_status_log`),
	so their first status is the one their first change started from. Without rows, the
	history is the current status since the application.
	"""
	# Status Log is read without its doctype permissions, the same as the Stage Log of
	# the journey. The applicant was checked.
	rows = frappe.get_all(
		STATUS_LOG,
		fields=["from_status", "to_status", "changed_by", "changed_on"],
		filters={"applicant": applicant.name},
		order_by="changed_on asc, creation asc",
		limit=MAX_STATUS_CHANGES,
	)
	changes = [
		{"from": row.from_status, "status": row.to_status, "on": row.changed_on, "by": row.changed_by}
		for row in rows
		if row.from_status and row.from_status != row.to_status
	]
	created = next((row for row in rows if not row.from_status), None)
	first = created.to_status if created else changes[0]["from"] if changes else applicant.status
	history = [{"from": None, "status": first, "on": applicant.creation, "by": applicant.owner}]
	return history + changes


def _journey(applicant: frappe._dict) -> list[dict]:
	"""The candidate journey: the job's stages in order, each once, with when the
	candidate last entered it. Empty when the job has no stages.

	A stage before the current one is done, the current one is current, later ones are
	upcoming. The date is the last Stage Log row that moved the candidate into the
	stage, or `custom_nh_stage_since` for the current stage. A stage the candidate
	skipped, or has not reached, has no date.
	"""
	stages = [row.stage for row in job_stages(applicant.job_title)]
	if not stages:
		return []
	# Stage Log is read without its doctype permissions, the same as the Version rows
	# of the status history. The applicant was checked.
	entered = {
		row.to_stage: row.changed_on
		for row in frappe.get_all(
			STAGE_LOG,
			fields=["to_stage", "changed_on"],
			filters={"applicant": applicant.name},
			order_by="changed_on asc",
		)
	}
	return journey_steps(applicant, stages, entered)


def journey_steps(applicant: frappe._dict, stages: list[str], entered: dict) -> list[dict]:
	"""The journey from loaded data: the job's stages in order, and when the candidate
	last entered each (`to_stage` -> `changed_on`). The Notifications sheet loads these
	for many candidates at once."""
	if not stages:
		return []
	entered = dict(entered)
	current = applicant.custom_nh_stage
	if current and applicant.custom_nh_stage_since:
		entered[current] = applicant.custom_nh_stage_since
	position = stages.index(current) if current in stages else -1
	return [
		{
			"name": stage,
			"on": entered.get(stage),
			"state": "current" if index == position else "done" if index < position else "upcoming",
		}
		for index, stage in enumerate(stages)
	]


def _emails(name: str, limit: int) -> list[dict]:
	"""Emails linked to the candidate, the ones sent about their interviews (the
	feedback and interview reminders, marked with `reminder`) and the ones sent from their
	job offers (the offer letter). The applicant was checked."""
	return email_items(_email_references(name), limit)


def email_items(references: list[dict], limit: int) -> list[dict]:
	"""The emails linked to each of `references` (Communication filters), as Activity
	items, newest first. Reads Communication like the Desk form timeline
	(`get_communication_data`): the caller checked the document they belong to. The Offer
	page's Activity uses it too."""
	rows = [row for reference in references for row in _communications(reference, limit)]
	reminders = _reminder_templates()
	return [
		{
			"kind": "email",
			"on": row.communication_date or row.creation,
			"by": row.owner if row.sent_or_received == "Sent" else None,
			"sent": row.sent_or_received == "Sent",
			"sender": row.sender_full_name or row.sender,
			"sender_email": row.sender,
			"recipients": row.recipients,
			"cc": row.cc,
			"subject": row.subject,
			# The start of the text, for the closed email's line.
			"text": _text(row.content),
			"name": row.name,
			# The email as sent, sanitized: the Activity tab shows it in a sandboxed frame.
			"html": sanitize_html(row.content or ""),
			"reminder": reminders.get(row.email_template)
			if row.reference_doctype == INTERVIEW and row.email_template
			else None,
		}
		for row in rows
	]


def _communications(filters: dict, limit: int) -> list[frappe._dict]:
	return frappe.get_all(
		COMMUNICATION,
		fields=[
			"name",
			"communication_date",
			"creation",
			"owner",
			"sent_or_received",
			"sender",
			"sender_full_name",
			"recipients",
			"cc",
			"subject",
			"content",
			"reference_doctype",
			"email_template",
		],
		filters={**filters, "communication_type": "Communication"},
		order_by="communication_date desc",
		limit=limit,
	)


def _email_references(name: str) -> list[dict]:
	"""What the candidate's emails are linked to, as Communication filters: the applicant,
	and their interviews and job offers the user may read. Activity lists these emails and `get_email`
	opens only these."""
	references = [{"reference_doctype": JOB_APPLICANT, "reference_name": name}]
	interviews = _interview_names(name)
	if interviews:
		references.append({"reference_doctype": INTERVIEW, "reference_name": ["in", interviews]})
	offers = _offer_names(name)
	if offers:
		references.append({"reference_doctype": JOB_OFFER, "reference_name": ["in", offers]})
	return references


def _offer_names(name: str) -> list[str]:
	"""The candidate's job offers the user may read: Send to candidate emails the offer
	letter from the offer."""
	if not frappe.has_permission(JOB_OFFER, "read"):
		return []
	return frappe.get_list(
		JOB_OFFER,
		filters={"job_applicant": name},
		pluck="name",
		limit=MAX_INTERVIEWS,
		order_by="creation desc",
	)


def _interview_names(name: str) -> list[str]:
	"""The candidate's interviews the user may read, cancelled ones too: their emails
	were sent all the same."""
	if not frappe.has_permission(INTERVIEW, "read"):
		return []
	return frappe.get_list(
		INTERVIEW,
		filters={"job_applicant": name},
		pluck="name",
		limit=MAX_INTERVIEWS,
		order_by="creation desc",
	)


def _reminder_templates() -> dict[str, str]:
	"""HR Settings' reminder templates, to the kind of reminder each sends."""
	settings = frappe.db.get_value(
		HR_SETTINGS,
		None,
		["feedback_reminder_notification_template", "interview_reminder_template"],
		as_dict=True,
	)
	if not settings:
		return {}
	templates = {settings.interview_reminder_template: "interview"}
	templates[settings.feedback_reminder_notification_template] = "feedback"
	return {template: kind for template, kind in templates.items() if template}


def _notes(name: str, limit: int, doctype: str = JOB_APPLICANT) -> list[dict]:
	"""Comments on the candidate (or on another `doctype`'s record, a Job Offer). Read
	like the Desk form timeline (`get_comments`); the caller checked the record.
	`html` keeps the @mentions. It is sanitized again here, JSON-looking text too, since
	the page shows it as HTML and a row may not have gone through Comment's `validate`."""
	return [
		{
			"kind": "note",
			"name": row.name,
			"on": row.creation,
			"by": row.owner,
			"text": _text(row.content),
			"html": sanitize_html(row.content or "", always_sanitize=True),
			"edited": row.modified > row.creation,
			"can_edit": _may_change_note(row.owner),
			"can_delete": _may_change_note(row.owner, deleting=True),
		}
		for row in frappe.get_all(
			COMMENT,
			fields=["name", "creation", "modified", "owner", "content"],
			filters={
				"reference_doctype": doctype,
				"reference_name": name,
				"comment_type": COMMENT_NOTE,
			},
			order_by="creation desc",
			limit=limit,
		)
	]


def _may_change_note(owner: str, deleting: bool = False) -> bool:
	"""Only the writer edits a note, as Desk's `update_comment`. The writer or a System
	Manager deletes it, as the Desk timeline offers."""
	user = frappe.session.user
	if user in (owner, "Administrator"):
		return True
	return deleting and SYSTEM_MANAGER in frappe.get_roles(user)


def _note(name: str, deleting: bool = False):
	"""A note on a candidate (or a job offer) the user can read, that the user may change."""
	note = frappe.db.get_value(
		COMMENT, name, ["name", "comment_type", "reference_doctype", "reference_name", "owner"], as_dict=True
	)
	if (
		not note
		or note.comment_type != COMMENT_NOTE
		or note.reference_doctype not in (JOB_APPLICANT, JOB_OFFER)
	):
		frappe.throw(_("Note {0} not found").format(name), frappe.DoesNotExistError)
	if note.reference_doctype == JOB_OFFER:
		frappe.has_permission(JOB_OFFER, "read", doc=note.reference_name, throw=True)
	else:
		_check_applicant(note.reference_name)
	if not _may_change_note(note.owner, deleting):
		frappe.throw(_("Only the person who wrote a note can change it"), frappe.PermissionError)
	return note


def _notify_mentions(note, users: list[str]) -> None:
	"""Frappe's mention notification (`notify_mentions`) for the users added by an edit
	only: the ones tagged before were notified when the note was saved."""
	recipients = frappe.get_all(
		USER,
		filters={"name": ["in", users], "enabled": 1, "user_type": SYSTEM_USER, "allowed_in_mentions": 1},
		pluck="email",
	)
	if not recipients:
		return
	title = get_title(note.reference_doctype, note.reference_name)
	enqueue_create_notification(
		recipients,
		{
			"type": NOTIFICATION_MENTION,
			"document_type": note.reference_doctype,
			"document_name": note.reference_name,
			"source_doctype": COMMENT,
			"source_name": note.name,
			"subject": _("{0} mentioned you in a comment in {1} {2}").format(
				frappe.bold(get_fullname(frappe.session.user)),
				frappe.bold(note.reference_doctype),
				get_title_html(title),
			),
			"from_user": frappe.session.user,
			"email_content": note.content,
		},
	)


def _interview_activity(name: str, limit: int) -> list[dict]:
	return [
		{
			"kind": "interview",
			"on": row.creation,
			"by": row.owner,
			"title": row.interview_type,
			"date": row.scheduled_on,
			"from_time": _time(row.from_time),
			"status": row.status,
		}
		for row in frappe.get_list(
			INTERVIEW,
			fields=["creation", "owner", "interview_type", "scheduled_on", "from_time", "status"],
			filters=[["job_applicant", "=", name], NOT_CANCELLED],
			order_by="creation desc",
			limit=limit,
		)
	]


def _feedback_activity(name: str, limit: int) -> list[dict]:
	rows = frappe.get_list(
		INTERVIEW_FEEDBACK,
		fields=[
			"name",
			"creation",
			"interviewer",
			"interview_type",
			"interview.interview_type as interview_title",
			"result",
			"custom_nh_recommendation",
			"average_rating",
			"feedback",
		],
		filters=[["job_applicant", "=", name], SUBMITTED],
		order_by="creation desc",
		limit=limit,
	)
	answers = feedback_answers([row.name for row in rows])
	return [
		{
			"kind": "feedback",
			"on": row.creation,
			"by": row.interviewer,
			"title": row.interview_title or row.interview_type,
			"result": row.result,
			"recommendation": row.custom_nh_recommendation or None,
			"rating": _feedback_rating(row, answers.get(row.name, [])),
			"text": _text(row.feedback),
		}
		for row in rows
	]


def _interviews(name: str) -> list[dict]:
	interviews = frappe.get_list(
		INTERVIEW,
		fields=[
			"name",
			"interview_type",
			"scheduled_on",
			"from_time",
			"to_time",
			"status",
			"job_opening",
			"job_applicant",
			"docstatus",
		],
		filters=[["job_applicant", "=", name], NOT_CANCELLED],
		order_by="scheduled_on desc, from_time desc",
		limit=MAX_INTERVIEWS,
	)
	names = [row.name for row in interviews]
	panels = interview_panels(names)
	submitted = submitted_feedback(names)
	accepted = accepted_invites(names)
	replies = candidate_replies(names)
	feedback = _feedback(names)
	reminders = feedback_reminders(names)
	can_email = _can_email(name)
	people = user_info(
		[user for panel in panels.values() for user in panel]
		+ [row["interviewer"] for rows in feedback.values() for row in rows]
	)
	rounds = interview_rounds(interviews)
	stage_order = (
		{row.stage: index + 1 for index, row in enumerate(job_stages(interviews[0].job_opening))}
		if interviews
		else {}
	)
	now = now_datetime()
	deciders = _deciders(name, {row.job_opening for row in interviews if row.job_opening})
	may_write = bool(frappe.has_permission(INTERVIEW, "write"))

	rows = []
	for row in interviews:
		panel = panels.get(row.name, [])
		rows.append(
			{
				"name": row.name,
				"title": round_of(row, rounds),
				# The Interview Type holds the evaluation form, so its name is the form's.
				"interview_type": row.interview_type,
				# The round's place among the job's stages ("Round 3"), when the type is a stage's.
				"round": stage_order.get(rounds.get((row.job_opening, row.interview_type))),
				"date": row.scheduled_on,
				"from_time": _time(row.from_time),
				"to_time": _time(row.to_time),
				"status": row.status,
				# The user may set the stock status (Cleared, Rejected...) on a draft
				# interview (`_deciders`). Submitting is left to Desk: it locks the interview.
				"can_set_status": may_write
				and row.docstatus == 0
				and (
					deciders["anyone"] or frappe.session.user in deciders["jobs"].get(row.job_opening, set())
				)
				and bool(frappe.has_permission(INTERVIEW, "write", doc=row.name)),
				# Until it ends, as the Calendar counts it; an interview without a date is still to come.
				"upcoming": row.status in INTERVIEW_UNDECIDED
				and not (row.scheduled_on and interview_ended(row, now)),
				# Feedback is due once it has ended.
				"ended": bool(row.scheduled_on) and interview_ended(row, now),
				"can_evaluate": frappe.session.user in panel
				and row.status in INTERVIEW_UNDECIDED
				and bool(row.scheduled_on)
				and row.scheduled_on <= now.date(),
				"rating": _average_rating(feedback.get(row.name, [])),
				# The candidate's answer to the invite (see `candidate_replies`), or None.
				"candidate_reply": replies.get(row.name),
				"panel": [
					{
						**_person(people, user),
						"submitted": (row.name, user) in submitted,
						"accepted": (row.name, user) in accepted,
						"reminders": _reminders(reminders.get((row.name, user)), can_email),
					}
					for user in panel
				],
				"feedback": [
					{**item, "interviewer": _person(people, item["interviewer"])}
					for item in feedback.get(row.name, [])
				],
			}
		)
	return rows


def _reminders(sent: dict | None, can_email: bool) -> dict | None:
	"""The feedback reminders a panel member got. The email opens only for users who
	may read the candidate's emails (`get_email`)."""
	if not sent:
		return None
	return {**sent, "email": sent["email"] if can_email else None}


def _feedback(interview_names: list[str]) -> dict[str, list[dict]]:
	"""Submitted feedback the user can read, per interview, with the skill ratings."""
	if not interview_names:
		return {}
	rows = frappe.get_list(
		INTERVIEW_FEEDBACK,
		fields=[
			"name",
			"interview",
			"interviewer",
			"result",
			"custom_nh_recommendation",
			"average_rating",
			"feedback",
			"creation",
			"amended_from",
		],
		filters=[["interview", "in", interview_names], SUBMITTED],
		order_by="creation asc",
	)
	first_submitted = _first_submitted(rows)
	skills = {}
	if rows:
		for skill in frappe.get_list(
			SKILL_ASSESSMENT,
			fields=["parent", "skill", "rating"],
			filters=[["parent", "in", [row.name for row in rows]]],
			parent_doctype=INTERVIEW_FEEDBACK,
			order_by="idx asc",
		):
			skills.setdefault(skill.parent, []).append({"skill": skill.skill, "rating": _stars(skill.rating)})

	answers = feedback_answers([row.name for row in rows])
	feedback = {}
	for row in rows:
		feedback.setdefault(row.interview, []).append(
			{
				"name": row.name,
				"interviewer": row.interviewer,
				"result": row.result or None,
				# The 4-level verdict of Next Hire's evaluation form; None for feedback given in Desk.
				"recommendation": row.custom_nh_recommendation or None,
				"answers": answers.get(row.name, []),
				"rating": _feedback_rating(row, answers.get(row.name, [])),
				"comment": unescape(strip_html(row.feedback or "")).strip() or None,
				# An edit cancels and amends the feedback: the first submit, and the edit.
				"submitted_on": first_submitted.get(row.name, row.creation),
				"edited_on": row.creation if row.amended_from else None,
				"skills": skills.get(row.name, []),
			}
		)
	return feedback


# Edits of one feedback followed back to the first submit. A panelist edits a few times at most.
MAX_AMENDMENTS = 20


def _first_submitted(rows: list[frappe._dict]) -> dict[str, str]:
	"""When each edited feedback was first submitted: the creation of the first version
	in its chain of amendments (cancelled feedback the user's own feedback amends).
	Read without permissions: only the dates of earlier versions of readable feedback."""
	first = {row.name: row.amended_from for row in rows if row.amended_from}
	created = {}
	for _step in range(MAX_AMENDMENTS):
		pending = {older for older in first.values() if older and older not in created}
		if not pending:
			break
		for older in frappe.get_all(
			INTERVIEW_FEEDBACK,
			fields=["name", "creation", "amended_from"],
			filters={"name": ["in", list(pending)]},
		):
			created[older.name] = older.creation
			if older.amended_from:
				first.update({name: older.amended_from for name, at in first.items() if at == older.name})
	return {name: created[at] for name, at in first.items() if at in created}


def _person(people: dict, user: str) -> dict:
	return people.get(user) or {"user": user, "full_name": user, "image": None}


def _stars(fraction) -> float | None:
	"""A stock Rating (a fraction of 1) as stars out of 5, to one decimal. None when not rated."""
	return round(flt(fraction) * RATING_STARS, 1) if fraction else None


def _feedback_rating(row, answers: list[dict]) -> float | None:
	"""One feedback's score out of 5, by the Evaluate modal's rule: the average points
	of its answers and its recommendation (`evaluation_score`). Feedback given in Desk
	has neither, so its stock average rating (of the skill ratings) shows as stars."""
	recommendation = row.get("custom_nh_recommendation") or None
	if answers or recommendation:
		return evaluation_score(answers, recommendation)
	return _stars(row.get("average_rating"))


def _average_rating(feedback: list[dict]) -> float | None:
	"""An interview's score: the average of the feedback the user can see, to one decimal."""
	ratings = [item["rating"] for item in feedback if item["rating"] is not None]
	return round(sum(ratings) / len(ratings), 1) if ratings else None


def _time(value) -> str | None:
	"""A Time value as "HH:MM". The database returns a timedelta."""
	if value is None or value == "":
		return None
	text = str(value)
	hours, minutes = text.split(":")[:2]
	return f"{int(hours):02d}:{minutes}"


def _text(html: str | None) -> str | None:
	text = _plain(html)
	if len(text) > TEXT_LENGTH:
		text = text[: TEXT_LENGTH - 1] + "…"
	return text or None


def _plain(html: str | None) -> str:
	return " ".join(unescape(strip_html(html or "")).split())


@frappe.whitelist(methods=["POST"])
def send_stage_emails_now(applicant: str, stage: str) -> None:
	"""Send the stage emails the user chose to send after a move, from the Desk message."""
	frappe.has_permission(JOB_APPLICANT, "write", doc=applicant, throw=True)
	doc = frappe.get_doc(JOB_APPLICANT, applicant)
	row = next((row for row in job_stages(doc.job_title) if row.stage == stage), None)
	if doc.get("custom_nh_stage") != stage or not row:
		frappe.throw(_("The candidate is no longer in stage {0}").format(stage))
	queue_stage_emails(doc, row)


@frappe.whitelist(methods=["POST"])
def refresh_resume(name: str) -> None:
	"""Read resume again: parse the resume and match again now."""
	frappe.has_permission(JOB_APPLICANT, "write", doc=name, throw=True)
	reread(name)


@frappe.whitelist(methods=["GET"])
def get_resume_reading(name: str) -> bool:
	"""Whether Read resume again still runs, for the Candidate page to wait on."""
	frappe.has_permission(JOB_APPLICANT, "read", doc=name, throw=True)
	return is_reading(name)
