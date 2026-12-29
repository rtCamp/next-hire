import frappe
from frappe.tests import IntegrationTestCase

from next_hire.api import candidates, sourcing
from next_hire.tests.utils import make_applicant, make_job
from next_hire.utils.constants import JOB_APPLICANT, JOB_APPLICANT_REJECTED, JOB_OPENING, JOB_OPENING_STAGE

EMAIL = "zqx.prefixcase@example.com"


class TestTalentPoolSearch(IntegrationTestCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		cls.job = make_job()
		applicant = make_applicant(applicant_name="Zqx Prefixcase", email_id=EMAIL)
		frappe.db.set_value(JOB_APPLICANT, applicant.name, "status", JOB_APPLICANT_REJECTED)
		cls.applicant = applicant.name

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
		applicant = make_applicant()
		stages = frappe.get_all(
			JOB_OPENING_STAGE,
			filters={
				"parent": applicant.job_title,
				"parenttype": JOB_OPENING,
				"parentfield": "custom_nh_stages",
			},
			fields=["stage", "candidate_email_template", "team_email_template"],
		)
		expected = {s.stage: bool(s.candidate_email_template or s.team_email_template) for s in stages}
		options = candidates.get_bulk_options([applicant.name])
		self.assertEqual({s["stage"]: s["has_email"] for s in options["stages"]}, expected)
