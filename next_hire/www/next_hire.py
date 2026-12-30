from urllib.parse import quote

import frappe
from frappe import _
from frappe.sessions import get_csrf_token
from frappe.utils import get_system_timezone

from next_hire.api.layouts import default_layouts
from next_hire.utils import exportable_doctypes, is_hr_staff
from next_hire.utils.constants import (
	APP_DOCTYPES,
	ENTRY_DOCTYPES,
	GUEST,
	LOGIN_ROUTE,
	REDIRECT_STATUS,
	SYSTEM_USER,
	USER,
)
from next_hire.utils.integrations import frappe_appointment, frappe_comment_xt
from next_hire.utils.interview_notes import notes_enabled

no_cache = 1


def get_context(context):
	if frappe.session.user == GUEST:
		request = frappe.local.request
		# The query string too: a shared link keeps its filters after login.
		target = "/" + request.path.lstrip("/")
		if query := request.query_string.decode("utf-8", "replace"):
			target += f"?{query}"
		frappe.local.flags.redirect_location = f"{LOGIN_ROUTE}?redirect-to={quote(target, safe='/')}"
		redirect = frappe.Redirect()
		redirect.http_status_code = REDIRECT_STATUS
		raise redirect

	check_app_access()
	context.boot = get_boot()
	return context


# Vite serves without Frappe, so fetch boot data here.
# Use GET since no CSRF token exists yet.
@frappe.whitelist(methods=["GET"], allow_guest=True)
def get_context_for_dev() -> dict:
	if not frappe.conf.developer_mode:
		frappe.throw(_("This method is only meant for developer mode"), frappe.PermissionError)

	if frappe.session.user != GUEST:
		check_app_access()
	return get_boot()


def check_app_access() -> None:
	if not has_app_access():
		frappe.throw(_("You do not have permission to access Next Hire"), frappe.PermissionError)


def has_app_access() -> bool:
	"""Desk users only, website users never get in."""
	if frappe.get_cached_value(USER, frappe.session.user, "user_type") != SYSTEM_USER:
		return False
	return any(frappe.has_permission(doctype, "read") for doctype in ENTRY_DOCTYPES)


def get_boot() -> dict:
	user = frappe.session.user
	boot = {"csrf_token": get_csrf_token(), "user": user}
	if user == GUEST:
		return boot

	user_doc = frappe.get_cached_value(USER, user, ["full_name", "first_name", "user_image"], as_dict=True)
	boot.update(
		{
			"full_name": user_doc.full_name or user,
			"first_name": user_doc.first_name or user_doc.full_name or user,
			"user_image": user_doc.user_image,
			**_permitted(),
			# Interview times are in the site's time zone, whatever the browser's is.
			"time_zone": get_system_timezone(),
			"frappe_appointment": frappe_appointment.installed(),
			"frappe_comment_xt": frappe_comment_xt.installed(),
			"hr_staff": is_hr_staff(),
			"interview_notes": notes_enabled(),
			"default_layouts": default_layouts(),
		}
	)
	return boot


def _permitted() -> dict[str, list[str]]:
	"""The app's doctypes in each of Frappe's boot lists (`can_read`, `can_write`, ...),
	the ones Desk's boot sends: role permissions and shared documents, built once per
	request. Only the app's doctypes, to keep the page small."""
	doctypes = {*APP_DOCTYPES, *frappe_appointment.app_doctypes()}
	user = frappe.get_user()
	user.get_can_read()  # builds the lists
	permitted = {
		key: sorted(doctypes.intersection(getattr(user, key)))
		for key in ("can_read", "can_write", "can_create", "can_delete", "can_submit", "can_cancel")
	}
	return {**permitted, "can_export": sorted(doctypes.intersection(exportable_doctypes()))}
