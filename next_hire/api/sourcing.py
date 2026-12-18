"""Adding candidates to a job: by hand with a resume, many resumes at once, a
spreadsheet, the talent pool, and asking the team for referrals.

Every flow adds candidates through `add_candidates`, one stock Job Applicant each, so the
stage, the Stage Log, the stage's Interview and the stage emails follow as for any other
new applicant (`next_hire/utils/pipeline.py`). The page sends rows in small batches and shows
the progress, so no request runs long and nothing waits in a background queue.
"""

import csv
import io
import json
import re
from datetime import timedelta
from html import escape
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import frappe
from frappe import _
from frappe.utils import cint, formatdate, now_datetime, validate_email_address

from next_hire.utils import NOT_CANCELLED, like_pattern, page_size, renamed_job
from next_hire.utils.constants import (
	EMAIL_QUEUE,
	EMAIL_QUEUE_RECIPIENT,
	EMPLOYEE,
	EMPLOYEE_ACTIVE,
	EMPLOYEE_REFERRAL,
	EMPLOYEE_REFERRAL_PENDING,
	EMPLOYEE_REFERRAL_SOURCE,
	FILE,
	JOB_APPLICANT,
	JOB_APPLICANT_HOLD,
	JOB_APPLICANT_REJECTED,
	JOB_OPENING,
	JOB_OPENING_OPEN,
	REJECTION_REASON,
)
from next_hire.utils.email import default_sender
from next_hire.utils.matching import job_skills
from next_hire.utils.pipeline import job_stages
from next_hire.utils.resume import find_skills, read_resume, resume_fields
from next_hire.utils.settings import careers_job_url, get_settings

# The Job Applicant Source of an applicant from a marketing campaign (a stock HRMS record).
CAMPAIGN_SOURCE = "Campaign"
# Rows one `add_candidates` call takes. The page sends more in batches.
MAX_BATCH = 25
# Rows a spreadsheet may have, under its header row.
MAX_IMPORT_ROWS = 500
# The talent pool looks at this many of the latest past applications, then filters them.
POOL_WINDOW = 200
MAX_POOL_ROWS = 50
# People one referral request may email, and how long before the same person can be asked again.
MAX_REFERRAL_RECIPIENTS = 500
REFERRAL_REPEAT = timedelta(days=1)
# Job Applicant `notes` is a Data field.
NOTES_LENGTH = 140
# Skills `parse_resume` sends: all a resume names, for the early match; the dialog shows 20.
MAX_RESUME_SKILLS = 200

# The fields a row can carry, and the Job Applicant field each fills. The names are
# also the spreadsheet import's columns.
ROW_FIELDS = {
	"phone": "phone_number",
	"current_title": "custom_nh_current_title",
	"current_company": "custom_nh_current_company",
	"resume_link": "resume_link",
	"notes": "notes",
	"country": "country",
}
# Spreadsheet headers that suggest each import field, compared without case and spaces.
IMPORT_ALIASES = {
	"full_name": ("name", "fullname", "candidate", "candidatename", "applicantname"),
	"first_name": ("firstname", "givenname"),
	"last_name": ("lastname", "surname", "familyname"),
	"email": ("email", "emailaddress", "mail", "emailid"),
	"phone": ("phone", "mobile", "phonenumber", "mobilenumber", "contact", "contactnumber"),
	"current_title": ("currentrole", "currenttitle", "title", "role", "designation", "jobtitle"),
	"current_company": ("company", "currentcompany", "employer", "currentemployer", "organization"),
	"resume_link": ("resume", "resumeurl", "resumelink", "cv", "cvurl"),
	"notes": ("notes", "note", "comments", "comment"),
	"country": ("country", "location", "countryofresidence"),
	"source": ("source", "channel", "applicantsource"),
}


