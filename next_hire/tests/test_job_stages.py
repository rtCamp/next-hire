# Run on a test site (the tests read jobs and candidates; nothing is saved):
#   bench --site <test-site> run-tests --module next_hire.tests.test_job_stages

import frappe
from frappe.tests import IntegrationTestCase

from next_hire.utils.constants import JOB_APPLICANT, JOB_OPENING, JOB_OPENING_STAGE
from next_hire.utils.pipeline import validate_removed_stages
from next_hire.utils.settings import closed_statuses


def without_stage(name: str, stage: str):
	"""The job with `stage` taken out, as a save would see it. Only Next Hire's check runs,
	so other apps' Job Opening rules on the site do not decide the result."""
	job = frappe.get_doc(JOB_OPENING, name)
	job._doc_before_save = frappe.get_doc(JOB_OPENING, name)
	job.set("custom_nh_stages", [row for row in job.custom_nh_stages if row.stage != stage])
	return job


class TestStageRemoval(IntegrationTestCase):
	def test_a_stage_with_candidates_cannot_be_removed(self):
		row = frappe.db.get_value(
			JOB_APPLICANT,
			{"custom_nh_stage": ["is", "set"], "status": ["not in", closed_statuses()]},
			["job_title", "custom_nh_stage"],
			as_dict=True,
		)
		if not row or not frappe.db.exists(
			JOB_OPENING_STAGE, {"parent": row.job_title, "stage": row.custom_nh_stage}
		):
			self.skipTest("Needs a candidate in one of their job's stages")
		with self.assertRaises(frappe.ValidationError):
			validate_removed_stages(without_stage(row.job_title, row.custom_nh_stage))

	def test_an_empty_stage_can_be_removed(self):
		for name in frappe.get_all(JOB_OPENING, filters={"status": "Open"}, pluck="name", limit=20):
			stages = frappe.get_all(JOB_OPENING_STAGE, filters={"parent": name}, pluck="stage")
			for stage in stages:
				if not frappe.db.exists(
					JOB_APPLICANT,
					{"job_title": name, "custom_nh_stage": stage, "status": ["not in", closed_statuses()]},
				):
					validate_removed_stages(without_stage(name, stage))
					return
		self.skipTest("Needs an open job with an empty stage")
