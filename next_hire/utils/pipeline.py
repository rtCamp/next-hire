"""Interview pipeline: the stages of each job and the stage of each candidate.

Stages are Interview Stage records. A Job Opening lists its own stages, in order, in
`custom_nh_stages`, each with its people in `team` (email addresses). A Job
Applicant's `custom_nh_stage` must be one of its job's stages.

When the stage changes, Next Hire:
- sets `custom_nh_stage_since`,
- writes a Stage Log row,
- sends the stage's candidate and team emails after the save is committed, or asks
  first, per Next Hire Settings (see `_stage_emails_on_change`),
- calls every `next_hire_stage_changed` hook with (applicant, from_stage, to_stage),
  so another app can add its own steps without changing Next Hire. It runs inside the
  save, before the emails are sent, so a document it creates is in their context.

Stage and reminder emails render with `email_context`; a `next_hire_email_context`
hook can add values to it.
"""

import re
from collections import defaultdict
from datetime import timedelta

import frappe
from frappe import _
from frappe.utils import (
	add_days,
	cint,
	escape_html,
	flt,
	now_datetime,
	strip_html,
	today,
	validate_email_address,
)

from next_hire.utils import applicant_jobs, retry_on_conflict
from next_hire.utils.constants import (
	COMMUNICATION,
	DOCSTATUS_CANCELLED,
	DOCSTATUS_SUBMITTED,
	EMAIL_TEMPLATE,
	INTERVIEW,
	INTERVIEW_STAGE,
	INTERVIEW_TYPE,
	INTERVIEW_TYPE_PANEL,
	INTERVIEW_UNDECIDED,
	JOB_APPLICANT,
	JOB_APPLICANT_REJECTED,
	JOB_OPENING,
	JOB_OPENING_CLOSED,
	JOB_OPENING_OPEN,
	JOB_OPENING_STAGE,
	REJECTION_REASON,
	REQUIRED_SKILLS_FIELD,
	STAFFING_PLAN,
	STAFFING_PLAN_DETAIL,
	STAGE_EMAIL_AUTO,
	STAGE_LOG,
	STATUS_LOG,
)
from next_hire.utils.email import can_send_email, send_template, template_sender
from next_hire.utils.resume import validate_resume_type
from next_hire.utils.settings import closed_statuses, get_settings

STAGE_CHANGED_HOOK = "next_hire_stage_changed"
# Functions called with (applicant, stage_row, context) that return extra template values.
EMAIL_CONTEXT_HOOK = "next_hire_email_context"
# Links a browser runs as code: never kept as an assignment link (`is_assignment_link`).
UNSAFE_SCHEMES = ("javascript:", "data:", "vbscript:")
# The columns of a stage row (Job Opening Stage), on a job and on a pipeline template.
STAGE_COLUMNS = (
	"stage",
	"time_limit",
	"interview_type",
	"team",
	"candidate_email_template",
	"team_email_template",
)


def job_stages(job: str | None) -> list[frappe._dict]:
	"""The stage rows of a job, in order."""
	if not job:
		return []
	return frappe.get_all(
		JOB_OPENING_STAGE,
		fields=[
			"stage",
			"time_limit",
			"interview_type",
			"candidate_email_template",
			"team_email_template",
		],
		filters={"parent": job, "parenttype": JOB_OPENING, "parentfield": "custom_nh_stages"},
		order_by="idx asc",
	)


def stage_team(job: str, stage: str) -> list[str]:
	"""Email addresses of the people of one stage of a job."""
	team = frappe.db.get_value(
		JOB_OPENING_STAGE,
		{"parent": job, "parenttype": JOB_OPENING, "parentfield": "custom_nh_stages", "stage": stage},
		"team",
	)
	return split_emails(team)


def split_emails(text: str | None) -> list[str]:
	"""Addresses from comma, semicolon or line separated text, lowercased, each once."""
	return split_list(text)


def split_list(text: str | None, lower: bool = True) -> list[str]:
	"""Values from comma, semicolon or line separated text, trimmed, each once."""
	values = []
	for part in re.split(r"[,;\n]", text or ""):
		value = part.strip().lower() if lower else part.strip()
		if value and value not in values:
			values.append(value)
	return values


