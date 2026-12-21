"""`has_permission` hooks."""

import frappe

from next_hire.utils.constants import JOB_APPLICANT


def applicant_log_has_permission(doc, ptype: str = "read", user: str | None = None) -> bool:
	"""A Stage Log or Status Log is readable only with read on its Job Applicant."""
	if not doc.applicant:
		return True
	return bool(frappe.has_permission(JOB_APPLICANT, "read", doc=doc.applicant, user=user))
