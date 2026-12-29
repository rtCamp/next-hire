from unittest.mock import patch

import frappe
from frappe.model.base_document import get_controller
from frappe.tests import IntegrationTestCase, set_user

from next_hire.api import jobs
from next_hire.tests.utils import (
	TEST_STAGES,
	make_designation,
	make_interview_type,
	make_job,
	make_skill,
	make_stage,
	make_user,
	unique,
)
from next_hire.utils import job_approval
from next_hire.utils.constants import (
	INTERVIEW_PIPELINE_TEMPLATE,
	JOB_OPENING,
	JOB_OPENING_APPROVED,
	JOB_OPENING_CLOSED,
	JOB_OPENING_DRAFT,
	JOB_OPENING_STAGE,
)

CREATOR = "nh-jobs-creator@example.com"
APPROVER = "nh-jobs-approver@example.com"


def stage_row(job: str, stage: str) -> frappe._dict:
	return frappe.db.get_value(
		JOB_OPENING_STAGE,
		{"parent": job, "parenttype": JOB_OPENING, "stage": stage},
		["time_limit", "interview_type"],
		as_dict=True,
	)


class TestJobApprovalEndpoints(IntegrationTestCase):
	def setUp(self):
		make_user(CREATOR, ["HR User"])
		make_user(APPROVER, ["HR Manager"])
		for patcher in (
			patch.object(job_approval, "enabled", return_value=True),
			patch.object(job_approval, "blockers", return_value=[]),
			patch("frappe.sendmail"),
		):
			patcher.start()
			self.addCleanup(patcher.stop)
		with set_user(CREATOR):
			self.job = make_job()
		frappe.set_user(APPROVER)

	def tearDown(self):
		frappe.set_user("Administrator")
		super().tearDown()

	def status(self) -> str:
		return frappe.db.get_value(JOB_OPENING, self.job, "status")

	def test_a_new_job_waits_as_a_draft(self):
		self.assertEqual(self.status(), JOB_OPENING_DRAFT)

	def test_an_approver_approves_the_job(self):
		self.assertEqual(jobs.decide_job(self.job, "approve"), {"status": JOB_OPENING_APPROVED})
		timeline = jobs.get_job_timeline(self.job)
		self.assertEqual(timeline["history"][0]["event"], job_approval.EVENT_APPROVED)

	def test_a_panel_member_cannot_read_the_approval_history(self):
		frappe.set_user(make_user("nh-job-panel@example.com", ["Interviewer"]))
		for endpoint in (jobs.get_job_timeline, jobs.get_job_activity):
			with self.subTest(endpoint=endpoint.__name__), self.assertRaises(frappe.PermissionError):
				endpoint(self.job)

	def test_send_back_and_reject_need_a_note(self):
		for decision in ("send_back", "reject"):
			with self.subTest(decision=decision), self.assertRaises(frappe.ValidationError):
				jobs.decide_job(self.job, decision)
		self.assertEqual(jobs.decide_job(self.job, "reject", "Not this year"), {"status": JOB_OPENING_CLOSED})

	def test_a_sent_back_job_is_asked_again(self):
		jobs.decide_job(self.job, "send_back", "Lower the pay")
		with set_user(CREATOR):
			self.assertEqual(jobs.ask_job_approval(self.job), {"status": JOB_OPENING_DRAFT})
		self.assertEqual(
			job_approval.history(frappe._dict(name=self.job))[0]["event"], job_approval.EVENT_REQUESTED
		)

	def test_only_a_sent_back_job_is_asked_again(self):
		with set_user(CREATOR), self.assertRaises(frappe.ValidationError):
			jobs.ask_job_approval(self.job)

	def test_an_hr_user_cannot_decide(self):
		with set_user(CREATOR), self.assertRaises(frappe.PermissionError):
			jobs.decide_job(self.job, "approve")

	def test_an_approver_cannot_approve_their_own_request(self):
		job = make_job()
		with self.assertRaises(frappe.PermissionError):
			jobs.decide_job(job, "approve")

	def test_an_approver_confirms_an_open_job_is_still_needed(self):
		job = make_job()
		frappe.db.set_value(JOB_OPENING, job, "status", "Open")
		jobs.confirm_job_needed(job)
		self.assertEqual(
			job_approval.history(frappe._dict(name=job))[0]["event"], job_approval.EVENT_STILL_NEEDED
		)
		with set_user(CREATOR), self.assertRaises(frappe.PermissionError):
			jobs.confirm_job_needed(job)

	def test_a_draft_is_not_confirmed_as_still_needed(self):
		with self.assertRaises(frappe.ValidationError):
			jobs.confirm_job_needed(self.job)