def validate_job_opening(doc, method=None) -> None:
	"""The title is not used by another opening of the company, the stages come from
	the pipeline template when one is picked and the job has none, a stage is in the
	pipeline once, each stage's Team is a list of valid email addresses, stored as
	"a@x.com, b@x.com", the staffing plan covers the job, and the application form
	saves answers to real fields. The required skills start as the designation's."""
	plain_text(doc, "job_title")
	validate_unique_title(doc)
	set_opened_on(doc)
	fill_required_skills(doc)
	apply_pipeline_template(doc)
	validate_stage_rows(doc.get("custom_nh_stages") or [])
	validate_removed_stages(doc)
	validate_staffing_plan(doc)
	validate_application_form(doc)


def set_opened_on(doc) -> None:
	"""Opened On: when the job last opened, from which days open count. A new job opens
	on its posted date (or today); a job set back to Open opens again today."""
	if not doc.meta.has_field("custom_nh_opened_on") or doc.status != JOB_OPENING_OPEN:
		return
	if doc.is_new():
		doc.custom_nh_opened_on = doc.custom_nh_opened_on or doc.posted_on or today()
	elif doc.has_value_changed("status") and (
		not doc.custom_nh_opened_on or doc.get_doc_before_save().status == JOB_OPENING_CLOSED
	):
		# A job approved again after a change of seats or pay keeps its opening (job approval
		# clears it on reopen).
		doc.custom_nh_opened_on = today()


def fill_required_skills(doc) -> None:
	"""A job's required skills start as its designation's skills: on a new job without
	skills, and when the designation changes while the job has no skills or still has
	exactly the old designation's. Skills HR changed for the job are kept. The job form
	does the same when the designation is picked, and asks before replacing changed skills."""
	from next_hire.utils.matching import designation_skills

	if not doc.meta.has_field(REQUIRED_SKILLS_FIELD) or not doc.designation:
		return
	current = [row.skill for row in doc.get(REQUIRED_SKILLS_FIELD) or []]
	if doc.is_new():
		if current:
			return
	elif not doc.has_value_changed("designation"):
		return
	elif current:
		before = doc.get_doc_before_save()
		if not before or not before.designation or current != designation_skills(before.designation):
			return
	doc.set(REQUIRED_SKILLS_FIELD, [{"skill": skill} for skill in designation_skills(doc.designation)])


def validate_removed_stages(doc) -> None:
	"""A stage that still has candidates in the process (not Accepted or Rejected) cannot
	be removed from the job: move them to another stage first, so no candidate is left
	in a stage the job no longer has. Read without permissions: only the counts."""
	if doc.is_new() or not doc.meta.has_field("custom_nh_stages"):
		return
	before = doc.get_doc_before_save()
	if not before:
		return
	kept = {row.stage for row in doc.get("custom_nh_stages") or []}
	removed = [row.stage for row in before.get("custom_nh_stages") or [] if row.stage not in kept]
	if not removed:
		return
	waiting = frappe.get_all(
		JOB_APPLICANT,
		filters={
			"job_title": doc.name,
			"custom_nh_stage": ["in", removed],
			"status": ["not in", closed_statuses()],
		},
		fields=["custom_nh_stage", {"COUNT": "*", "as": "count"}],
		group_by="custom_nh_stage",
		order_by=None,
	)
	if waiting:
		frappe.throw(
			"<br>".join(_move_first(row.custom_nh_stage, row.count) for row in waiting),
			title=_("Stage has candidates"),
		)


def _move_first(stage: str, count: int) -> str:
	if count == 1:
		return _("Move the candidate in {0} to another stage first, then remove it.").format(
			frappe.bold(stage)
		)
	return _("Move the {0} candidates in {1} to another stage first, then remove it.").format(
		count, frappe.bold(stage)
	)


def validate_stage_rows(rows) -> None:
	"""A stage is in the list once, and each Team is valid email addresses, stored as
	"a@x.com, b@x.com". For a job's stages and a pipeline template's."""
	stages = [row.stage for row in rows]
	repeated = sorted({stage for stage in stages if stages.count(stage) > 1})
	if repeated:
		frappe.throw(_("Stage {0} is in the pipeline more than once").format(", ".join(repeated)))
	for row in rows:
		emails = split_emails(row.get("team"))
		invalid = [email for email in emails if not validate_email_address(email)]
		if invalid:
			frappe.throw(
				_("Row {0} ({1}): Team has invalid email addresses: {2}").format(
					row.idx, row.stage, ", ".join(invalid)
				)
			)
		row.team = ", ".join(emails) or None


