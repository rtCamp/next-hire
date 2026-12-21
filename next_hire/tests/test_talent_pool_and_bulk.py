# Run every test in this file, on a test site (it creates an applicant):
#   bench --site <test-site> run-tests --module next_hire.tests.test_talent_pool_and_bulk

import frappe
from frappe.tests import IntegrationTestCase

from next_hire.api import candidates, sourcing
from next_hire.utils.constants import JOB_APPLICANT, JOB_APPLICANT_REJECTED, JOB_OPENING, JOB_OPENING_STAGE

EMAIL = "zqx.prefixcase@example.com"


class TestTalentPoolSearch(IntegrationTestCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		jobs = frappe.get_all(JOB_OPENING, filters={"status": "Open"}, pluck="name", limit=2)
		cls.applicant = None
		if len(jobs) < 2:
			return
		cls.job, other = jobs
		applicant = frappe.get_doc(
			{
				"doctype": JOB_APPLICANT,
				"applicant_name": "Zqx Prefixcase",
				"email_id": EMAIL,
				"job_title": other,
			}
		)
		applicant.flags.send_stage_emails = False
		applicant.insert(ignore_permissions=True)
		frappe.db.set_value(JOB_APPLICANT, applicant.name, "status", JOB_APPLICANT_REJECTED)
		cls.applicant = applicant.name

	def setUp(self):
		if not self.applicant:
			self.skipTest("Needs two open Job Openings")

	def found(self, txt: str) -> bool:
		rows = sourcing.get_talent_pool(self.job, txt=txt, limit=100)["rows"]
		return any(row["id"] == self.applicant for row in rows)

	def test_the_start_of_the_name_or_email_matches(self):
		self.assertTrue(self.found("Zqx"))
		self.assertTrue(self.found("zqx pre"))
		self.assertTrue(self.found("zqx.prefix"))

	def test_only_the_start_matches(self):
		self.assertFalse(self.found("Prefixcase"))

	def test_wildcards_are_plain_text(self):
		self.assertFalse(self.found("%qx"))
		self.assertFalse(self.found("_qx"))


class TestBulkOptionsStageEmails(IntegrationTestCase):
	def test_has_email_follows_the_stage_templates(self):
		row = frappe.get_all(
			JOB_APPLICANT,
			filters={"job_title": ["is", "set"]},
			fields=["name", "job_title"],
			order_by="creation desc",
			limit=1,
		)
		if not row:
			self.skipTest("Needs a Job Applicant")
		stages = frappe.get_all(
			JOB_OPENING_STAGE,
			filters={
				"parent": row[0].job_title,
				"parenttype": JOB_OPENING,
				"parentfield": "custom_nh_stages",
			},
			fields=["stage", "candidate_email_template", "team_email_template"],
		)
		if not stages:
			self.skipTest("The applicant's job has no stages")
		expected = {s.stage: bool(s.candidate_email_template or s.team_email_template) for s in stages}
		options = candidates.get_bulk_options([row[0].name])
		self.assertEqual({s["stage"]: s["has_email"] for s in options["stages"]}, expected)