class TestJobEndpoints(IntegrationTestCase):
	def setUp(self):
		make_user(CREATOR, ["HR User"])
		self.job = make_job()
		frappe.set_user(CREATOR)

	def tearDown(self):
		frappe.set_user("Administrator")
		super().tearDown()

	def test_update_job_stage_sets_the_time_limit_and_interview_type(self):
		jobs.update_job_stage(self.job, TEST_STAGES[0], time_limit=3, interview_type=make_interview_type())
		self.assertEqual(
			stage_row(self.job, TEST_STAGES[0]), {"time_limit": 3, "interview_type": make_interview_type()}
		)
		jobs.update_job_stage(self.job, TEST_STAGES[0])
		self.assertEqual(stage_row(self.job, TEST_STAGES[0]), {"time_limit": 0, "interview_type": None})

	def test_update_job_stage_refuses_a_stage_not_in_the_job(self):
		with self.assertRaises(frappe.ValidationError):
			jobs.update_job_stage(self.job, "nh-test Not A Stage", time_limit=3)

	def test_update_job_stage_refuses_a_negative_time_limit(self):
		with self.assertRaises(frappe.ValidationError):
			jobs.update_job_stage(self.job, TEST_STAGES[0], time_limit=-1)

	def test_an_interviewer_cannot_update_a_job_stage(self):
		with set_user(make_user("nh-jobs-interviewer@example.com", ["Interviewer"])):
			with self.assertRaises(frappe.PermissionError):
				jobs.update_job_stage(self.job, TEST_STAGES[0], time_limit=3)

	def test_get_designation_skills_lists_the_designation_s_skills(self):
		frappe.set_user("Administrator")
		skill = make_skill(unique("nh-jobs-skill"))
		designation = make_designation(unique("nh-jobs-designation"), skills=(skill,))
		frappe.set_user(CREATOR)
		self.assertEqual(jobs.get_designation_skills(designation), [skill])

	def test_get_pipeline_template_returns_its_stages_in_order(self):
		frappe.set_user("Administrator")
		template = frappe.get_doc(
			{
				"doctype": INTERVIEW_PIPELINE_TEMPLATE,
				"template_name": unique("nh-jobs-template"),
				"stages": [{"stage": make_stage(stage)} for stage in reversed(TEST_STAGES)],
			}
		).insert(ignore_permissions=True)
		frappe.set_user(CREATOR)
		self.assertEqual(
			[row["stage"] for row in jobs.get_pipeline_template(template.name)], list(reversed(TEST_STAGES))
		)

	def test_set_state_drops_the_commit_callbacks_of_a_job_that_failed(self):
		frappe.set_user("Administrator")
		failing = make_job()
		callbacks = {}

		def on_update(doc):
			frappe.db.after_commit.add(callbacks.setdefault(doc.name, lambda: None))
			if doc.name == failing:
				frappe.throw("Hook failed")

		queued = len(frappe.db.after_commit)
		with patch.object(get_controller(JOB_OPENING), "on_update", on_update, create=True):
			result = jobs.set_state([self.job, failing], "closed")
		added = frappe.db.after_commit.cut(queued)
		self.assertEqual(result["changed"], [self.job])
		self.assertIn(callbacks[self.job], added)
		self.assertNotIn(callbacks[failing], added)

	def test_get_job_says_whether_the_user_may_change_the_job(self):
		self.assertTrue(jobs.get_job(self.job)["can_write"])
		with set_user(make_user("nh-jobs-interviewer@example.com", ["Interviewer"])):
			self.assertFalse(jobs.get_job(self.job)["can_write"])

	def test_a_job_without_approval_shows_its_creation_on_the_timeline(self):
		self.assertEqual(jobs.get_job_timeline(self.job)["steps"][0]["key"], "created")