def apply_pipeline_template(doc) -> None:
	"""Fill the job's stages from its pipeline template when the job has no stages.

	A new job without a template gets the default template of Next Hire Settings. A
	job that has stages keeps them: the job form replaces them itself when HR picks a
	template, so a Desk save never overwrites stages HR edited.
	"""
	if not doc.meta.has_field("custom_nh_stages") or doc.get("custom_nh_stages"):
		return
	if doc.is_new() and not doc.get("custom_nh_pipeline_template"):
		doc.custom_nh_pipeline_template = get_settings().default_pipeline_template or None
	template = doc.get("custom_nh_pipeline_template")
	if not template:
		return
	from next_hire.next_hire.doctype.interview_pipeline_template.interview_pipeline_template import (
		template_stages,
	)

	for row in template_stages(template):
		doc.append("custom_nh_stages", row)


def validate_staffing_plan(doc) -> None:
	"""A staffing plan picked on the job is a submitted plan of the job's company with a
	row for its designation. Its planned openings come from that row.

	HRMS fills the plan itself from the company and designation, and keeps the planned
	openings it found first, so a plan HR picks gets its own number here."""
	plan = doc.get("staffing_plan")
	if not plan or not (doc.is_new() or doc.has_value_changed("staffing_plan")):
		return
	company, docstatus = frappe.db.get_value(STAFFING_PLAN, plan, ["company", "docstatus"]) or (None, None)
	if docstatus != DOCSTATUS_SUBMITTED:
		frappe.throw(_("Staffing Plan {0} is not submitted").format(frappe.bold(plan)))
	if doc.company and company != doc.company:
		frappe.throw(
			_("Staffing Plan {0} is for {1}, not {2}").format(
				frappe.bold(plan), frappe.bold(company), frappe.bold(doc.company)
			)
		)
	vacancies = frappe.db.get_value(
		STAFFING_PLAN_DETAIL,
		{"parent": plan, "parenttype": STAFFING_PLAN, "designation": doc.designation},
		"vacancies",
	)
	if vacancies is None:
		frappe.throw(
			_("Staffing Plan {0} has no row for {1}").format(frappe.bold(plan), frappe.bold(doc.designation))
		)
	doc.planned_vacancies = cint(vacancies)


CHOICE_QUESTION_TYPES = ("Select", "Radio Button")
LAYOUT_QUESTION_TYPES = ("Section Break", "H1", "H2")


def validate_application_form(doc) -> None:
	"""Each application question has a name, a question with choices has at least one
	option, and a question that saves its answer to the applicant names a real Job
	Applicant field (a stock or a custom one)."""
	meta = frappe.get_meta(JOB_APPLICANT)
	for row in doc.get("custom_nh_application_form") or []:
		if not (row.label or "").strip():
			frappe.throw(
				_("Application form row {0}: the {1} needs a name.").format(
					row.idx, _("heading") if row.fieldtype in LAYOUT_QUESTION_TYPES else _("question")
				),
				title=_("Application Form"),
			)
		if row.fieldtype in CHOICE_QUESTION_TYPES and not (row.options or "").strip():
			frappe.throw(
				_("Application form row {0}: a {1} question needs at least one option.").format(
					row.idx, _(row.fieldtype)
				),
				title=_("Application Form"),
			)
		if row.applicant_field and not meta.has_field(row.applicant_field):
			frappe.throw(
				_("Application form row {0}: {1} is not a Job Applicant field.").format(
					row.idx, frappe.bold(row.applicant_field)
				),
				title=_("Application Form"),
			)


