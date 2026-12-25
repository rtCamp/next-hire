"""The signed-in user's own profile, for Settings > Profile. Each endpoint works only on
the user's own User, saved as a document, so Frappe's permissions and validation apply.
"""

import frappe
from frappe import _

from next_hire.utils import designations_of
from next_hire.utils.constants import (
	EMPLOYEE,
	EMPLOYEE_ACTIVE,
	HR_MANAGER,
	HR_USER,
	INTERVIEWER,
	SYSTEM_MANAGER,
	USER,
)

PROFILE_FIELDS = ("first_name", "last_name", "mobile_no", "user_image")

ROLE_LABELS = (
	(SYSTEM_MANAGER, "Admin"),
	(HR_MANAGER, "HR Manager"),
	(HR_USER, "HR User"),
	(INTERVIEWER, "Interviewer"),
)


@frappe.whitelist(methods=["GET"])
@frappe.read_only()
def get_profile() -> dict:
	"""The user's name, photo, phone and email, and for the line under their name: their
	designation and company (from their active Employee) and their highest hiring role."""
	return _profile()


@frappe.whitelist(methods=["POST"])
def save_profile(values: str | dict) -> dict:
	"""Save the profile fields given in `values`; other fields are ignored."""
	values = frappe.parse_json(values)
	doc = frappe.get_doc(USER, frappe.session.user)
	doc.update({field: values[field] for field in PROFILE_FIELDS if field in values})
	doc.save()
	return _profile()


def _profile() -> dict:
	"""Undecorated, so a save reads its own write and not a read replica."""
	user = frappe.session.user
	row = frappe.db.get_value(USER, user, ["email", "full_name", *PROFILE_FIELDS], as_dict=True)
	roles = set(frappe.get_roles(user))
	company = frappe.db.get_value(
		EMPLOYEE, {"user_id": user, "status": EMPLOYEE_ACTIVE}, "company"
	) or frappe.defaults.get_user_default("Company")
	return {
		**row,
		"designation": designations_of([user]).get(user),
		"company": company,
		"role": next((_(label) for role, label in ROLE_LABELS if role in roles), None),
	}
