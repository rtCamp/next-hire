"""`permission_query_conditions` hooks."""

import frappe

from next_hire.utils.constants import JOB_APPLICANT, STAGE_LOG, STATUS_LOG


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