def validate_unique_title(doc) -> None:
	"""Two openings of one company cannot share a title, whatever their status: reopen
	the old one instead. The title is saved without outer spaces, and the database
	compares it without case. Checked only when the title or company changes, so an
	older duplicate can still be saved."""
	if not doc.is_new() and not (doc.has_value_changed("job_title") or doc.has_value_changed("company")):
		return
	title = (doc.job_title or "").strip()
	if not title:
		return
	doc.job_title = title
	filters = {"job_title": title, "name": ("!=", doc.name or "")}
	if doc.company:
		filters["company"] = doc.company
	existing = frappe.db.get_value(JOB_OPENING, filters, "name")
	if existing:
		frappe.throw(
			_("Job Opening {0} already has the title {1}. Reopen it or use another title.").format(
				frappe.bold(existing), frappe.bold(title)
			),
			frappe.DuplicateEntryError,
			title=_("Duplicate Job Opening"),
		)


def plain_text(doc, fieldname: str) -> None:
	"""A name or title is plain text: HTML tags typed into it are dropped, wherever it is
	saved (Next Hire, Desk, careers' form, the API). Frappe's sanitizer keeps harmless tags
	such as <b>, which the pages would show as text."""
	value = doc.get(fieldname)
	if not value or ("<" not in value and ">" not in value):
		return
	text = " ".join(strip_html(value).split())
	if not text:
		frappe.throw(
			_("{0} cannot be only HTML tags").format(_(doc.meta.get_label(fieldname))),
			title=_("Invalid {0}").format(_(doc.meta.get_label(fieldname))),
		)
	doc.set(fieldname, text)


def validate_applicant(doc, method=None) -> None:
	"""Start a new candidate in the job's first stage, and allow only the job's stages.
	A new candidate needs an open job, whichever way they come in (HRMS refuses only
	Closed, and only in its own controller). The assignment links are web addresses. The
	name is plain text."""
	plain_text(doc, "applicant_name")
	validate_assignment_links(doc)
	validate_salary_range(doc)
	validate_resume_type(doc)
	set_default_rejection_reason(doc)
	if doc.is_new() and doc.job_title:
		status = frappe.db.get_value(JOB_OPENING, doc.job_title, "status")
		if status and status != JOB_OPENING_OPEN:
			frappe.throw(
				_("Job {0} is not open, so it takes no new candidates").format(frappe.bold(doc.job_title)),
				title=_("Job not open"),
			)
	if doc.is_new() and not doc.get("custom_nh_stage"):
		stages = job_stages(doc.job_title)
		if stages:
			doc.custom_nh_stage = stages[0].stage

	stage = doc.get("custom_nh_stage")
	if stage and (
		doc.is_new() or doc.has_value_changed("custom_nh_stage") or doc.has_value_changed("job_title")
	):
		if stage not in {row.stage for row in job_stages(doc.job_title)}:
			frappe.throw(
				_("Stage {0} is not in the interview pipeline of job {1}").format(
					frappe.bold(stage), frappe.bold(doc.job_title or _("(no job)"))
				),
				title=_("Invalid stage"),
			)

	if doc.is_new() or doc.has_value_changed("custom_nh_stage"):
		doc.custom_nh_stage_since = now_datetime() if stage else None
		start_assignment(doc)


def validate_salary_range(doc) -> None:
	"""The expected salary's maximum is at least its minimum, when both are set."""
	lower, upper = flt(doc.get("lower_range")), flt(doc.get("upper_range"))
	if lower and upper and upper < lower:
		frappe.throw(
			_("The maximum expected salary ({0}) must be at least the minimum ({1})").format(
				frappe.format_value(upper, {"fieldtype": "Currency"}, doc),
				frappe.format_value(lower, {"fieldtype": "Currency"}, doc),
			),
			title=_("Invalid salary range"),
		)


def validate_assignment_links(doc) -> None:
	"""The candidate's assignment links, one per line, kept as the candidate sent them:
	any address or file. Only a link the browser would run as code is refused
	(`is_assignment_link`). Blank lines and spaces around a link are dropped."""
	text = doc.get("custom_nh_assignment_link")
	if not text:
		return
	links = [line.strip() for line in text.splitlines() if line.strip()]
	for link in links:
		if not is_assignment_link(link):
			frappe.throw(
				# Escaped: the message shows as HTML in Desk, and the link is what the user typed.
				_("{0} cannot be opened safely as a link").format(frappe.bold(escape_html(link))),
				title=_("Invalid assignment link"),
			)
	doc.custom_nh_assignment_link = "\n".join(links) or None