@frappe.whitelist(methods=["GET"])
def get_add_context(job: str) -> dict:
	"""What the Add candidate dialogs need about a job: its title, whether it takes
	candidates (Open), its stages in order, its careers post for the application and
	referral links, and its required skills."""
	job = renamed_job(job)
	frappe.has_permission(JOB_OPENING, "read", doc=job, throw=True)
	row = frappe.db.get_value(
		JOB_OPENING, job, ["name", "job_title", "status", "route", "designation"], as_dict=True
	)
	url = careers_job_url(row.name, row.route)
	return {
		"job": row.name,
		"title": row.job_title or row.name,
		"open": row.status == JOB_OPENING_OPEN,
		# The designation new candidates get unless the dialog picks another.
		"designation": row.designation,
		# Each stage with the email templates it sends when a candidate enters it.
		"stages": [
			{
				"stage": stage.stage,
				"candidate_email": stage.candidate_email_template,
				"team_email": stage.team_email_template,
			}
			for stage in job_stages(job)
		],
		"careers_url": url,
		"referral_parameter": (get_settings().referral_parameter or None) if url else None,
		"employee": frappe.db.get_value(
			EMPLOYEE, {"user_id": frappe.session.user, "status": EMPLOYEE_ACTIVE}, "name"
		),
		"can_add": bool(frappe.has_permission(JOB_APPLICANT, "create")),
		# For the early match of a resume read in Add a candidate.
		"required_skills": job_skills(job),
	}


@frappe.whitelist(methods=["POST"])
def parse_resume(file_url: str, job: str | None = None) -> dict:
	"""Read an uploaded resume: the fields it fills (`resume.resume_fields`), the skills
	it names, and whether a candidate with its email is already in the job or applied
	before."""
	from next_hire.utils.resume_check import clean_text

	frappe.has_permission(JOB_APPLICANT, "create", throw=True)
	_check_file(file_url)
	text, flags = read_resume(file_url)
	found = resume_fields(text, file_url)
	email = found["values"].get("email")
	return {
		**found,
		"readable": bool(text),
		# Hidden text counts for nothing, as in the match after the add.
		"skills": find_skills(clean_text(text, flags))[:MAX_RESUME_SKILLS],
		"flags": flags,
		"duplicate": duplicates(job, [email]).get(email) if email and job else None,
	}


@frappe.whitelist(methods=["POST"])
def check_duplicates(job: str, emails: str | list) -> dict:
	"""For each email: the candidate already in this job, and the other jobs it applied for."""
	frappe.has_permission(JOB_APPLICANT, "read", throw=True)
	return duplicates(job, _list(emails)[:MAX_IMPORT_ROWS])


@frappe.whitelist(methods=["POST"])
def add_candidates(
	job: str,
	rows: str | list,
	stage: str | None = None,
	source: str | None = None,
	owner: str | None = None,
	send_emails: int = 1,
	designation: str | None = None,
	source_name: str | None = None,
	campaign: str | None = None,
) -> dict:
	"""Add candidates to an open job, at most MAX_BATCH per call. Each row has `email`
	and `first_name`, `last_name` or `full_name`, and may have the ROW_FIELDS, a
	`resume_url` (a file the user uploaded) and, from the talent pool,
	`previous_application` or `employee_referral`.

	A row whose email is already in the job is skipped. A row that fails is reported
	with its error and the others still go in. `stage` is the job's stage to start in
	(default its first), `owner` is assigned each new candidate, and `send_emails` sends
	the stage's emails (its candidate and team templates). `designation` replaces the
	job's; `source_name` is the referring Employee of an Employee Referral source and
	`campaign` the campaign of a Campaign source (`custom_nh_utm_campaign`)."""
	frappe.has_permission(JOB_APPLICANT, "create", throw=True)
	frappe.has_permission(JOB_OPENING, "read", doc=job, throw=True)
	rows = [frappe._dict(row) for row in _list(rows)]
	if len(rows) > MAX_BATCH:
		frappe.throw(_("Send at most {0} candidates at a time").format(MAX_BATCH))
	if frappe.db.get_value(JOB_OPENING, job, "status") != JOB_OPENING_OPEN:
		frappe.throw(_("This job is not open, so it takes no new candidates"))
	if stage and stage not in {row.stage for row in job_stages(job)}:
		frappe.throw(_("{0} is not a stage of this job").format(stage))

	in_job = {
		email.lower()
		for email in frappe.get_all(
			JOB_APPLICANT,
			filters={"job_title": job, "email_id": ["in", [row.email for row in rows if row.email] or [""]]},
			pluck="email_id",
		)
	}
	added, skipped, failed = [], [], []
	for index, row in enumerate(rows):
		email = (row.email or "").strip().lower()
		if email in in_job:
			skipped.append({"index": index, "email": email, "reason": _("Already in this job")})
			continue
		frappe.db.savepoint("next_hire_add")
		try:
			row.designation = row.designation or designation
			row.source_name = row.source_name or (
				source_name if (row.source or source) == EMPLOYEE_REFERRAL_SOURCE else None
			)
			row.campaign = row.campaign or (campaign if (row.source or source) == CAMPAIGN_SOURCE else None)
			doc = _insert_applicant(job, row, stage, source, cint(send_emails))
			if owner:
				_assign(doc.name, owner)
		except Exception as error:
			frappe.db.rollback(save_point="next_hire_add")
			frappe.clear_messages()
			failed.append({"index": index, "email": email, "error": _error_text(error)})
			continue
		in_job.add(email)
		added.append({"index": index, "name": doc.name, "applicant_name": doc.applicant_name})
	return {"added": added, "skipped": skipped, "failed": failed}


