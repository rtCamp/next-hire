import frappe
from frappe.tests import IntegrationTestCase, set_user

from next_hire.api import account
from next_hire.tests.utils import make_user
from next_hire.utils.constants import USER

USER_ID = "nh-account-user@example.com"


class TestAccount(IntegrationTestCase):
	def setUp(self):
		frappe.set_user(make_user(USER_ID, ["HR User", "Interviewer"]))

	def tearDown(self):
		frappe.set_user("Administrator")
		super().tearDown()

	def test_the_profile_names_the_highest_hiring_role(self):
		profile = account.get_profile()
		self.assertEqual((profile["email"], profile["role"]), (USER_ID, "HR User"))

	def test_save_profile_changes_only_profile_fields(self):
		profile = account.save_profile({"first_name": "Ann", "last_name": "Lee", "user_type": "Website User"})
		self.assertEqual(profile["full_name"], "Ann Lee")
		self.assertEqual(frappe.db.get_value(USER, USER_ID, "user_type"), "System User")

	def test_save_profile_needs_a_first_name(self):
		with self.assertRaises(frappe.ValidationError):
			account.save_profile({"first_name": " "})

	def test_a_guest_has_no_profile_to_save(self):
		with set_user("Guest"), self.assertRaises(frappe.PermissionError):
			account.save_profile({"first_name": "Ann"})
