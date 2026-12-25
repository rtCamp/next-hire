"""The signed-in user's sections of the candidate page's side panel (Candidate Field
Layout): the sections, the fields they can add, save and reset. See
`next_hire.utils.field_layout`."""

import frappe

from next_hire.utils.constants import CANDIDATE_FIELD_LAYOUT, JOB_APPLICANT
from next_hire.utils.field_layout import default_sections, layout_fields, user_sections


@frappe.whitelist(methods=["GET"])
@frappe.read_only()
def get_field_layout() -> dict:
	"""The user's sections, whether they are the default ones, the default sections
	(for Reset to default), and every field a section can hold (`fields`: key, label and type)."""
	frappe.has_permission(JOB_APPLICANT, "read", throw=True)
	return _field_layout()


@frappe.whitelist(methods=["POST"])
def save_field_layout(sections: list | str) -> dict:
	"""Save the user's sections. The controller checks the labels and fields."""
	frappe.has_permission(JOB_APPLICANT, "read", throw=True)
	name = frappe.db.get_value(CANDIDATE_FIELD_LAYOUT, {"user": frappe.session.user})
	doc = frappe.get_doc(CANDIDATE_FIELD_LAYOUT, name) if name else frappe.new_doc(CANDIDATE_FIELD_LAYOUT)
	doc.user = frappe.session.user
	doc.sections = sections
	doc.save()
	return _field_layout()


@frappe.whitelist(methods=["POST"])
def reset_field_layout() -> dict:
	"""Delete the user's layout, so they see the default sections again."""
	frappe.has_permission(JOB_APPLICANT, "read", throw=True)
	name = frappe.db.get_value(CANDIDATE_FIELD_LAYOUT, {"user": frappe.session.user})
	if name:
		frappe.delete_doc(CANDIDATE_FIELD_LAYOUT, name)
	return _field_layout()


def _field_layout() -> dict:
	"""Undecorated, so a save reads its own write and not a read replica."""
	sections, is_default = user_sections()
	return {
		"sections": sections,
		"is_default": is_default,
		"default_sections": default_sections(),
		"fields": layout_fields(),
	}