@frappe.whitelist(methods=["POST"])
def read_spreadsheet(file_url: str) -> dict:
	"""The header and rows of an uploaded CSV or Excel file, for Import from spreadsheet,
	with a suggested import field for each column (IMPORT_ALIASES). At most
	MAX_IMPORT_ROWS rows; empty rows are left out."""
	frappe.has_permission(JOB_APPLICANT, "create", throw=True)
	file = _check_file(file_url)
	content = file.get_content()
	extension = file_url.rsplit(".", 1)[-1].lower()
	if extension == "csv":
		text = content.decode("utf-8-sig", "ignore") if isinstance(content, bytes) else content
		table = list(csv.reader(io.StringIO(text)))
	elif extension in ("xlsx", "xls"):
		from frappe.utils.xlsxutils import read_xls_file_from_attached_file, read_xlsx_file_from_attached_file

		if extension == "xlsx":
			table = read_xlsx_file_from_attached_file(fcontent=content)
		else:
			table = read_xls_file_from_attached_file(content)
	else:
		frappe.throw(_("Upload a CSV or Excel file"))
	table = [[_cell(value) for value in line] for line in table]
	table = [line for line in table if any(line)]
	if not table:
		frappe.throw(_("The file is empty"))
	header, rows = table[0], table[1:]
	if len(rows) > MAX_IMPORT_ROWS:
		frappe.throw(
			_("The file has {0} rows. Import at most {1} at a time.").format(len(rows), MAX_IMPORT_ROWS)
		)
	width = len(header)
	return {
		"columns": header,
		"rows": [(line + [""] * width)[:width] for line in rows],
		"suggested": [_suggest(name) for name in header],
	}


@frappe.whitelist(methods=["GET"])
def get_talent_pool(job: str, kind: str = "all", txt: str = "", limit: int = 20) -> dict:
	"""People to bring back for a job: past applicants of other jobs who were rejected
	or put on hold (silver medalists: rejected for a reason marked Talent pool), and
	employee referrals nobody has turned into an application yet. People already in the
	job are left out. Applicants come from the latest POOL_WINDOW past applications, one
	per email, the newest."""
	frappe.has_permission(JOB_OPENING, "read", doc=job, throw=True)
	frappe.has_permission(JOB_APPLICANT, "read", throw=True)
	in_job = set(frappe.get_all(JOB_APPLICANT, filters={"job_title": job}, pluck="email_id"))
	rows = _pool_applicants(job, txt, in_job) + _pool_referrals(txt, in_job)
	counts = {
		"all": len(rows),
		"silver": sum(1 for row in rows if row["tag"] == "silver"),
		"past": sum(1 for row in rows if row["tag"] == "past"),
		"referral": sum(1 for row in rows if row["tag"] == "referral"),
	}
	shown = [row for row in rows if kind == "all" or row["tag"] == kind]
	return {"counts": counts, "rows": shown[: page_size(limit, MAX_POOL_ROWS)]}