def is_assignment_link(link: str) -> bool:
	"""Any link but one the browser runs as code: `javascript:`, `data:` or `vbscript:`.
	Browsers ignore spaces and control characters inside the scheme, so they go first."""
	return not re.sub(r"[\x00-\x20]", "", link).lower().startswith(UNSAFE_SCHEMES)


def start_assignment(doc) -> None:
	"""A candidate who enters the assignment stage of Next Hire Settings gets its
	status, when one is set, and a deadline: now plus the job's Days to Complete.
	A job without Days to Complete sets no deadline. Leaving the stage keeps the
	deadline, so a late submission can still be checked against it."""
	settings = get_settings()
	if not settings.assignment_stage or doc.get("custom_nh_stage") != settings.assignment_stage:
		return
	status = settings.assignment_status
	if status and status in (doc.meta.get_options("status") or "").split("\n"):
		doc.status = status
	days = (
		cint(frappe.db.get_value(JOB_OPENING, doc.job_title, "custom_nh_assignment_days"))
		if doc.job_title
		else 0
	)
	if days > 0 and doc.meta.has_field("custom_nh_assignment_deadline"):
		doc.custom_nh_assignment_deadline = add_days(now_datetime(), days)


def set_default_rejection_reason(doc) -> None:
	"""A candidate rejected without a reason (an automated job, Desk, another app) gets
	Next Hire Settings' Default Rejection Reason, when one is set. The Reject dialog
	starts with it and sends the reason the person kept or picked."""
	if (
		doc.status == JOB_APPLICANT_REJECTED
		and doc.has_value_changed("status")
		and not doc.get("custom_nh_rejection_reason")
	):
		doc.custom_nh_rejection_reason = get_settings().get("default_rejection_reason") or None


def on_applicant_update(doc, method=None) -> None:
	"""Log the status and stage changes, and run the stage change's follow-ups. Runs
	after insert too, where `has_value_changed` is always true."""
	_log_status_on_change(doc)
	if not doc.has_value_changed("custom_nh_stage"):
		return
	before = doc.get_doc_before_save()
	from_stage = before.get("custom_nh_stage") if before else None
	to_stage = doc.get("custom_nh_stage")
	if from_stage == to_stage:
		return

	log_stage_change(doc, from_stage, to_stage)
	if to_stage:
		doc.flags.stage_interview = create_stage_interview(doc, to_stage)
	for method_path in frappe.get_hooks(STAGE_CHANGED_HOOK):
		frappe.get_attr(method_path)(doc, from_stage, to_stage)
	if to_stage:
		_stage_emails_on_change(doc, to_stage)


def create_stage_interview(doc, stage: str) -> str | None:
	"""Create the Interview of a stage that has an Interview Type, when the candidate
	enters it, and return its name. Runs inside the save, before the stage emails, so
	an email can refer to it (an app adds a booking link through `next_hire_email_context`).

	The Interview is stock HRMS: the stage's type, the candidate, the job, the
	candidate's designation and the type's interviewers as the panel. It has no date
	yet; scheduling it sets the date and time. The date and times are optional (setup.py),
	so later saves work too, and this insert skips the mandatory check, so a field a site
	makes mandatory cannot stop the move. No Interview is made when the candidate already has an undecided or a
	submitted one of that type for the job: HRMS allows one submitted Interview per type.
	"""
	row = next((row for row in job_stages(doc.job_title) if row.stage == stage), None)
	interview_type = row.interview_type if row else None
	if not interview_type:
		return None
	existing = frappe.get_all(
		INTERVIEW,
		filters={
			"job_applicant": doc.name,
			"job_opening": doc.job_title,
			"interview_type": interview_type,
			"docstatus": ["!=", DOCSTATUS_CANCELLED],
		},
		fields=["name", "status", "docstatus"],
		order_by="creation desc",
	)
	for interview in existing:
		if interview.docstatus == DOCSTATUS_SUBMITTED or interview.status in INTERVIEW_UNDECIDED:
			return None
	panel = frappe.get_all(
		INTERVIEW_TYPE_PANEL,
		filters={"parent": interview_type, "parenttype": INTERVIEW_TYPE},
		pluck="user",
	)
	interview = frappe.get_doc(
		{
			"doctype": INTERVIEW,
			"interview_type": interview_type,
			"job_applicant": doc.name,
			"job_opening": doc.job_title,
			"designation": doc.designation,
			"resume_link": doc.resume_link,
			"interview_details": [{"interviewer": user} for user in panel if user],
		}
	)
	# A follow-up of a stage move the caller was allowed to make, which includes a
	# candidate on the careers site (Guest) entering the job's first stages. A field a
	# site makes mandatory on Interview must not stop the move or an application.
	interview.flags.ignore_mandatory = True
	interview.insert(ignore_permissions=True)
	if frappe.request:
		frappe.msgprint(
			_("Interview {0} created for the {1} stage").format(interview.name, frappe.bold(stage)),
			alert=True,
			indicator="green",
		)
	return interview.name


