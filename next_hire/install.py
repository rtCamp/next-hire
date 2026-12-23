"""Install hook, and the custom fields, property setters, permissions and indexes that
`after_install` and `migrate.after_migrate` both make. The fields use the `custom_nh_`
prefix and are in `custom_fields.json`."""

import json

import frappe
from frappe.custom.doctype.custom_field.custom_field import create_custom_fields
from frappe.custom.doctype.property_setter.property_setter import make_property_setter
from frappe.permissions import add_permission, get_all_perms, update_permission_property

from next_hire.utils.constants import (
	DESIGNATION_SKILL,
	EVENT,
	EVENT_PARTICIPANTS,
	HIRING_MANAGERS_FIELD,
	INTERVIEW,
	INTERVIEW_FEEDBACK,
	INTERVIEW_TYPE,
	JOB_APPLICANT,
	JOB_OFFER,
	JOB_OPENING,
	JOB_OPENING_APPROVED,
	JOB_OPENING_CLOSED,
	JOB_OPENING_DRAFT,
	JOB_OPENING_OPEN,
	NEXT_HIRE_SETTINGS,
	REQUIRED_SKILLS_FIELD,
)

# Job Opening fields that must not reach a public job board. Sites often give Guest
# read on Job Opening, which covers every permission level 0 field. These hold the
# hiring process and staff users, so they are on level 1.
PRIVATE_JOB_FIELDS = (
	"custom_nh_pipeline_template",
	"custom_nh_stages",
	"custom_nh_reminder_email_template",
	HIRING_MANAGERS_FIELD,
)
# Roles that get level 1 on Job Opening, and whether they may write it.
JOB_LEVEL_1_ROLES = {"System Manager": True, "HR Manager": True, "HR User": True, "Interviewer": False}
# Panel members read candidates and jobs to give feedback in Next Hire, no email permission so contact details stay hidden.
READ_ROLES = {JOB_APPLICANT: ("Interviewer",), JOB_OPENING: ("Interviewer",)}


INDEXES = {
	JOB_APPLICANT: [
		("email_id", "job_title"),
		("job_title", "status"),
		("job_title", "creation"),
		("applicant_name",),
		("employee_referral",),
	],
	INTERVIEW: [("job_applicant",), ("job_opening",), ("scheduled_on",)],
	INTERVIEW_FEEDBACK: [("interview",), ("job_applicant",)],
	EVENT: [("reference_doctype", "reference_docname"), ("starts_on",)],
	EVENT_PARTICIPANTS: [("email",)],
}


def after_install():
	make_custom_fields()
	make_property_setters()
	make_permissions()
	make_indexes()
	store_settings_defaults()
	from next_hire.patches import set_candidate_email_templates

	set_candidate_email_templates.execute()
	fill_required_skills()
	from next_hire.utils.resume import enqueue_rematch_active

	enqueue_rematch_active()


def fill_required_skills():
	"""Give jobs without required skills their designation's. Writes child rows directly: the patch
	runs before the custom field exists. Run once, or skills HR removed would come back."""
	from next_hire.utils.matching import designation_skills

	with_skills = set(
		frappe.get_all(
			DESIGNATION_SKILL,
			filters={"parenttype": JOB_OPENING, "parentfield": REQUIRED_SKILLS_FIELD},
			pluck="parent",
			distinct=True,
		)
	)
	skills_of = {}
	for job, designation in frappe.get_all(
		JOB_OPENING, filters={"designation": ("is", "set")}, fields=["name", "designation"], as_list=True
	):
		if job in with_skills:
			continue
		if designation not in skills_of:
			skills_of[designation] = designation_skills(designation)
		for idx, skill in enumerate(skills_of[designation], start=1):
			frappe.get_doc(
				{
					"doctype": DESIGNATION_SKILL,
					"parent": job,
					"parenttype": JOB_OPENING,
					"parentfield": REQUIRED_SKILLS_FIELD,
					"idx": idx,
					"skill": skill,
				}
			).db_insert()


def store_settings_defaults():
	"""Store the default of each Next Hire Settings field that was never saved.

	Frappe keeps a Single's values only once it is saved, so until then a field with a
	default reads empty. A field someone saved, even empty, keeps its value.
	"""
	stored = frappe.db.get_singles_dict(NEXT_HIRE_SETTINGS)
	for field in frappe.get_meta(NEXT_HIRE_SETTINGS).fields:
		if field.default and field.fieldname not in stored:
			frappe.db.set_single_value(NEXT_HIRE_SETTINGS, field.fieldname, field.default)


INTERVIEW_TIME_FIELDS = ("scheduled_on", "from_time", "to_time")