@frappe.whitelist(methods=["POST"])
def add_from_pool(
	job: str,
	applicants: str | list | None = None,
	referrals: str | list | None = None,
	stage: str | None = None,
	send_emails: int = 1,
) -> dict:
	"""Add people of the talent pool to a job: a past applicant becomes a new
	application with their details and resume, linked to the old one
	(`custom_nh_previous_application`); a referral becomes the application of that
	Employee Referral, with the referrer as Source Name."""
	rows = []
	for name in _list(applicants)[:MAX_BATCH]:
		frappe.has_permission(JOB_APPLICANT, "read", doc=name, throw=True)
		old = frappe.get_doc(JOB_APPLICANT, name)
		rows.append(
			{
				"full_name": old.applicant_name,
				"email": old.email_id,
				"resume_url": old.resume_attachment,
				"source": old.source,
				"source_name": old.source_name,
				"previous_application": old.name,
				**{key: old.get(field) for key, field in ROW_FIELDS.items() if key != "notes"},
			}
		)
	for name in _list(referrals)[: MAX_BATCH - len(rows)]:
		frappe.has_permission(EMPLOYEE_REFERRAL, "read", doc=name, throw=True)
		referral = frappe.get_doc(EMPLOYEE_REFERRAL, name)
		rows.append(
			{
				"full_name": referral.full_name,
				"email": referral.email,
				"phone": referral.contact_no,
				"current_title": referral.current_job_title,
				"current_company": referral.current_employer,
				"resume_url": referral.resume,
				"resume_link": referral.resume_link,
				"employee_referral": referral.name,
				"source": EMPLOYEE_REFERRAL_SOURCE,
				"source_name": referral.referrer,
			}
		)
	return add_candidates(job, rows, stage=stage, send_emails=send_emails)


@frappe.whitelist(methods=["GET"])
def count_referral_recipients(
	job: str, departments: str | list | None = None, employees: str | list | None = None
) -> dict:
	"""How many people a referral request for `job` would email, and who of the picked
	cannot be emailed (no email address). Needs what sending needs."""
	frappe.has_permission(JOB_OPENING, "write", doc=job, throw=True)
	frappe.has_permission(EMPLOYEE, "read", throw=True)
	people = _referral_people(_names(departments), _names(employees))
	return {
		"count": sum(1 for row in people if row.email),
		"no_email": [row.employee_name for row in people if not row.email][:10],
	}


@frappe.whitelist(methods=["POST"])
def send_referral_request(
	job: str, message: str, departments: str | list | None = None, employees: str | list | None = None
) -> dict:
	"""Email the picked teams (Departments) and people (Employees) a request for
	referrals: the message, then each person's own referral link (the job's careers post
	with the referral parameter set to their Employee ID), so the careers site credits
	them. Someone asked about the job in the last day is not emailed again. Adds a
	comment on the job."""
	frappe.has_permission(JOB_OPENING, "write", doc=job, throw=True)
	frappe.has_permission(EMPLOYEE, "read", throw=True)
	row = frappe.db.get_value(JOB_OPENING, job, ["name", "job_title", "route", "status"], as_dict=True)
	if row.status != JOB_OPENING_OPEN:
		frappe.throw(_("Only an open job can ask for referrals"))
	url = careers_job_url(row.name, row.route)
	parameter = get_settings().referral_parameter
	if not url or not parameter:
		frappe.throw(_("Set the careers site and its referral parameter in Settings first"))
	if not (message or "").strip():
		frappe.throw(_("Write a message"))

	people = [person for person in _referral_people(_names(departments), _names(employees)) if person.email]
	if len(people) > MAX_REFERRAL_RECIPIENTS:
		frappe.throw(_("Pick at most {0} people at a time").format(MAX_REFERRAL_RECIPIENTS))
	recent = _recently_asked(job, [person.email for person in people])
	title = row.job_title or row.name
	sent, skipped = 0, []
	sender = default_sender()
	for person in people:
		if person.email.lower() in recent:
			skipped.append(person.employee_name)
			continue
		link = _with_parameter(url, parameter, person.name)
		frappe.sendmail(
			recipients=[person.email],
			sender=sender,
			subject=_("Know someone for {0}?").format(title),
			message=_referral_email(message, link),
			reference_doctype=JOB_OPENING,
			reference_name=job,
		)
		sent += 1
	if sent:
		frappe.get_doc(JOB_OPENING, job).add_comment("Info", _("Asked {0} people for referrals").format(sent))
	return {"sent": sent, "skipped": skipped}