def stage_interview(name: str, stage: str, send_emails: bool):
	"""The candidate's Interview for `stage`, to schedule: moving them there creates it,
	and a candidate already there keeps the undecided one they have. Bulk schedule
	and the Calendar's Schedule interview use it."""
	doc = frappe.get_doc(JOB_APPLICANT, name)
	interview_type = frappe.db.get_value(
		JOB_OPENING_STAGE,
		{
			"parent": doc.job_title,
			"parenttype": JOB_OPENING,
			"parentfield": "custom_nh_stages",
			"stage": stage,
		},
		"interview_type",
	)
	if not interview_type:
		frappe.throw(_("Stage {0} of this job has no Interview Type").format(stage))
	if doc.custom_nh_stage != stage:
		doc.custom_nh_stage = stage
		doc.flags.send_stage_emails = send_emails
		doc.save()
		if doc.flags.stage_interview:
			return frappe.get_doc(INTERVIEW, doc.flags.stage_interview)
	existing = frappe.get_list(
		INTERVIEW,
		filters=[
			["job_applicant", "=", name],
			["job_opening", "=", doc.job_title],
			["interview_type", "=", interview_type],
			["status", "in", INTERVIEW_UNDECIDED],
			# A draft: a submitted Interview is decided, a cancelled one is gone.
			["docstatus", "=", 0],
		],
		pluck="name",
		order_by="creation desc",
		limit=1,
	)
	if existing:
		return frappe.get_doc(INTERVIEW, existing[0])
	# In the stage without an Interview: the type was set later, or it was deleted or
	# cancelled. Make it now, unless a submitted one has decided the stage.
	if created := create_stage_interview(doc, stage):
		return frappe.get_doc(INTERVIEW, created)
	frappe.throw(_("Has a decided {0} interview already").format(interview_type))


def _stage_emails_on_change(doc, stage: str) -> None:
	"""Send the stage emails, or ask first, per Next Hire Settings.

	The caller can decide by setting `doc.flags.send_stage_emails` to True or False
	(the Next Hire page asks before it saves). Otherwise: the job's first stage always
	sends, since a candidate who applies on the website enters it with nobody to ask.
	Other stages send when the setting is Send automatically. When it is Ask before
	sending, a Desk user gets a message with a Send emails button.
	"""
	stages = job_stages(doc.job_title)
	row = next((row for row in stages if row.stage == stage), None)
	if not row or not (row.candidate_email_template or row.team_email_template):
		return
	send = doc.flags.get("send_stage_emails")
	if send is None:
		send = stages[0].stage == stage or get_settings().stage_email_mode == STAGE_EMAIL_AUTO
		if not send and frappe.request:
			frappe.msgprint(
				_("{0} moved to {1}. Send the stage emails?").format(doc.applicant_name, frappe.bold(stage)),
				title=_("Stage emails"),
				primary_action={
					"label": _("Send emails"),
					"server_action": "next_hire.api.candidate.send_stage_emails_now",
					"args": {"applicant": doc.name, "stage": stage},
					"hide_on_success": True,
				},
			)
	if send:
		# The API endpoints read the flag and tell the page; Desk gets the message.
		doc.flags.stage_emails_skipped = not queue_stage_emails(doc, row)


def queue_stage_emails(doc, row) -> bool:
	"""Queue the stage emails and return True, or say why they cannot go and return
	False: a site without an outgoing Email Account would fail the background job and
	the user would never know. A template with its own sender (`next_hire_email_options`)
	goes out from that account, so it needs no default one."""
	if not _can_send_stage_emails(doc, row):
		frappe.msgprint(
			_("The stage emails were not sent: no outgoing Email Account is set up."),
			title=_("Stage emails"),
			indicator="orange",
			alert=True,
		)
		return False
	applicant_jobs.queue(doc.name, applicant_jobs.STAGE_EMAILS, stage=row.stage)
	return True


