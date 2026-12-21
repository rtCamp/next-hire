"""The signed-in user's own profile, for Settings > Profile. Each endpoint works only on
the user's own User, saved as a document, so Frappe's permissions and validation apply.
"""

import frappe
from frappe import _

from next_hire.utils import designations_of
from next_hire.utils.constants import EMPLOYEE, EMPLOYEE_ACTIVE, USER

# The essentials only: the rest of User belongs to Desk. The photo is saved on its own,
# with Frappe's upload and `frappe.client.set_value`, as Frappe CRM does.
PROFILE_FIELDS = ("first_name", "last_name", "mobile_no", "user_image")


# The role the profile names, the highest the user holds.
ROLE_LABELS = (
	("System Manager", "Admin"),
	("HR Manager", "HR Manager"),
	("HR User", "HR User"),
	("Interviewer", "Interviewer"),
)


@frappe.whitelist(methods=["GET"])
def get_profile() -> dict:
	"""The user's name, photo, phone and email, and for the line under their name: their
	designation and company (from their active Employee) and their highest hiring role."""
	user = _own_user()
	row = frappe.db.get_value(USER, user, ["email", "full_name", *PROFILE_FIELDS], as_dict=True)
	roles = set(frappe.get_roles(user))
	company = frappe.db.get_value(
		EMPLOYEE, {"user_id": user, "status": EMPLOYEE_ACTIVE}, "company"
	) or frappe.defaults.get_user_default("Company")
	return {
		**row,
		"designation": designations_of([user]).get(user),
		"company": company,
		"role": next((label for role, label in ROLE_LABELS if role in roles), None),
	}


@frappe.whitelist(methods=["POST"])
def save_profile(values: str | dict) -> dict:
	"""Save the profile fields given in `values`; other fields are ignored."""
	user = _own_user()
	values = frappe.parse_json(values)
	doc = frappe.get_doc(USER, user)
	doc.update({field: values[field] for field in PROFILE_FIELDS if field in values})
	if not (doc.first_name or "").strip():
		frappe.throw(_("First name is required"))
	doc.save()
	return get_profile()


def _own_user() -> str:
	user = frappe.session.user
	if user == "Guest":
		frappe.throw(_("Sign in to change your account"), frappe.PermissionError)
	return user
