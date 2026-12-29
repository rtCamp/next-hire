import frappe
from frappe.tests import IntegrationTestCase, set_user

from next_hire.api import candidate, candidates
from next_hire.patches import remove_interviewer_job_level_1
from next_hire.tests.utils import make_applicant, make_interview, make_job, make_user
from next_hire.utils.constants import (
	INTERVIEWER,
	JOB_APPLICANT,
	JOB_OPENING,
)

PANEL = "nh-perm-panel@example.com"


class TestPanelMemberFields(IntegrationTestCase):
	def test_a_panel_member_gets_no_private_fields(self):
		make_user(PANEL, [INTERVIEWER])
		job = make_job()
		applicant = make_applicant(job).name
		make_interview(applicant, panel=[PANEL])
		remove_interviewer_job_level_1.execute()
		self.addCleanup(frappe.clear_cache)
		with set_user(PANEL):
			self.assertNotIn(1, frappe.get_meta(JOB_OPENING).get_permlevel_access("read"))
			self.assertNotIn(1, frappe.get_meta(JOB_APPLICANT).get_permlevel_access("read"))
			self.assertEqual(candidate.get_candidate(applicant)["job"]["name"], job)


class TestPanelMemberWithoutJobRead(IntegrationTestCase):
	"""Many sites give Guest, so every user, read on Job Opening. Without it the panel member's
	pages still work and name the job."""

	def setUp(self):
		frappe.db.savepoint("nh_no_job_read")
		make_user(PANEL, [INTERVIEWER])
		self.job = make_job()
		self.applicant = make_applicant(self.job).name
		make_interview(self.applicant, panel=[PANEL])
		frappe.db.delete(
			"Custom DocPerm", {"parent": JOB_OPENING, "role": ["in", ["Guest", "All", INTERVIEWER]]}
		)
		frappe.clear_cache()
		self.addCleanup(self.restore_rules)

	def restore_rules(self):
		frappe.db.rollback(save_point="nh_no_job_read")
		frappe.clear_cache()

	def test_the_candidate_pages_work_without_job_read(self):
		with set_user(PANEL):
			self.assertFalse(frappe.has_permission(JOB_OPENING, "read"))
			[row] = candidates.get_candidates(job=self.job)["rows"]
			self.assertEqual(row["job_title"], frappe.db.get_value(JOB_OPENING, self.job, "job_title"))
			self.assertEqual(candidates.get_candidates_count(job=self.job)["count"], 1)
			self.assertEqual(candidates.get_stages(job=self.job)["active"], 1)
			self.assertEqual(candidates.get_candidates(job=self.job, overdue=True)["rows"], [])
			self.assertEqual(candidate.get_candidate(self.applicant)["job"]["name"], self.job)


class TestRemoveInterviewerJobRules(IntegrationTestCase):
	def rule(self, permlevel: int, **rights) -> str:
		frappe.db.delete(
			"Custom DocPerm", {"parent": JOB_OPENING, "role": INTERVIEWER, "permlevel": permlevel}
		)
		return (
			frappe.get_doc(
				{
					"doctype": "Custom DocPerm",
					"parent": JOB_OPENING,
					"parenttype": "DocType",
					"parentfield": "permissions",
					"role": INTERVIEWER,
					"permlevel": permlevel,
					"read": 1,
					**rights,
				}
			)
			.insert(ignore_permissions=True)
			.name
		)

	def test_removes_only_the_level_1_read_rule(self):
		removed, kept = self.rule(1), self.rule(0)
		self.addCleanup(frappe.clear_cache)
		remove_interviewer_job_level_1.execute()
		self.assertFalse(frappe.db.exists("Custom DocPerm", removed))
		self.assertTrue(frappe.db.exists("Custom DocPerm", kept))

	def test_keeps_a_rule_with_more_rights(self):
		kept = self.rule(1, write=1)
		self.addCleanup(frappe.clear_cache)
		remove_interviewer_job_level_1.execute()
		self.assertTrue(frappe.db.exists("Custom DocPerm", kept))