def duplicates(job: str | None, emails: list[str]) -> dict[str, dict]:
	"""For each email with an application the user can read: the one in `job`
	(`in_job`: name, applicant name, stage) and the titles of the other jobs (`elsewhere`)."""
	emails = sorted({(email or "").strip().lower() for email in emails if email})
	if not emails:
		return {}
	found = {}
	for row in frappe.get_list(
		JOB_APPLICANT,
		fields=["name", "email_id", "applicant_name", "job_title", "custom_nh_stage", "status"],
		filters=[["email_id", "in", emails]],
		order_by="creation desc",
		limit=len(emails) * 5,
	):
		item = found.setdefault(row.email_id.lower(), {"in_job": None, "elsewhere": []})
		if job and row.job_title == job:
			item["in_job"] = {
				"name": row.name,
				"applicant_name": row.applicant_name,
				"stage": row.custom_nh_stage or row.status,
			}
		elif row.job_title:
			item["elsewhere"].append(row.job_title)
	titles = _job_titles({title for item in found.values() for title in item["elsewhere"]})
	for item in found.values():
		item["elsewhere"] = list(dict.fromkeys(titles.get(name, name) for name in item["elsewhere"]))
	return found


def _insert_applicant(job: str, row, stage: str | None, source: str | None, send_emails: int):
	email = (row.email or "").strip().lower()
	if not email:
		frappe.throw(_("Email is missing"))
	validate_email_address(email, throw=True)
	name = (row.full_name or " ".join(filter(None, [row.first_name, row.last_name]))).strip()
	doc = frappe.new_doc(JOB_APPLICANT)
	doc.update(
		{
			"job_title": job,
			"email_id": email,
			"applicant_name": name or None,
			"source": row.source or source or None,
			"source_name": row.source_name or None,
			"employee_referral": row.employee_referral or None,
			"designation": row.designation or None,
			"custom_nh_utm_campaign": row.campaign or None,
			"custom_nh_previous_application": row.previous_application or None,
		}
	)
	if stage:
		doc.custom_nh_stage = stage
	for key, field in ROW_FIELDS.items():
		value = (row.get(key) or "").strip() if isinstance(row.get(key), str) else row.get(key)
		if value:
			doc.set(field, value[:NOTES_LENGTH] if key == "notes" else value)
	if row.resume_url:
		doc.resume_attachment = row.resume_url
	doc.flags.send_stage_emails = bool(send_emails)
	doc.insert()
	if row.resume_url:
		_attach(row.resume_url, doc.name)
	return doc


def _attach(file_url: str, applicant: str) -> None:
	"""Attach a resume the user uploaded to the new applicant. A file already attached
	elsewhere (a past application's resume) stays where it is; the link is enough."""
	name = frappe.db.get_value(
		FILE, {"file_url": file_url, "attached_to_name": ["is", "not set"], "owner": frappe.session.user}
	)
	if name:
		frappe.db.set_value(FILE, name, {"attached_to_doctype": JOB_APPLICANT, "attached_to_name": applicant})


def _assign(applicant: str, user: str) -> None:
	from frappe.desk.form.assign_to import add

	add({"assign_to": [user], "doctype": JOB_APPLICANT, "name": applicant})


def _check_file(file_url: str):
	"""The File of an uploaded file the user may read."""
	name = frappe.db.get_value(FILE, {"file_url": file_url}, "name")
	if not name:
		frappe.throw(_("File not found"))
	file = frappe.get_doc(FILE, name)
	file.check_permission("read")
	return file


