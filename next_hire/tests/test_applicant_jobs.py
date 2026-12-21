# Run every test in this file (the steps are mocked; nothing is written):
#   bench --site <test-site> run-tests --module next_hire.tests.test_applicant_jobs

from unittest.mock import MagicMock, call, patch

import frappe
from frappe.tests import IntegrationTestCase
from frappe.utils import CallbackManager

from next_hire.utils import applicant_jobs
from next_hire.utils.applicant_jobs import RESUME, STAGE_EMAILS


def _step(name: str, calls: list, fail: list | None = None) -> MagicMock:
	"""A step that records its call and raises the errors of `fail`, one per call."""
	fail = list(fail or [])

	def run(**kwargs):
		calls.append(name)
		if fail:
			raise fail.pop(0)

	method = MagicMock(side_effect=run)
	method.__name__ = name
	return method


class TestApplicantJobs(IntegrationTestCase):
	def setUp(self):
		frappe.local.flags.pop(applicant_jobs.PENDING_FLAG, None)
		patches = [
			patch("next_hire.utils.applicant_jobs.frappe.db.commit"),
			patch("next_hire.utils.applicant_jobs.frappe.db.rollback"),
			patch("next_hire.utils.applicant_jobs.frappe.log_error"),
			patch("next_hire.utils.applicant_jobs.time.sleep"),
		]
		for item in patches:
			item.start()
			self.addCleanup(item.stop)

	def run_steps(self, steps: dict, emails, process, ai_skipped=False, done_reading=None):
		def process_and_skip(**kwargs):
			process(**kwargs)
			frappe.flags.next_hire_ai_skipped = ai_skipped

		process_and_skip.__name__ = "process_applicant"
		with (
			patch("next_hire.utils.pipeline.send_stage_emails", emails),
			patch("next_hire.utils.resume.process_applicant", process_and_skip),
			patch("next_hire.utils.resume.enqueue_ai") as enqueue_ai,
			patch("next_hire.utils.resume.done_reading", done_reading or MagicMock()),
		):
			applicant_jobs.run_steps("JA-TEST", steps)
		return enqueue_ai

	def test_read_resume_again_is_done_when_no_ai_job_follows(self):
		calls = []
		done = MagicMock()
		self.run_steps(
			{RESUME: {"parse": True, "reading": "mark"}},
			_step("emails", calls),
			_step("resume", calls),
			done_reading=done,
		)
		done.assert_called_once_with("JA-TEST", "mark")
		# An AI job follows: it clears the mark when it ends, not this one.
		done = MagicMock()
		self.run_steps(
			{RESUME: {"parse": True}}, _step("emails", calls), _step("resume", calls), True, done_reading=done
		)
		done.assert_not_called()

	def test_the_reading_mark_round_trips(self):
		from next_hire.utils import resume

		frappe.cache.set_value(resume._reading_key("JA-TEST"), "mark", expires_in_sec=60)
		self.assertTrue(resume.is_reading("JA-TEST"))
		# An automatic job, or one of an older Read resume again, leaves the mark.
		resume.done_reading("JA-TEST", None)
		resume.done_reading("JA-TEST", "older")
		self.assertTrue(resume.is_reading("JA-TEST"))
		resume.done_reading("JA-TEST", "mark")
		self.assertFalse(resume.is_reading("JA-TEST"))

	def test_read_resume_again_passes_its_mark_to_the_job(self):
		after_commit, after_rollback = CallbackManager(), CallbackManager()
		with (
			patch.object(frappe.db, "after_commit", after_commit),
			patch.object(frappe.db, "after_rollback", after_rollback),
		):
			applicant_jobs.queue("JA-TEST", RESUME, parse=True, force_ai=True, reading="mark")
			applicant_jobs.queue("JA-TEST", RESUME, parse=False)
		with patch("next_hire.utils.applicant_jobs.frappe.enqueue") as enqueue:
			after_commit.run()
		self.assertEqual(
			enqueue.call_args.kwargs["steps"],
			{RESUME: {"parse": True, "force_ai": True, "reading": "mark"}},
		)

	def test_one_job_per_applicant_with_its_steps(self):
		# CallbackManager has __slots__, so a fresh one stands in for the transaction's.
		after_commit, after_rollback = CallbackManager(), CallbackManager()
		with (
			patch.object(frappe.db, "after_commit", after_commit),
			patch.object(frappe.db, "after_rollback", after_rollback),
		):
			applicant_jobs.queue("JA-TEST", STAGE_EMAILS, stage="Screening")
			applicant_jobs.queue("JA-TEST", RESUME, parse=True)
			applicant_jobs.queue("JA-TEST", RESUME, parse=False)
		self.assertEqual(len(after_commit._functions), 1)
		with patch("next_hire.utils.applicant_jobs.frappe.enqueue") as enqueue:
			after_commit.run()
		enqueue.assert_called_once_with(
			applicant_jobs.run_steps,
			queue="long",
			applicant="JA-TEST",
			steps={STAGE_EMAILS: {"stage": "Screening"}, RESUME: {"parse": True, "force_ai": False}},
		)

	def test_the_emails_go_before_the_resume_and_ai_last(self):
		calls = []
		emails, process = _step("emails", calls), _step("resume", calls)
		enqueue_ai = self.run_steps(
			{RESUME: {"parse": True}, STAGE_EMAILS: {"stage": "Screening"}}, emails, process, ai_skipped=True
		)
		self.assertEqual(calls, ["emails", "resume"])
		self.assertEqual(
			process.call_args, call(applicant="JA-TEST", new_transaction=True, ask_ai=False, parse=True)
		)
		enqueue_ai.assert_called_once_with("JA-TEST", force_ai=False, reading=None)

	def test_a_forced_ai_job_is_not_merged_with_an_automatic_one(self):
		from next_hire.utils import resume

		with patch("next_hire.utils.resume.frappe.enqueue") as enqueue:
			resume.enqueue_ai("JA-TEST")
			resume.enqueue_ai("JA-TEST", force_ai=True)
		ids = [item.kwargs["job_id"] for item in enqueue.call_args_list]
		self.assertEqual(ids, ["next_hire:ai:JA-TEST", "next_hire:ai:forced:JA-TEST"])
		self.assertEqual([item.kwargs["force_ai"] for item in enqueue.call_args_list], [False, True])

	def test_read_resume_again_asks_the_ai_job_to_score_a_closed_candidate(self):
		calls = []
		process = _step("resume", calls)
		enqueue_ai = self.run_steps(
			{RESUME: {"parse": True, "force_ai": True}}, _step("emails", calls), process, ai_skipped=True
		)
		self.assertEqual(process.call_args.kwargs["force_ai"], True)
		enqueue_ai.assert_called_once_with("JA-TEST", force_ai=True, reading=None)

	def test_no_ai_job_when_the_answer_is_kept(self):
		calls = []
		enqueue_ai = self.run_steps(
			{RESUME: {"parse": False}}, _step("emails", calls), _step("resume", calls)
		)
		enqueue_ai.assert_not_called()

	def test_a_conflict_runs_only_that_step_again(self):
		calls = []
		conflict = frappe.QueryDeadlockError("1020")
		emails = _step("emails", calls)
		process = _step("resume", calls, fail=[conflict, conflict])
		self.run_steps({STAGE_EMAILS: {"stage": "Screening"}, RESUME: {"parse": True}}, emails, process)
		self.assertEqual(calls, ["emails", "resume", "resume", "resume"])

	def test_a_failed_email_step_still_reads_the_resume(self):
		calls = []
		emails = _step("emails", calls, fail=[ValueError("bad template")])
		self.run_steps(
			{STAGE_EMAILS: {"stage": "Screening"}, RESUME: {"parse": True}}, emails, _step("resume", calls)
		)
		self.assertEqual(calls, ["emails", "resume"])
