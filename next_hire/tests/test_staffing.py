import frappe
from frappe.tests import IntegrationTestCase, set_user
from frappe.utils import add_days, today

from next_hire.api import staffing
from next_hire.tests.utils import company, make_designation, make_job, make_user, unique
from next_hire.utils.constants import STAFFING_PLAN

MANAGER = "nh-staffing-manager@example.com"


def make_plan(designation: str, vacancies: int = 2) -> str:
	"""A submitted plan: a job may follow only a submitted one."""
	doc = frappe.get_doc(
		{
			"doctype": STAFFING_PLAN,
			"company": company(),
			"from_date": today(),
			"to_date": add_days(today(), 90),
			"staffing_details": [{"designation": designation, "vacancies": vacancies}],
		}
	)
	doc.insert(set_name=unique("nh-staffing plan"), ignore_permissions=True)
	doc.submit()
	return doc.name


class TestStaffingPlans(IntegrationTestCase):
	def setUp(self):
		designation = make_designation(unique("nh-staffing"))
		self.plan = make_plan(designation)
		make_job(designation=designation, staffing_plan=self.plan)
		frappe.set_user(make_user(MANAGER, ["HR Manager"]))

	def tearDown(self):
		frappe.set_user("Administrator")
		super().tearDown()

	def test_a_plan_shows_its_positions_and_jobs(self):
		[row] = staffing.get_plans(search=self.plan)["rows"]
		self.assertEqual((row["name"], row["positions"], row["jobs"]), (self.plan, 2, 1))
		self.assertEqual(staffing.get_plans_count(search=self.plan), {"count": 1, "more": False})

	def test_the_state_filters_by_docstatus(self):
		self.assertEqual(staffing.get_plans(state="draft", search=self.plan)["rows"], [])
		self.assertEqual(len(staffing.get_plans(state="submitted", search=self.plan)["rows"]), 1)
		with self.assertRaises(frappe.ValidationError):
			staffing.get_plans(state="nh-test")

	def test_a_user_without_a_role_cannot_read_plans(self):
		with set_user(make_user("nh-staffing-nobody@example.com", [])):
			with self.assertRaises(frappe.PermissionError):
				staffing.get_plans()