def _pool_applicants(job: str, txt: str, in_job: set[str]) -> list[dict]:
	filters = [
		["job_title", "!=", job],
		["job_title", "is", "set"],
		["status", "in", [JOB_APPLICANT_REJECTED, JOB_APPLICANT_HOLD]],
	]
	# A prefix match uses the indexes; `%txt%` scans every past applicant.
	pattern = like_pattern(txt, inside=False)
	or_filters = [["applicant_name", "like", pattern], ["email_id", "like", pattern]] if txt else None
	fields = ["name", "applicant_name", "email_id", "job_title", "status", "creation", "custom_nh_stage"]
	# Silver medalists first, read on their own: HR kept them, so the window of the
	# latest applications must not leave them out.
	reasons = frappe.get_all(REJECTION_REASON, filters={"talent_pool": 1}, pluck="name")
	kept = (
		frappe.get_list(
			JOB_APPLICANT,
			fields=fields,
			filters=[*filters, ["custom_nh_rejection_reason", "in", reasons]],
			or_filters=or_filters,
			order_by="creation desc",
			limit=POOL_WINDOW,
		)
		if reasons
		else []
	)
	rows = kept + frappe.get_list(
		JOB_APPLICANT,
		fields=fields,
		filters=filters,
		or_filters=or_filters,
		order_by="creation desc",
		limit=POOL_WINDOW,
	)
	latest = {}
	for row in rows:
		email = (row.email_id or "").lower()
		if email and email not in in_job and email not in latest:
			latest[email] = row
	rows = list(latest.values())
	names = [row.name for row in rows]
	silver = _silver_medalists(names)
	titles = _job_titles({row.job_title for row in rows})
	return [
		{
			"kind": "applicant",
			"id": row.name,
			"name": row.applicant_name or row.email_id,
			"email": row.email_id,
			"tag": "silver" if row.name in silver else "past",
			"context": " · ".join(
				filter(
					None,
					[
						_("Kept for later: {0}").format(silver[row.name])
						if row.name in silver
						else _("Applied"),
						_("for {0}").format(titles.get(row.job_title, row.job_title)),
						formatdate(row.creation, "MMM yyyy"),
						_(row.status),
					],
				)
			),
		}
		for row in rows
	]


def _silver_medalists(names: list[str]) -> dict[str, str]:
	"""Applicants rejected for a reason marked Talent pool (Rejection Reason), with the
	reason: HR chose to keep them for later jobs."""
	if not names:
		return {}
	reasons = set(frappe.get_all(REJECTION_REASON, filters={"talent_pool": 1}, pluck="name"))
	if not reasons:
		return {}
	return {
		row.name: row.custom_nh_rejection_reason
		for row in frappe.get_list(
			JOB_APPLICANT,
			fields=["name", "custom_nh_rejection_reason"],
			filters=[["name", "in", names], ["custom_nh_rejection_reason", "in", list(reasons)]],
			limit_page_length=0,
		)
	}


def _pool_referrals(txt: str, in_job: set[str]) -> list[dict]:
	if not frappe.has_permission(EMPLOYEE_REFERRAL, "read"):
		return []
	pattern = like_pattern(txt, inside=False)
	or_filters = [["full_name", "like", pattern], ["email", "like", pattern]] if txt else None
	rows = frappe.get_list(
		EMPLOYEE_REFERRAL,
		fields=["name", "full_name", "email", "referrer_name", "for_designation", "date"],
		filters=[["status", "=", EMPLOYEE_REFERRAL_PENDING], NOT_CANCELLED],
		or_filters=or_filters,
		order_by="creation desc",
		limit=MAX_POOL_ROWS,
	)
	# Only the referrals listed here: an application already made from one.
	used = set(
		frappe.get_all(
			JOB_APPLICANT,
			filters={"employee_referral": ["in", [row.name for row in rows]]},
			pluck="employee_referral",
		)
		if rows
		else []
	)
	return [
		{
			"kind": "referral",
			"id": row.name,
			"name": row.full_name or row.email,
			"email": row.email,
			"tag": "referral",
			"context": " · ".join(
				filter(
					None,
					[
						_("Referred by {0}").format(row.referrer_name)
						if row.referrer_name
						else _("Referral"),
						_("for {0}").format(row.for_designation) if row.for_designation else None,
						_("not yet contacted"),
					],
				)
			),
		}
		for row in rows
		if row.name not in used and (row.email or "").lower() not in in_job
	]


