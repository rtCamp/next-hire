# Run every test in this file, on a test site (it creates a user):
#   bench --site <test-site> run-tests --module next_hire.tests.test_api_permissions

import frappe
from frappe.tests import IntegrationTestCase

from next_hire.api import candidate, jobs
from next_hire.tests.test_boot import make_user
from next_hire.utils.constants import JOB_APPLICANT, JOB_OPENING


class TestMovedEndpoints(IntegrationTestCase):
	def setUp(self):
		self.applicant = frappe.db.get_value(JOB_APPLICANT, {}, "name")
		self.job = frappe.db.get_value(JOB_OPENING, {}, "name")
		if not (self.applicant and self.job):
			self.skipTest("Needs a Job Applicant and a Job Opening on this site")
		self.calls = {
			"refresh_resume": lambda: candidate.refresh_resume(self.applicant),
			"get_resume_reading": lambda: candidate.get_resume_reading(self.applicant),
			"send_stage_emails_now": lambda: candidate.send_stage_emails_now(self.applicant, "Any"),
			"search_job_stages": lambda: jobs.search_job_stages(
				JOB_OPENING, "", "name", 0, 20, {"job": self.job}
			),
		}

	def assert_refused(self, user: str):
		for name, call in self.calls.items():
			with self.subTest(endpoint=name, user=user), self.set_user(user):
				with self.assertRaises(frappe.PermissionError):
					call()

	def test_a_guest_is_refused(self):
		self.assert_refused("Guest")

	def test_a_user_without_a_role_is_refused(self):
		self.assert_refused(make_user("nh-api-nobody@example.com", []))

	def test_hr_reads_the_job_stages(self):
		self.assertIsInstance(self.calls["search_job_stages"](), list)
		self.assertIsInstance(self.calls["get_resume_reading"](), bool)
