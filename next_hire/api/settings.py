"""The Settings dialog: Next Hire Settings, the stock interview and feedback reminders in HR Settings,
Interview Stages (a page at a time, with `get_stages`) and the Recruitment Funnel steps.

Every write goes through a document save, so the doctype permissions and validation
apply. Interview Stage records are added and removed with the standard
`frappe.client` methods.
"""

import frappe
from frappe import _
from frappe.utils import cint, get_time

from next_hire.next_hire.doctype.recruitment_funnel.recruitment_funnel import funnel_steps
from next_hire.utils import applicant_status_options, count, page_size
from next_hire.utils.constants import (
	HR_SETTINGS,
	INTERVIEW_STAGE,
	NEXT_HIRE_SETTINGS,
	RECRUITMENT_FUNNEL,
)

SETTINGS_FIELDS = (
	"fresh_days",
	"offer_expiry_days",
	"offer_reminder_template",
	"offer_letter_print_format",
	"offer_approval",
	"offer_approval_reminder_days",
	"offer_approvers",
	"default_rejection_reason",
	"email_account",
	"stage_email_mode",
	"closed_statuses",
	"default_pipeline_template",
	"job_approval",
	"job_self_approval",
	"job_approval_reminder",
	"job_approval_reminder_days",
	"job_review_reminder",
	"job_review_months",
	"interview_day_start",
	"interview_day_end",
	"slot_interval",
	"feedback_alerts",
	"candidate_interview_template",
	"booking_link_template",
	"assignment_stage",
	"assignment_status",
	"assignment_missed_reason",
	"careers_site_url",
	"careers_job_path",
	"referral_parameter",
)
SETTINGS_TABLES = {"offer_approvers": ("step_name", "approver_type", "role", "user")}
# The stock HRMS interview and feedback reminders in HR Settings, by the key the dialog uses.
REMINDER_FIELDS = {
	"interview_enabled": "send_interview_reminder",
	"interview_template": "interview_reminder_template",
	"remind_before": "remind_before",
	"feedback_enabled": "send_interview_feedback_reminder",
	"feedback_template": "feedback_reminder_notification_template",
}
REMINDER_SWITCHES = ("interview_enabled", "feedback_enabled")
# The template each reminder sends. HRMS fails to send while a reminder is on without one.
REMINDER_TEMPLATES = {"interview_enabled": "interview_template", "feedback_enabled": "feedback_template"}


@frappe.whitelist(methods=["GET"])
def get_settings() -> dict:
	"""Everything the dialog shows. A part is None when the user cannot read its doctype."""
	frappe.has_permission(NEXT_HIRE_SETTINGS, "read", throw=True)
	settings = frappe.get_cached_doc(NEXT_HIRE_SETTINGS)
	result = {
		"settings": {field: _settings_value(settings, field) for field in SETTINGS_FIELDS},
		"can_write": bool(frappe.has_permission(NEXT_HIRE_SETTINGS, "write")),
		"reminders": None,
		"stages": None,
		"funnel": None,
		# The Assignment Status and Closed Statuses pickers: the site's Job Applicant statuses.
		"applicant_statuses": applicant_status_options(),
	}
	if frappe.has_permission(HR_SETTINGS, "read"):
		hr = frappe.get_cached_doc(HR_SETTINGS)
		result["reminders"] = {key: hr.get(field) for key, field in REMINDER_FIELDS.items()}
		for key in REMINDER_SWITCHES:
			result["reminders"][key] = cint(hr.get(REMINDER_FIELDS[key]))
		result["reminders"]["remind_before"] = _time_text(hr.remind_before)
		result["reminders"]["can_write"] = bool(frappe.has_permission(HR_SETTINGS, "write"))
	if frappe.has_permission(INTERVIEW_STAGE, "read"):
		result["stages"] = {
			"total": count(INTERVIEW_STAGE, []),
			"can_create": bool(frappe.has_permission(INTERVIEW_STAGE, "create")),
			"can_write": bool(frappe.has_permission(INTERVIEW_STAGE, "write")),
			"can_delete": bool(frappe.has_permission(INTERVIEW_STAGE, "delete")),
		}
	if frappe.has_permission(RECRUITMENT_FUNNEL, "read"):
		result["funnel"] = {
			"rows": funnel_steps(),
			"can_write": bool(frappe.has_permission(RECRUITMENT_FUNNEL, "write")),
		}
	return result


@frappe.whitelist(methods=["GET"])
def get_stages(search: str = "", limit: int = 20, offset: int = 0) -> dict:
	"""One page of Interview Stages, in the order they were added, with the number that match.
	`search` matches part of the stage name."""
	frappe.has_permission(INTERVIEW_STAGE, "read", throw=True)
	filters = [["name", "like", f"%{search.strip()}%"]] if search and search.strip() else []
	return {
		"total": count(INTERVIEW_STAGE, filters),
		"rows": frappe.get_list(
			INTERVIEW_STAGE,
			filters=filters,
			fields=["name", "description"],
			order_by="creation asc, name asc",
			limit_start=max(cint(offset), 0),
			limit_page_length=page_size(limit),
		),
	}


@frappe.whitelist(methods=["POST"])
def save_settings(settings: str | dict | None = None, reminders: str | dict | None = None) -> None:
	"""Save the Next Hire Settings values and the HR Settings reminders, each when given.
	`reminders` takes any of the REMINDER_FIELDS keys. A reminder that is on needs its template."""
	if settings:
		values = frappe.parse_json(settings)
		doc = frappe.get_doc(NEXT_HIRE_SETTINGS)
		doc.update({field: values[field] for field in SETTINGS_FIELDS if field in values})
		doc.save()
	if reminders:
		values = frappe.parse_json(reminders)
		doc = frappe.get_doc(HR_SETTINGS)
		for key, field in REMINDER_FIELDS.items():
			if key in REMINDER_SWITCHES and key in values:
				doc.set(field, cint(values[key]))
			elif key in values:
				doc.set(field, values[key] or None)
		for switch, template in REMINDER_TEMPLATES.items():
			if doc.get(REMINDER_FIELDS[switch]) and not doc.get(REMINDER_FIELDS[template]):
				frappe.throw(
					_("Pick a template for {0} before turning it on.").format(
						_(doc.meta.get_label(REMINDER_FIELDS[switch]))
					)
				)
		doc.save()


@frappe.whitelist(methods=["POST"])
def save_funnel(steps: str | list) -> None:
	"""Save the Recruitment Funnel steps, in the order given: [{"step_name", "stages": [...]}]."""
	steps = frappe.parse_json(steps) if isinstance(steps, str) else steps
	doc = frappe.get_doc(RECRUITMENT_FUNNEL)
	doc.set(
		"steps",
		[
			{"step_name": step.get("step_name"), "stages": ", ".join(step.get("stages") or [])}
			for step in steps or []
		],
	)
	doc.save()


def _settings_value(settings, field: str):
	if field in SETTINGS_TABLES:
		return [{key: row.get(key) for key in SETTINGS_TABLES[field]} for row in settings.get(field) or []]
	return settings.get(field)


def _time_text(value) -> str | None:
	"""A Time value (string or timedelta) as HH:MM:SS, or None when empty."""
	return get_time(value).strftime("%H:%M:%S") if value else None