def _referral_people(departments: list[str], employees: list[str]) -> list[frappe._dict]:
	"""Active Employees of the departments and the picked Employees, each once, with the
	address to email: their user, else their company email, else their own.

	Ignores user permissions, as the Employee picker does (`people.search_employees`):
	HRMS limits an employee's user to their own Employee record, so an HR user would
	otherwise reach only themselves. Callers check access first."""
	if not departments and not employees:
		return []
	or_filters = []
	if departments:
		or_filters.append(["department", "in", departments])
	if employees:
		or_filters.append(["name", "in", employees])
	rows = frappe.get_all(
		EMPLOYEE,
		fields=["name", "employee_name", "user_id", "company_email", "personal_email"],
		filters=[["status", "=", EMPLOYEE_ACTIVE]],
		or_filters=or_filters,
		limit=MAX_REFERRAL_RECIPIENTS + 1,
	)
	for row in rows:
		row.email = (
			row.user_id if row.user_id and "@" in row.user_id else row.company_email or row.personal_email
		)
	return rows


def _recently_asked(job: str, emails: list[str]) -> set[str]:
	"""Who got an email about the job in the last REFERRAL_REPEAT."""
	if not emails:
		return set()
	queue = frappe.qb.DocType(EMAIL_QUEUE)
	recipient = frappe.qb.DocType(EMAIL_QUEUE_RECIPIENT)
	rows = (
		frappe.qb.from_(recipient)
		.join(queue)
		.on(queue.name == recipient.parent)
		.select(recipient.recipient)
		.where(
			(queue.reference_doctype == JOB_OPENING)
			& (queue.reference_name == job)
			& (queue.creation >= now_datetime() - REFERRAL_REPEAT)
			& (recipient.recipient.isin(emails))
		)
		.run(pluck=True)
	)
	return {email.lower() for email in rows}


def _referral_email(message: str, link: str) -> str:
	text = "<br>".join(escape(line) for line in message.strip().splitlines())
	return (
		f"<p>{text}</p>"
		f'<p>{escape(_("Your referral link"))}: <a href="{escape(link)}">{escape(link)}</a></p>'
		f"<p>{escape(_('Whoever applies through it is saved as your referral.'))}</p>"
	)


def _with_parameter(url: str, parameter: str, value: str) -> str:
	parts = urlsplit(url)
	query = dict(parse_qsl(parts.query))
	query[parameter] = value
	return urlunsplit(parts._replace(query=urlencode(query)))


def _job_titles(names: set[str]) -> dict[str, str]:
	names = {name for name in names if name}
	if not names:
		return {}
	return dict(
		frappe.get_all(
			JOB_OPENING, filters={"name": ["in", list(names)]}, fields=["name", "job_title"], as_list=True
		)
	)


def _suggest(header: str) -> str:
	key = re.sub(r"[^a-z]", "", (header or "").lower())
	for field, aliases in IMPORT_ALIASES.items():
		if key in aliases:
			return field
	return "skip"


def _cell(value) -> str:
	if value is None:
		return ""
	if isinstance(value, float) and value.is_integer():
		value = int(value)
	return str(value).strip()


def _error_text(error: Exception) -> str:
	text = str(error) or error.__class__.__name__
	return re.sub(r"<[^>]+>", "", text).strip()


def _names(value) -> list[str]:
	"""Record names from a JSON list: non-empty strings only, so a value cannot become a
	filter condition or match the records with no department."""
	return [item for item in _list(value) if isinstance(item, str) and item.strip()]


def _list(value) -> list:
	if not value:
		return []
	if isinstance(value, str):
		value = json.loads(value)
	return list(value)
