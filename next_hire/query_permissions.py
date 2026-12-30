"""`permission_query_conditions` hooks."""

import frappe

from next_hire.permissions import is_hr_staff
from next_hire.utils.constants import (
	HIRING_MANAGERS_FIELD,
	INTERVIEW,
	INTERVIEW_DETAIL,
	INTERVIEW_NOTES,
	JOB_APPLICANT,
	JOB_HIRING_MANAGER,
	JOB_OPENING,
	STAGE_LOG,
	STATUS_LOG,
)


def stage_log_conditions(user: str | None = None) -> str:
	return applicant_log_conditions(STAGE_LOG, user)


def status_log_conditions(user: str | None = None) -> str:
	return applicant_log_conditions(STATUS_LOG, user)


def applicant_log_conditions(doctype: str, user: str | None = None) -> str:
	"""Only logs of applicants the user can read; no condition when they can read every applicant."""
	applicants = frappe.get_list(JOB_APPLICANT, fields=["name"], user=user, order_by=None, run=False)
	sql = applicants.get_sql()
	if " WHERE " not in sql:
		return ""
	return f"`tab{doctype}`.`applicant` in ({sql})"


def interview_notes_conditions(user: str | None = None) -> str:
	"""The rule of `permissions.interview_notes_has_permission`, for lists."""
	user = user or frappe.session.user
	if is_hr_staff(user):
		return ""
	user = frappe.db.escape(user)
	return (
		f"(`tab{INTERVIEW_NOTES}`.`interview` in (select `parent` from `tab{INTERVIEW_DETAIL}`"
		f" where `parenttype` = '{INTERVIEW}' and `interviewer` = {user})"
		f" or `tab{INTERVIEW_NOTES}`.`job_opening` in (select `parent` from `tab{JOB_HIRING_MANAGER}`"
		f" where `parenttype` = '{JOB_OPENING}' and `parentfield` = '{HIRING_MANAGERS_FIELD}' and `user` = {user}))"
	)
