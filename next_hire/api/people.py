"""People pickers: users and employees with their name and image, for avatars."""

import frappe
from frappe import _
from frappe.query_builder.functions import Coalesce
from frappe.utils import cint

from next_hire.utils import designations_of
from next_hire.utils.constants import EMPLOYEE, EMPLOYEE_ACTIVE, HAS_ROLE, HIRING_ROLES, SYSTEM_USER, USER

# Users one search returns.
SEARCH_LIMIT = 10


@frappe.whitelist(methods=["GET"])
def search_users(
	txt: str = "",
	limit: int = SEARCH_LIMIT,
	role: str | None = None,
	hiring_first: bool = False,
	user: str | None = None,
) -> list[dict]:
	"""Enabled desk users whose name or email matches `txt`, by name, with their image
	and designation. With `user`, only that user ID, exactly. With `role`, only the users who have that role (the Hiring Manager
	picker passes the role set in Next Hire Settings). With `hiring_first` (interviewer
	pickers), the holders of a stock HRMS hiring role (HIRING_ROLES) come first, then
	everyone else.

	Needs the select permission on User, the same as a Desk link field. Reads User
	without the doctype permissions after that check: Desk shows the name and image
	of any user to every desk user, and this returns nothing more. The designation
	comes from the user's active Employee (`designations_of`).
	"""
	frappe.has_permission(USER, "select", throw=True)
	limit = min(max(cint(limit), 1), SEARCH_LIMIT)
	if user:
		rows = _users("", 1, name=user)
	elif role:
		rows = _users(txt, limit, _has_role([role]))
	elif cint(hiring_first):
		hiring = _has_role(list(HIRING_ROLES))
		rows = _users(txt, limit, hiring)
		if len(rows) < limit:
			rows += _users(txt, limit - len(rows), hiring, exclude=True)
	else:
		rows = _users(txt, limit)
	designations = designations_of([row.name for row in rows])
	return [
		{
			"user": row.name,
			"full_name": row.full_name or row.name,
			"image": row.user_image,
			"designation": designations.get(row.name),
		}
		for row in rows
	]


@frappe.whitelist(methods=["GET"])
def search_employees(txt: str = "", limit: int = SEARCH_LIMIT) -> list[dict]:
	"""Active employees whose name or ID matches `txt`, by name, with their image and
	designation: the Referred by picker on a candidate.

	Needs the select permission on Employee, as a Desk link field. Like the Source Name
	link in Desk (which ignores user permissions), it lists every active employee, so
	an HR user limited to their own Employee record can still pick the referrer. It
	returns only the name, ID, image and designation.
	"""
	frappe.has_permission(EMPLOYEE, "select", throw=True)
	limit = min(max(cint(limit), 1), SEARCH_LIMIT)
	employee = frappe.qb.DocType(EMPLOYEE)
	query = (
		frappe.qb.from_(employee)
		.select(employee.name, employee.employee_name, employee.image, employee.designation)
		.where(employee.status == EMPLOYEE_ACTIVE)
		.orderby(Coalesce(employee.employee_name, employee.name))
		.limit(limit)
	)
	if txt := txt.strip():
		pattern = f"%{txt}%"
		query = query.where(employee.name.like(pattern) | employee.employee_name.like(pattern))
	return [
		{
			"employee": row.name,
			"full_name": row.employee_name or row.name,
			"image": row.image,
			"designation": row.designation,
		}
		for row in query.run(as_dict=True)
	]


def _has_role(roles: list[str]):
	has_role = frappe.qb.DocType(HAS_ROLE)
	return (
		frappe.qb.from_(has_role)
		.select(has_role.parent)
		.where((has_role.parenttype == USER) & has_role.role.isin(roles))
	)


def _users(txt: str, limit: int, holders=None, exclude: bool = False, name: str | None = None) -> list:
	"""Enabled desk users matching `txt`, by name. With `holders` (a sub-query of user
	names), only those users, or with `exclude` everyone but them. With `name`, only
	that user."""
	user = frappe.qb.DocType(USER)
	query = (
		frappe.qb.from_(user)
		.select(user.name, user.full_name, user.user_image)
		.where((user.enabled == 1) & (user.user_type == SYSTEM_USER))
		.orderby(Coalesce(user.full_name, user.name))
		.limit(limit)
	)
	if holders is not None:
		query = query.where(user.name.notin(holders) if exclude else user.name.isin(holders))
	if name:
		query = query.where(user.name == name)
	if txt := txt.strip():
		pattern = f"%{txt}%"
		query = query.where(user.name.like(pattern) | user.full_name.like(pattern))
	return query.run(as_dict=True)


@frappe.whitelist(methods=["GET"])
def get_people_by_email(emails: str | list) -> dict[str, dict]:
	"""The name and photo behind each address, for the Team picker of a stage. Needs the
	select permission on User, as the other people pickers."""
	frappe.has_permission(USER, "select", throw=True)
	emails = frappe.parse_json(emails) if isinstance(emails, str) else emails
	if not isinstance(emails, list) or not all(isinstance(email, str) for email in emails):
		frappe.throw(_("Send the email addresses as a list"), frappe.ValidationError)
	return people_by_email(set(emails[: SEARCH_LIMIT * 5]))


def people_by_email(emails) -> dict[str, dict]:
	"""The name and photo behind each Team address: a User (by ID or email), else an
	Employee (by company email) the user may read, user permissions included. An
	address that is neither is left out. Users: only names and photos, read without
	permissions, as Desk shows them. Personal and preferred emails are not matched: they
	would tell whether a private address belongs to an employee."""
	emails = {email.lower() for email in emails if email}
	if not emails:
		return {}
	found = {}
	for row in frappe.get_all(
		USER,
		fields=["name", "email", "full_name", "user_image"],
		or_filters=[["name", "in", list(emails)], ["email", "in", list(emails)]],
	):
		for address in {(row.name or "").lower(), (row.email or "").lower()} & emails:
			found[address] = {
				"email": address,
				"user": row.name,
				"name": row.full_name or address,
				"image": row.user_image,
				"kind": "user",
			}
	missing = list(emails - set(found))
	if missing and frappe.has_permission(EMPLOYEE, "read"):
		for row in frappe.get_list(
			EMPLOYEE,
			fields=["employee_name", "image", "designation", "company_email"],
			filters={"company_email": ["in", missing]},
		):
			address = (row.company_email or "").lower()
			found.setdefault(
				address,
				{
					"email": address,
					"name": row.employee_name or address,
					"image": row.image,
					"designation": row.designation,
					"kind": "employee",
				},
			)
	return found
