import frappe

from next_hire.utils.constants import EMAIL_TEMPLATE, NEXT_HIRE_SETTINGS
from next_hire.utils.interview_email import DEFAULT_TEMPLATES, default_template


def execute():
	"""Create the missing default interview Email Templates and set them where the setting is empty.
	Install runs this too (`install.after_install`), since it marks patches done without running
	them."""
	for field in DEFAULT_TEMPLATES:
		template = default_template(field)
		if not frappe.db.exists(EMAIL_TEMPLATE, template["name"]):
			frappe.get_doc({"doctype": EMAIL_TEMPLATE, **template}).insert(ignore_permissions=True)
		if not frappe.db.get_single_value(NEXT_HIRE_SETTINGS, field):
			frappe.db.set_single_value(NEXT_HIRE_SETTINGS, field, template["name"])
