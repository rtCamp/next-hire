"""The Filter menu of every list page: the fields and operators Desk's list view
offers for the doctype (see the Desk-style filters in `next_hire/utils/__init__.py`)."""

import frappe

from next_hire.api.records import form_doctypes
from next_hire.utils import check_read, filter_fields
from next_hire.utils.constants import JOB_APPLICANT, JOB_OFFER, JOB_OPENING


@frappe.whitelist(methods=["GET"])
def get_filter_meta(doctype: str) -> dict:
	"""`fields`: the Filter menu's fields, each with its operators."""
	if doctype not in (JOB_OPENING, JOB_APPLICANT, JOB_OFFER, *form_doctypes()):
		frappe.throw(frappe._("{0} has no list page").format(doctype), frappe.PermissionError)
	check_read(doctype)
	return {"fields": filter_fields(doctype)}
