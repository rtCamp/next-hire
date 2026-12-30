"""The Filter menu of every list page: the fields and operators Desk's list view offers for the
doctype (see `next_hire.utils.filter_fields`).
"""

import frappe

from next_hire.api.records import form_doctypes
from next_hire.utils import check_read, filter_fields
from next_hire.utils.constants import INTERVIEW_NOTES, JOB_APPLICANT, JOB_OPENING
from next_hire.utils.interview_notes import check_notes_enabled


@frappe.whitelist(methods=["GET"])
@frappe.read_only()
def get_filter_meta(doctype: str) -> dict:
	"""`fields`: the Filter menu's fields, each with its operators."""
	if doctype not in (JOB_OPENING, JOB_APPLICANT, INTERVIEW_NOTES, *form_doctypes()):
		frappe.throw(frappe._("{0} has no list page").format(doctype), frappe.PermissionError)
	if doctype == INTERVIEW_NOTES:
		check_notes_enabled()
	check_read(doctype)
	return {"fields": filter_fields(doctype)}
