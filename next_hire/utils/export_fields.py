"""The fields an export of the Candidates or Jobs list can write.

Page fields are the list's columns, written as the page shows them. Record fields are
the doctype's own fields, from its meta, with their labels as headers.
"""

import math
from collections.abc import Callable
from dataclasses import dataclass
from html import unescape

import frappe
from frappe import _
from frappe.model import no_value_fields
from frappe.utils import cint, flt, get_datetime, getdate, strip_html

from next_hire.utils import active_statuses
from next_hire.utils.constants import JOB_APPLICANT
from next_hire.utils.field_layout import CONTACT_FIELDS, WRITERS_ONLY

RECORD = "record"
RECORD_PREFIX = "doc:"
SKIPPED_FIELDTYPES = {*no_value_fields, "Password", "JSON", "Code", "Signature", "Geolocation"}
HTML_FIELDTYPES = {"Text Editor", "HTML Editor", "Markdown Editor"}
# The Candidate page shows these only with one more permission, so the export does too.
RESTRICTED_FIELDS = {JOB_APPLICANT: {"email": CONTACT_FIELDS, "write": WRITERS_ONLY}}


@dataclass(frozen=True)
class Field:
	key: str
	label: str
	# The page column the field belongs to, or RECORD.
	column: str
	value: Callable[[dict], object]


def candidate_fields() -> list[Field]:
	return [
		Field("candidate", _("Candidate"), "candidate", lambda row: row["applicant_name"]),
		Field("current_role", _("Current role"), "candidate", current_role),
		Field("match", _("Match %"), "candidate", lambda row: percent(row["match_score"])),
		Field("role", _("Role"), "role", lambda row: row["job_title"]),
		Field("stage", _("Stage"), "stage", lambda row: row["stage"]),
		Field("status", _("Status"), "status", lambda row: row["status"]),
		Field("source", _("Source"), "source", lambda row: row["source"]),
		Field("applied", _("Applied"), "applied", lambda row: as_date(row["applied_on"])),
		Field("overdue_days", _("Overdue days"), "next_step", lambda row: row["overdue_days"]),
		Field("next_step", _("Next step"), "next_step", lambda row: next_step(row["next_step"])),
		Field(
			"last_activity",
			_("Last activity"),
			"last_activity",
			lambda row: as_datetime(row["last_activity"]),
		),
		Field("owner", _("Owner"), "owner", lambda row: (row["owner"] or {}).get("full_name")),
	]


def job_fields() -> list[Field]:
	return [
		Field("title", _("Job title"), "title", lambda job: job["title"]),
		Field("job_type", _("Job type"), "title", lambda job: job["job_type"]),
		Field("department", _("Department"), "title", lambda job: job["department"]),
		Field("location", _("Location"), "title", place),
		Field("employment_type", _("Employment type"), "title", lambda job: job["employment_type"]),
		Field("state", _("Status"), "state", lambda job: job["state"].title()),
		Field("priority", _("Priority"), "priority", lambda job: job["priority"]),
		Field("filled", _("Filled"), "openings", lambda job: job["filled"]),
		Field("openings", _("Openings"), "openings", lambda job: job["vacancies"]),
		*(
			Field(f"status:{status}", _(status), "statuses", status_count(status))
			for status in active_statuses()
		),
		Field("new", _("New"), "new", lambda job: job["new"]),
		Field("days_open", _("Days open"), "days_open", lambda job: job["days_open"]),
		Field("team", _("Hiring team"), "team", hiring_team),
		Field(
			"last_activity",
			_("Last activity"),
			"last_activity",
			lambda job: as_datetime(job["last_activity"]),
		),
	]


def offer_fields() -> list[Field]:
	return [
		Field("candidate", "Candidate", "candidate", lambda row: row["applicant_name"]),
		Field("designation", "Designation", "candidate", lambda row: row["designation"]),
		Field("status", "Status", "status", lambda row: row["status"]),
		Field("approval", "Approval", "status", lambda row: row["approval_status"]),
		Field("ctc", "CTC", "ctc", lambda row: row["ctc"]),
		Field("joining", "Joining", "joining", lambda row: row["date_of_joining"]),
		Field("owner", "Owner", "owner", lambda row: row["owner"]["full_name"]),
	]


def record_fields(doctype: str, skip_labels: set[str]) -> list[Field]:
	"""The doctype's fields the user may read, in form order. A field the page already
	has under the same label is skipped."""
	meta = frappe.get_meta(doctype)
	readable = set(meta.get_permitted_fieldnames(permission_type="read", with_virtual_fields=False))
	for ptype, fieldnames in RESTRICTED_FIELDS.get(doctype, {}).items():
		if not frappe.has_permission(doctype, ptype):
			readable -= set(fieldnames)

	fields = [Field(f"{RECORD_PREFIX}name", _("ID"), RECORD, lambda row: row["doc"].get("name"))]
	for df in meta.fields:
		label = _(df.label or "")
		if not label or label.lower() in skip_labels:
			continue
		if df.fieldname not in readable or df.hidden or df.fieldtype in SKIPPED_FIELDTYPES:
			continue
		value = record_value(df.fieldname, df.fieldtype, df.options)
		fields.append(Field(f"{RECORD_PREFIX}{df.fieldname}", label, RECORD, value))
	return fields


def record_value(fieldname: str, fieldtype: str, options: str | None = None) -> Callable[[dict], object]:
	def value(row: dict):
		raw = row["doc"].get(fieldname)
		if raw is None or raw == "":
			return None
		if fieldtype == "Date":
			return as_date(raw)
		if fieldtype == "Datetime":
			return as_datetime(raw)
		if fieldtype == "Check":
			return _("Yes") if raw else _("No")
		if fieldtype == "Rating":
			# Frappe stores a rating from 0 to 1; the options hold the number of stars.
			stars = round(flt(raw) * (cint(options) or 5), 1)
			return int(stars) if stars.is_integer() else stars
		if fieldtype in HTML_FIELDTYPES:
			return unescape(strip_html(str(raw))).strip()
		return raw if isinstance(raw, int | float) else str(raw)

	return value


def as_date(value) -> str:
	return getdate(value).isoformat() if value else ""


def as_datetime(value) -> str:
	return get_datetime(value).strftime("%Y-%m-%d %H:%M") if value else ""


def percent(value) -> int | None:
	# Half up, as the page's Math.round.
	return None if value is None else math.floor(value + 0.5)


def current_role(row: dict) -> str | None:
	title, company = row["current_title"], row["current_company"]
	if title and company:
		return f"{title} at {company}"
	return title or company or row["designation"]


def next_step(step: dict | None) -> str | None:
	if not step:
		return None
	if step["kind"] == "offer":
		return _("Waiting for offer reply")
	if step["kind"] == "feedback":
		return " · ".join(filter(None, [_("Feedback pending"), step["label"]]))
	day = getdate(step["date"]) if step["date"] else None
	return " · ".join(
		filter(None, [step["label"] or _("Interview"), day and f"{day:%a}, {day:%b} {day.day}"])
	)


def place(job: dict) -> str:
	return " · ".join(filter(None, [job["location"], job["work_mode"]]))


def status_count(status: str) -> Callable[[dict], int | None]:
	return lambda job: None if job["status_counts"] is None else job["status_counts"].get(status, 0)


def hiring_team(job: dict) -> str:
	return ", ".join(f"{member['full_name']} ({member['role']})" for member in job["team"])
