from types import SimpleNamespace
from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase, set_user

from next_hire.tests.utils import make_user
from next_hire.utils.constants import APP_DOCTYPES, GUEST, INTERVIEW, LOGIN_ROUTE, REDIRECT_STATUS, USER
from next_hire.www.next_hire import get_boot, get_context, get_context_for_dev, has_app_access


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
	def setUp(self):
		patcher = patch("next_hire.www.next_hire.get_csrf_token", return_value="test-token")
		patcher.start()
		self.addCleanup(patcher.stop)

	def page_request(self, query: bytes = b""):
		return patch.object(
			frappe.local,
			"request",
			SimpleNamespace(path="/next-hire/dashboard", query_string=query),
			create=True,
		)

	def test_guest_is_redirected_to_login(self):
		with set_user(GUEST), self.page_request(), self.assertRaises(frappe.Redirect) as raised:
			get_context(frappe._dict())
		self.assertEqual(raised.exception.http_status_code, REDIRECT_STATUS)
		self.assertEqual(
			frappe.local.flags.redirect_location, f"{LOGIN_ROUTE}?redirect-to=/next-hire/dashboard"
		)

	def test_guest_keeps_the_filters_of_a_shared_link_after_login(self):
		with (
			set_user(GUEST),
			self.page_request(b"status=Open&job=JOB-1"),
			self.assertRaises(frappe.Redirect),
		):
			get_context(frappe._dict())
		self.assertEqual(
			frappe.local.flags.redirect_location,
			f"{LOGIN_ROUTE}?redirect-to=/next-hire/dashboard%3Fstatus%3DOpen%26job%3DJOB-1",
		)

	def test_a_query_string_that_is_not_utf_8_still_redirects(self):
		with set_user(GUEST), self.page_request(b"q=\xff"), self.assertRaises(frappe.Redirect):
			get_context(frappe._dict())
		self.assertEqual(
			frappe.local.flags.redirect_location,
			f"{LOGIN_ROUTE}?redirect-to=/next-hire/dashboard%3Fq%3D%EF%BF%BD",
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
