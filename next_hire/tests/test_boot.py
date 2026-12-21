# Run every test in this file, on a test site (the tests create users and records):
#   bench --site <test-site> run-tests --module next_hire.tests.test_boot

from types import SimpleNamespace
from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase, set_user

from next_hire.utils.constants import APP_DOCTYPES, GUEST, INTERVIEW, LOGIN_ROUTE, REDIRECT_STATUS, USER
from next_hire.www.next_hire import get_boot, get_context, get_context_for_dev, has_app_access


def make_user(email: str, roles: list[str]) -> str:
	if not frappe.db.exists(USER, email):
		frappe.get_doc(
			{"doctype": USER, "email": email, "first_name": email.split("@")[0], "send_welcome_email": 0}
		).insert(ignore_permissions=True)
	user = frappe.get_doc(USER, email)
	user.set("roles", [])
	user.add_roles(*roles)
	return email


def permitted(user: str, ptype: str) -> set[str]:
	# Frappe's boot lists leave Single doctypes out of can_create: a Single is never created.
	return {
		doctype
		for doctype in APP_DOCTYPES
		if frappe.has_permission(doctype, ptype, user=user)
		and not (ptype == "create" and frappe.get_meta(doctype).issingle)
	}


class TestBoot(IntegrationTestCase):
	def setUp(self):
		# get_csrf_token needs a request session, which tests do not have.
		patcher = patch("next_hire.www.next_hire.get_csrf_token", return_value="test-token")
		patcher.start()
		self.addCleanup(patcher.stop)

	def test_guest_gets_no_permissions(self):
		with set_user(GUEST):
			boot = get_boot()
		self.assertEqual(boot["user"], GUEST)
		self.assertNotIn("can_read", boot)

	def test_boot_lists_match_frappe_permissions(self):
		for email, roles in (
			("nh-recruiter@example.com", ["HR User"]),
			("nh-interviewer@example.com", ["Interviewer"]),
		):
			user = make_user(email, roles)
			with set_user(user):
				boot = get_boot()
			for ptype in ("read", "write", "create", "delete"):
				self.assertEqual(
					set(boot[f"can_{ptype}"]) & set(APP_DOCTYPES), permitted(user, ptype), f"{email} {ptype}"
				)

	def test_interviewer_has_app_access(self):
		user = make_user("nh-interviewer@example.com", ["Interviewer"])
		with set_user(user):
			self.assertTrue(has_app_access())
			self.assertIn(INTERVIEW, get_boot()["can_read"])

	def test_website_user_has_no_app_access(self):
		# A user without desk roles is a Website User, whatever the doctype permissions say.
		user = make_user("nh-website-user@example.com", [])
		with set_user(user):
			self.assertFalse(has_app_access())

	def test_desk_user_without_entry_permission_has_no_app_access(self):
		user = make_user("nh-employee@example.com", ["Employee"])
		with set_user(user), patch("next_hire.www.next_hire.frappe.has_permission", return_value=False):
			self.assertFalse(has_app_access())


class TestPageEntry(IntegrationTestCase):
	"""The security gates of the /next-hire page and the dev server boot method."""

	def setUp(self):
		patcher = patch("next_hire.www.next_hire.get_csrf_token", return_value="test-token")
		patcher.start()
		self.addCleanup(patcher.stop)

	def page_request(self):
		return patch.object(
			frappe.local, "request", SimpleNamespace(path="/next-hire/dashboard"), create=True
		)

	def test_guest_is_redirected_to_login(self):
		with set_user(GUEST), self.page_request(), self.assertRaises(frappe.Redirect) as raised:
			get_context(frappe._dict())
		self.assertEqual(raised.exception.http_status_code, REDIRECT_STATUS)
		self.assertEqual(
			frappe.local.flags.redirect_location, f"{LOGIN_ROUTE}?redirect-to=/next-hire/dashboard"
		)

	def test_page_denies_user_without_app_access(self):
		user = make_user("nh-website-user@example.com", [])
		with set_user(user), self.page_request(), self.assertRaises(frappe.PermissionError):
			get_context(frappe._dict())

	def test_page_adds_boot_data_for_user_with_app_access(self):
		user = make_user("nh-interviewer@example.com", ["Interviewer"])
		with set_user(user), self.page_request():
			context = get_context(frappe._dict())
		self.assertEqual(context.boot["user"], user)

	def test_dev_boot_needs_developer_mode(self):
		with patch.dict(frappe.conf, {"developer_mode": 0}), self.assertRaises(frappe.PermissionError):
			get_context_for_dev()

	def test_dev_boot_denies_user_without_app_access(self):
		user = make_user("nh-website-user@example.com", [])
		with (
			patch.dict(frappe.conf, {"developer_mode": 1}),
			set_user(user),
			self.assertRaises(frappe.PermissionError),
		):
			get_context_for_dev()

	def test_dev_boot_gives_guest_boot_data(self):
		with patch.dict(frappe.conf, {"developer_mode": 1}), set_user(GUEST):
			self.assertEqual(get_context_for_dev()["user"], GUEST)

	def test_dev_boot_gives_boot_data_to_user_with_app_access(self):
		user = make_user("nh-interviewer@example.com", ["Interviewer"])
		with patch.dict(frappe.conf, {"developer_mode": 1}), set_user(user):
			self.assertEqual(get_context_for_dev()["user"], user)