# Stock field properties Next Hire changes: (doctype, field, property, value, type).
PROPERTY_SETTERS = (
	(JOB_OPENING, "salary_per", "options", "Hour\nDay\nWeek\nMonth\nYear", "Text"),
	(
		JOB_OPENING,
		"status",
		"options",
		"\n".join((JOB_OPENING_DRAFT, JOB_OPENING_APPROVED, JOB_OPENING_OPEN, JOB_OPENING_CLOSED)),
		"Text",
	),
	(JOB_OPENING, "status", "default", JOB_OPENING_OPEN, "Text"),
	(JOB_OPENING, "vacancies", "read_only", "0", "Check"),
	(JOB_OPENING, "vacancies", "depends_on", "", "Data"),
	(JOB_OPENING, "vacancies", "fetch_if_empty", "1", "Check"),
	(JOB_OPENING, "staffing_plan", "read_only", "0", "Check"),
	(JOB_APPLICANT, "source_name", "ignore_user_permissions", "1", "Check"),
	*(
		(INTERVIEW, field, prop, "0", "Check")
		for field in INTERVIEW_TIME_FIELDS
		for prop in ("reqd", "set_only_once")
	),
)

# Stock doctype properties Next Hire changes: (doctype, property, value, type). Job Opening and
# Job Offer keep their Version history, so their Activity shows who changed what.
DOCTYPE_PROPERTY_SETTERS = (
	(JOB_OPENING, "track_changes", "1", "Check"),
	(JOB_OFFER, "track_changes", "1", "Check"),
)


def make_property_setters():
	for doctype, fieldname, prop, value, property_type in PROPERTY_SETTERS:
		make_property_setter(
			doctype, fieldname, prop, value, property_type, validate_fields_for_doctype=False
		)
	for doctype, prop, value, property_type in DOCTYPE_PROPERTY_SETTERS:
		make_property_setter(
			doctype, None, prop, value, property_type, for_doctype=True, validate_fields_for_doctype=False
		)


def make_indexes():
	"""Adds each index in INDEXES that is missing. A one-field index is also set as the
	field's Search Index (a Property Setter): a schema sync drops an index on a field
	that is not marked so."""
	for doctype, indexes in INDEXES.items():
		for fields in indexes:
			if len(fields) == 1:
				_mark_search_index(doctype, fields[0])
			frappe.db.add_index(doctype, list(fields), "_".join(fields) + "_index")


def _mark_search_index(doctype: str, fieldname: str):
	field = frappe.get_meta(doctype).get_field(fieldname)
	if not field or field.search_index:
		return
	make_property_setter(doctype, fieldname, "search_index", 1, "Check", validate_fields_for_doctype=False)


# Custom fields an earlier version added and no longer uses. Removed on migrate.
REMOVED_FIELDS = {
	JOB_OPENING: ["custom_nh_stage_team", "custom_nh_hiring_manager", "custom_nh_approval_log"],
	JOB_APPLICANT: ["custom_nh_linkedin", "custom_nh_assignment"],
	INTERVIEW_TYPE: ["custom_nh_note_on_no"],
}


def make_custom_fields():
	create_custom_fields(custom_fields(), ignore_validate=True, update=True)
	for doctype, fieldnames in REMOVED_FIELDS.items():
		for fieldname in fieldnames:
			name = frappe.db.get_value("Custom Field", {"dt": doctype, "fieldname": fieldname})
			if name:
				frappe.delete_doc("Custom Field", name, force=True, ignore_permissions=True)


def make_permissions():
	"""Level 0 read for panel members (`READ_ROLES`) and level 1 rules on Job Opening for
	the roles that work with its private fields. Adds a rule only when the role exists and
	has none yet, so a site's own rules stay."""
	for doctype, roles in READ_ROLES.items():
		have = {row.role for row in get_all_perms(doctype) if not row.permlevel}
		for role in roles:
			if frappe.db.exists("Role", role) and role not in have:
				add_permission(doctype, role, 0)
	for role, can_write in JOB_LEVEL_1_ROLES.items():
		if not frappe.db.exists("Role", role):
			continue
		if frappe.db.exists("Custom DocPerm", {"parent": JOB_OPENING, "role": role, "permlevel": 1}):
			continue
		add_permission(JOB_OPENING, role, 1)
		if can_write:
			update_permission_property(JOB_OPENING, role, 1, "write", 1)


def custom_fields() -> dict[str, list[dict]]:
	"""The custom fields of `custom_fields.json`, per doctype: every field stays editable
	on submit (but Job Offer's), and PRIVATE_JOB_FIELDS are on permission level 1."""
	with open(frappe.get_app_path("next_hire", "custom_fields.json")) as file:
		fields = json.load(file)
	for doctype, doctype_fields in fields.items():
		for field in doctype_fields:
			# A site can make these doctypes submittable. Job Offer's fields stay locked on submit.
			field["allow_on_submit"] = 0 if doctype == JOB_OFFER else 1
	for field in fields[JOB_OPENING]:
		if field["fieldname"] in PRIVATE_JOB_FIELDS:
			field["permlevel"] = 1
	return fields
