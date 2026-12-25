"""The side panel sections of the candidate page, per user (Candidate Field Layout).

A layout is a list of sections, each with a label and its fields in order. A field is
a Job Applicant fieldname, read from the doctype's meta, so a field another app adds to
Job Applicant can be picked too, or one of `SPECIAL_FIELDS`, rows the panel builds from
more than one field. A user without a layout sees `DEFAULT_SECTIONS`.
"""

import json

import frappe
from frappe import _
from frappe.utils import cint

from next_hire.utils import plain_text
from next_hire.utils.constants import CANDIDATE_FIELD_LAYOUT, JOB_APPLICANT, JOB_OPENING

DEFAULT_SECTIONS = [
	{"label": "Personal info", "fields": ["email_id", "phone_number", "country"]},
	{
		"label": "Profile info",
		"fields": [
			"assignee",
			"designation",
			"custom_nh_current_title",
			"custom_nh_current_company",
			"custom_nh_notice_period",
			"expected_salary",
			"currency",
			"creation",
			"source",
			"source_name",
			"custom_nh_previous_application",
			"custom_nh_assignment_deadline",
			"custom_nh_rejection_reason",
		],
	},
]

# Rows that are not one field: the owner is an assignment (ToDo), the expected salary
# is two fields, and Applied is the record's creation.
SPECIAL_FIELDS = {"assignee": "Owner", "expected_salary": "Expected salary", "creation": "Applied"}
# The panel's own labels, shorter than the doctype's.
LABELS = {
	"email_id": "Email",
	"phone_number": "Phone",
	"custom_nh_current_title": "Current title",
	"custom_nh_current_company": "Current company",
	"custom_nh_notice_period": "Notice period",
	"currency": "Salary currency",
	"source_name": "Referred by",
	"custom_nh_previous_application": "Applied before",
	"custom_nh_assignment_deadline": "Assignment due",
	"custom_nh_rejection_reason": "Rejection reason",
}
# Field types the panel can show as one line.
FIELD_TYPES = (
	"Data",
	"Phone",
	"Int",
	"Float",
	"Currency",
	"Percent",
	"Link",
	"Select",
	"Date",
	"Datetime",
	"Check",
	"Small Text",
	"Rating",
)
# Field types the panel edits in place. Others show as read only.
EDITABLE_TYPES = (
	"Data",
	"Phone",
	"Int",
	"Float",
	"Currency",
	"Percent",
	"Link",
	"Select",
	"Date",
	"Check",
	"Small Text",
)
UTM_PARTS = ("source", "medium", "campaign", "term", "content")
UTM_FIELDS = tuple(f"custom_nh_utm_{part}" for part in UTM_PARTS)
# Shown elsewhere on the page (header, journey, Overview, Campaign), or through a special row.
SHOWN_ELSEWHERE = {
	"applicant_name",
	"status",
	"job_title",
	"lower_range",
	"upper_range",
	"custom_nh_stage",
	"custom_nh_stage_since",
	"custom_nh_assignment_link",
	"custom_nh_match_score",
	"custom_nh_skills",
	*UTM_FIELDS,
}
# Sent only to users who may email the candidate. See `get_candidate`.
CONTACT_FIELDS = ("email_id", "phone_number")
# The expected salary: sent only to users who may read these fields (their permission
# level), so a site decides who sees salary in Role Permission Manager, as in Desk.
SALARY_FIELDS = ("currency", "lower_range", "upper_range")
# Only the hiring team (who may edit the candidate) sees why they were rejected.
WRITERS_ONLY = ("custom_nh_rejection_reason",)

MAX_SECTIONS = 10
MAX_FIELDS = 60
MAX_LABEL = 60


def layout_fields() -> list[dict]:
	"""Every field a layout can hold, in the doctype's order after the special rows:
	key, label and type. Only fields whose permission level the user may read."""
	meta = frappe.get_meta(JOB_APPLICANT)
	levels = meta.get_permlevel_access("read")
	fields = [{"key": key, "label": _(label), "fieldtype": None} for key, label in SPECIAL_FIELDS.items()]
	for df in _pickable(meta):
		if df.permlevel in levels:
			fields.append({"key": df.fieldname, "label": _label(df), "fieldtype": df.fieldtype})
	return fields


def user_sections() -> tuple[list[dict], bool]:
	"""The user's sections, and whether they are the default ones. Fields that no
	longer exist, or that the user may not read, are left out."""
	stored = frappe.db.get_value(CANDIDATE_FIELD_LAYOUT, {"user": frappe.session.user}, "sections")
	sections = _parse(stored) if stored else None
	if not sections:
		return default_sections(), True
	return _known(sections), False


def default_sections() -> list[dict]:
	return _known(DEFAULT_SECTIONS)