def _can_send_stage_emails(doc, row) -> bool:
	if can_send_email():
		return True
	context = email_context(doc, row)
	return any(
		template_sender(frappe.get_cached_doc(EMAIL_TEMPLATE, template), context)
		for template in (row.candidate_email_template, row.team_email_template)
		if template
	)


def _log_status_on_change(doc) -> None:
	"""A Status Log row when the status changes, and a first row (no from_status) when
	the applicant is created."""
	if not doc.has_value_changed("status"):
		return
	before = doc.get_doc_before_save()
	from_status = before.get("status") if before else None
	if from_status == doc.status:
		return
	log_status_change(doc.name, from_status, doc.status, None if before else doc.creation)


def log_status_change(
	applicant: str, from_status: str | None, to_status: str | None, changed_on=None
) -> None:
	"""Add a Status Log row. The Job Applicant hooks call it on a save; call it after a
	status write that skips the save (`frappe.db.set_value`), so the history keeps it."""
	# A system record, as the Stage Log: the user changed the status, which they may do,
	# but they cannot create Status Log rows by hand.
	frappe.get_doc(
		{
			"doctype": STATUS_LOG,
			"applicant": applicant,
			"from_status": from_status,
			"to_status": to_status,
			"changed_by": frappe.session.user,
			"changed_on": changed_on or now_datetime(),
		}
	).insert(ignore_permissions=True)


def log_stage_change(doc, from_stage: str | None, to_stage: str | None) -> None:
	frappe.get_doc(
		{
			"doctype": STAGE_LOG,
			"applicant": doc.name,
			"from_stage": from_stage,
			"to_stage": to_stage,
			"changed_by": frappe.session.user,
			"changed_on": doc.get("custom_nh_stage_since") or now_datetime(),
		}
	).insert(ignore_permissions=True)


@retry_on_conflict
def send_stage_emails(applicant: str, stage: str) -> None:
	"""The stage's candidate email to the candidate, and its team email to the stage team.
	The email's Communication saves the applicant (`_comments`), and other jobs on a new
	applicant save it too, so a conflict runs the job again; the rollback drops the email."""
	doc = frappe.get_doc(JOB_APPLICANT, applicant)
	if doc.get("custom_nh_stage") != stage:
		# The candidate moved on before this job ran.
		return
	row = next((row for row in job_stages(doc.job_title) if row.stage == stage), None)
	if not row:
		return
	context = email_context(doc, row)
	# The move was checked when it was saved; the email is the system's follow-up.
	if row.candidate_email_template and doc.email_id:
		send_template(
			row.candidate_email_template,
			[doc.email_id],
			context,
			JOB_APPLICANT,
			doc.name,
			check_permission=False,
		)
	if row.team_email_template:
		send_template(
			row.team_email_template,
			stage_team(doc.job_title, stage),
			context,
			JOB_APPLICANT,
			doc.name,
			check_permission=False,
		)


def email_context(doc, row: frappe._dict | None) -> dict:
	"""What a stage or reminder template can use: the applicant fields at the top level
	(`{{ applicant_name }}`), and `job_applicant`, `job_opening`, `stage` and
	`interview_type` as documents."""
	job = frappe.get_cached_doc(JOB_OPENING, doc.job_title) if doc.job_title else None
	interview_type = row.interview_type if row else None
	context = {
		**doc.as_dict(),
		"job_applicant": doc,
		"job_opening": job,
		"stage": doc.get("custom_nh_stage"),
		"interview_type": frappe.get_cached_doc("Interview Type", interview_type) if interview_type else None,
	}
	# Another app can add its own values, for example a booking link for the interview.
	for method_path in frappe.get_hooks(EMAIL_CONTEXT_HOOK):
		context.update(frappe.get_attr(method_path)(doc, row, context) or {})
	return context


def ordered_stages() -> list[str]:
	"""Every Interview Stage in the order they were added: the order of views across jobs."""
	return frappe.get_all(INTERVIEW_STAGE, order_by="creation asc, name asc", pluck="name")
