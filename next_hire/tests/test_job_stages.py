import frappe
from frappe.tests import IntegrationTestCase

from next_hire.tests.utils import TEST_STAGES, make_applicant, make_job
from next_hire.utils.constants import JOB_OPENING
from next_hire.utils.pipeline import validate_removed_stages


def without_stage(name: str, stage: str):
	"""The job with `stage` taken out, as a save would see it. Only Next Hire's check runs,
	so other apps' Job Opening rules on the site do not decide the result."""
	job = frappe.get_doc(JOB_OPENING, name)
	job._doc_before_save = frappe.get_doc(JOB_OPENING, name)
	job.set("custom_nh_stages", [row for row in job.custom_nh_stages if row.stage != stage])
	return job


class TestStageRemoval(IntegrationTestCase):
	def test_a_stage_with_candidates_cannot_be_removed(self):
		applicant = make_applicant()
		with self.assertRaises(frappe.ValidationError):
			validate_removed_stages(without_stage(applicant.job_title, applicant.custom_nh_stage))

	def test_an_empty_stage_can_be_removed(self):
		validate_removed_stages(without_stage(make_job(), TEST_STAGES[-1]))
