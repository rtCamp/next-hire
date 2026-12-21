import frappe

from next_hire.utils.constants import EMAIL_TEMPLATE, NEXT_HIRE_SETTINGS
from next_hire.utils.interview_email import DEFAULT_TEMPLATES, default_template


def execute():
	"""The candidate's interview emails: make each default Email Template that is
	missing, and set it in its Next Hire Settings field when that field is empty. A field
	already set keeps its template, and an existing template keeps its text. Install runs
	this too (`setup.after_install`), since an install marks patches done without running
	them: without a template, a candidate gets no email about an interview HR schedules."""
	for field in DEFAULT_TEMPLATES:
		template = default_template(field)
		if not frappe.db.exists(EMAIL_TEMPLATE, template["name"]):
			frappe.get_doc({"doctype": EMAIL_TEMPLATE, **template}).insert(ignore_permissions=True)
		if not frappe.db.get_single_value(NEXT_HIRE_SETTINGS, field):
			frappe.db.set_single_value(NEXT_HIRE_SETTINGS, field, template["name"])