def panel_sections(name: str, can_email: bool, can_see_salary: bool, can_write: bool) -> list[dict]:
	"""The user's sections for one candidate: each field with its label, type, options
	and value. A field the user may not see on this candidate is left out."""
	meta = frappe.get_meta(JOB_APPLICANT)
	sections, _default = user_sections()
	hidden = set()
	if not can_email:
		hidden.update(CONTACT_FIELDS)
	if not can_see_salary:
		hidden.update((*SALARY_FIELDS, "expected_salary"))
	if not can_write:
		hidden.update(WRITERS_ONLY)
	fieldnames = {
		key
		for section in sections
		for key in section["fields"]
		if key not in SPECIAL_FIELDS and key not in hidden
	}
	values = frappe.db.get_value(JOB_APPLICANT, name, list(fieldnames), as_dict=True) if fieldnames else {}
	result = []
	for section in sections:
		fields = []
		for key in section["fields"]:
			if key in hidden:
				continue
			if key in SPECIAL_FIELDS:
				fields.append({"key": key, "label": _(SPECIAL_FIELDS[key]), "fieldtype": None})
				continue
			df = meta.get_field(key)
			fields.append(
				{
					"key": key,
					"label": _label(df),
					"fieldtype": df.fieldtype,
					"options": _options(df),
					"value": values.get(key),
				}
			)
		result.append({"label": section["label"], "fields": fields})
	return result


def unreadable_fields() -> set[str]:
	"""Job Applicant fields on a permission level the user may not read."""
	meta = frappe.get_meta(JOB_APPLICANT)
	levels = meta.get_permlevel_access("read")
	return {df.fieldname for df in meta.fields if df.permlevel not in levels}


def preview_context(context: dict, doc) -> dict:
	"""Drop what this user cannot read from a previewed email. The email that is sent still renders
	in full."""
	hidden = unreadable_fields()
	for fieldname in hidden:
		context.pop(fieldname, None)
	context["job_applicant"] = frappe._dict(
		{field: value for field, value in doc.as_dict().items() if field not in hidden}
	)
	if context.get("job_opening") and not frappe.has_permission(JOB_OPENING, "read", doc=doc.job_title):
		context["job_opening"] = None
	return context


def editable_in(sections: list[dict]) -> list[str]:
	"""The fields of `panel_sections` the panel can edit in place, by their type."""
	return [
		field["key"]
		for section in sections
		for field in section["fields"]
		if field["fieldtype"] in EDITABLE_TYPES
	]


def clean_sections(value) -> str:
	"""The sections as stored: a list of at most `MAX_SECTIONS` sections, each a plain
	label and known fields, each field once in the whole layout."""
	sections = _parse(value) if isinstance(value, str) else value
	if not isinstance(sections, list) or not sections:
		frappe.throw(_("Add at least one section"))
	if len(sections) > MAX_SECTIONS:
		frappe.throw(_("A layout can have at most {0} sections").format(MAX_SECTIONS))
	known = _all_fields()
	seen = set()
	clean = []
	for section in sections:
		if not isinstance(section, dict) or not isinstance(section.get("fields"), list):
			frappe.throw(_("The layout could not be read"))
		label = (
			(plain_text(section.get("label")) or "").strip()[:MAX_LABEL]
			if isinstance(section.get("label"), str)
			else ""
		)
		if not label:
			frappe.throw(_("Give every section a name"))
		for key in section["fields"]:
			if not isinstance(key, str) or key not in known:
				frappe.throw(_("Unknown field {0}").format(key))
			if key in seen:
				frappe.throw(_("{0} is in the layout twice").format(key))
			seen.add(key)
		clean.append({"label": label, "fields": list(section["fields"])})
	if len(seen) > MAX_FIELDS:
		frappe.throw(_("A layout can have at most {0} fields").format(MAX_FIELDS))
	return json.dumps(clean)


def _all_fields() -> set[str]:
	"""Every field a layout can hold, whatever the user may read: for checking a save."""
	return {*SPECIAL_FIELDS, *(df.fieldname for df in _pickable(frappe.get_meta(JOB_APPLICANT)))}


def _pickable(meta) -> list:
	return [
		df
		for df in meta.fields
		if df.fieldtype in FIELD_TYPES and not cint(df.hidden) and df.fieldname not in SHOWN_ELSEWHERE
	]


def _known(sections: list[dict]) -> list[dict]:
	keys = {field["key"] for field in layout_fields()}
	return [
		{"label": section["label"], "fields": [key for key in section["fields"] if key in keys]}
		for section in sections
	]


def _parse(value) -> list | None:
	try:
		parsed = json.loads(value)
	except ValueError:
		frappe.throw(_("The layout could not be read"))
	return parsed if isinstance(parsed, list) else None


def _label(df) -> str:
	return _(LABELS.get(df.fieldname) or df.label or df.fieldname)


def _options(df) -> str | list[str] | None:
	if df.fieldtype == "Select":
		return (df.options or "").split("\n")
	return df.options or None
