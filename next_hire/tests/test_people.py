import frappe
from frappe.tests import IntegrationTestCase, set_user

from next_hire.api import people
from next_hire.tests.utils import make_employee, make_user, unique
from next_hire.utils.constants import EMPLOYEE

HR = "nh-people-hr@example.com"


class TestPeople(IntegrationTestCase):
	def setUp(self):
		make_user(HR, ["HR User"])

	def tearDown(self):
		frappe.set_user("Administrator")
		super().tearDown()

	def test_search_employees_finds_active_employees_by_name(self):
		name = unique("nh-people")
		active = make_employee(first_name=name)
		make_employee(first_name=name, status="Left", relieving_date=frappe.utils.today())
		frappe.set_user(HR)
		self.assertEqual([row["employee"] for row in people.search_employees(name)], [active])

	def test_people_by_email_finds_users_and_company_emails(self):
		company_email = f"{unique('nh-people').replace(' ', '-')}@example.com"
		employee = make_employee(company_email=company_email)
		frappe.set_user(HR)
		found = people.get_people_by_email([HR, company_email, "nh-nobody@example.com"])
		self.assertEqual(found[HR]["kind"], "user")
		self.assertEqual(
			found[company_email]["name"], frappe.db.get_value(EMPLOYEE, employee, "employee_name")
		)
		self.assertNotIn("nh-nobody@example.com", found)

	def test_people_by_email_needs_a_list(self):
		frappe.set_user(HR)
		with self.assertRaises(frappe.ValidationError):
			people.get_people_by_email('"one@example.com"')

	def test_a_website_user_cannot_search_employees(self):
		with (
			set_user(make_user("nh-people-website@example.com", [])),
			self.assertRaises(frappe.PermissionError),
		):
			people.search_employees("nh")
