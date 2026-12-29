import frappe
from frappe.tests import IntegrationTestCase, set_user

from next_hire.api import candidate
from next_hire.tests.utils import (
	TEST_STAGES,
	make_applicant,
	make_designation,
	make_job,
	make_offer,
	make_user,
)
from next_hire.utils.constants import JOB_APPLICANT, JOB_APPLICANT_HOLD, TODO, TODO_OPEN

HR = "nh-candidate-hr@example.com"
OTHER_HR = "nh-candidate-other-hr@example.com"


class TestCandidateEndpoints(IntegrationTestCase):
	def setUp(self):
		make_user(HR, ["HR User"])
		make_user(OTHER_HR, ["HR User"])
		self.applicant = make_applicant(designation=make_designation())
		frappe.set_user(HR)

	def tearDown(self):
		frappe.set_user("Administrator")
		super().tearDown()

	def owners(self) -> list[str]:
		return frappe.get_all(
			TODO,
			filters={
				"reference_type": JOB_APPLICANT,
				"reference_name": self.applicant.name,
				"status": TODO_OPEN,
			},
			pluck="allocated_to",
		)

	def test_set_stage_moves_the_candidate(self):
		result = candidate.set_stage(self.applicant.name, TEST_STAGES[2], send_emails=0)
		self.assertEqual(
			frappe.db.get_value(JOB_APPLICANT, self.applicant.name, "custom_nh_stage"), TEST_STAGES[2]
		)
		self.assertEqual(result, {"interview": None, "emails_skipped": False})

	def test_set_stage_refuses_a_stage_of_another_job(self):
		with self.assertRaises(frappe.ValidationError):
			candidate.set_stage(self.applicant.name, "nh-test Not A Stage", send_emails=0)

	def test_set_owner_replaces_the_owner(self):
		candidate.set_owner(self.applicant.name, HR)
		owner = candidate.set_owner(self.applicant.name, OTHER_HR)
		self.assertEqual(self.owners(), [OTHER_HR])
		self.assertEqual(owner["full_name"], frappe.db.get_value("User", OTHER_HR, "full_name"))

	def test_set_owner_without_a_user_clears_the_owner(self):
		candidate.set_owner(self.applicant.name, HR)
		self.assertIsNone(candidate.set_owner(self.applicant.name))
		self.assertEqual(self.owners(), [])

	def test_set_owner_refuses_a_user_who_cannot_see_the_candidate(self):
		nobody = make_user("nh-candidate-nobody@example.com", ["Employee"])
		with self.assertRaises(frappe.PermissionError):
			candidate.set_owner(self.applicant.name, nobody)

	def test_other_applications_lists_the_same_email_on_other_jobs(self):
		frappe.set_user("Administrator")
		other = make_applicant(make_job(), email_id=self.applicant.email_id, status=JOB_APPLICANT_HOLD)
		frappe.set_user(HR)
		result = candidate.get_other_applications(self.applicant.name)
		self.assertEqual([row["name"] for row in result["rows"]], [other.name])

	def test_offer_defaults_start_with_the_candidate(self):
		defaults = candidate.get_offer_defaults(self.applicant.name)
		self.assertEqual(defaults["job_applicant"], self.applicant.name)
		self.assertEqual(defaults["applicant_email"], self.applicant.email_id)

	def test_offer_defaults_refuse_a_second_open_offer(self):
		frappe.set_user("Administrator")
		make_offer(self.applicant.name)
		frappe.set_user(HR)
		with self.assertRaises(frappe.ValidationError):
			candidate.get_offer_defaults(self.applicant.name)

	def test_email_options_list_the_accounts(self):
		options = candidate.get_email_options(self.applicant.name)
		self.assertIsInstance(options["accounts"], list)
		self.assertIn("default", options)

	def test_an_interviewer_gets_no_email_options(self):
		with set_user(make_user("nh-candidate-reader@example.com", ["Interviewer"])):
			with self.assertRaises(frappe.PermissionError):
				candidate.get_email_options(self.applicant.name)
