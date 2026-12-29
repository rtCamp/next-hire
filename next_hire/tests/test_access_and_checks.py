from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase
from frappe.utils import add_days, today

from next_hire.api import analytics, candidates, jobs, records
from next_hire.tests.test_report_fixes import without
from next_hire.tests.utils import make_job
from next_hire.utils import check_interview_change, interview_scope
from next_hire.utils.constants import INTERVIEW, JOB_OFFER, JOB_OPENING, NEXT_HIRE_SETTINGS

QUESTION_DOCTYPE = "Interview Question"


class TestStageTimeLimit(IntegrationTestCase):
	def test_a_whole_number_of_days_is_kept(self):
		self.assertEqual(jobs._time_limit(5, "HR Screening"), 5)
		self.assertEqual(jobs._time_limit(None, "HR Screening"), 0)
		self.assertEqual(jobs._time_limit(0, "HR Screening"), 0)

	def test_a_negative_or_partial_limit_is_refused_not_changed(self):
		for value in (-3, 1.5):
			with self.assertRaises(frappe.ValidationError):
				jobs._time_limit(value, "HR Screening")


class TestBulkCloseCountsRealChanges(IntegrationTestCase):
	def test_a_job_already_open_is_not_counted(self):
		job = make_job()
		self.assertEqual(jobs.set_state([job], "open"), {"changed": [], "failed": [], "dates": {}})

	def test_undo_of_a_close_keeps_the_dates(self):
		closes_on, opened_on = add_days(today(), 30), add_days(today(), -30)
		job = make_job(closes_on=closes_on)
		frappe.db.set_value(JOB_OPENING, job, "custom_nh_opened_on", opened_on)
		closed = jobs.set_state([job], "closed")
		self.assertIsNone(frappe.db.get_value(JOB_OPENING, job, "closes_on"))
		jobs.set_state([job], "open", restore=closed["dates"])
		row = frappe.db.get_value(JOB_OPENING, job, ["closes_on", "custom_nh_opened_on"], as_dict=True)
		self.assertEqual((str(row.closes_on), str(row.custom_nh_opened_on)), (closes_on, opened_on))
		# A plain reopen opens the job again today.
		jobs.set_state([job], "closed")
		jobs.set_state([job], "open")
		self.assertEqual(str(frappe.db.get_value(JOB_OPENING, job, "custom_nh_opened_on")), today())


class TestNamingFieldLocked(IntegrationTestCase):
	def test_a_saved_question_keeps_its_text(self):
		question = frappe.get_doc({"doctype": QUESTION_DOCTYPE, "question": "QA lock test question"}).insert(
			ignore_permissions=True
		)
		field = records._field(question.meta.get_field("question"), question)
		self.assertTrue(field["read_only"])
		self.assertTrue(field["description"])

	def test_a_new_question_can_be_typed(self):
		question = frappe.new_doc(QUESTION_DOCTYPE)
		self.assertFalse(records._field(question.meta.get_field("question"), question)["read_only"])


class TestUnreadableCountsAreNone(IntegrationTestCase):
	def test_without_job_offer_read_offered_is_none(self):
		with without(doctype=JOB_OFFER):
			self.assertIsNone(analytics._with_any(JOB_OFFER, ["x"], []))

	def test_with_read_and_no_applicants_it_is_empty(self):
		self.assertEqual(analytics._with_any(INTERVIEW, [], []), set())


class TestBulkScheduleRefusesThePast(IntegrationTestCase):
	def test_a_past_start_is_refused_before_anything_is_saved(self):
		with self.assertRaises(frappe.ValidationError):
			candidates.bulk_schedule(["x"], "HR Screening", add_days(today(), -1), "10:00", "11:00")


class TestPanelMemberScope(IntegrationTestCase):
	def interview(self, interviewers: list[str]):
		doc = frappe.new_doc(INTERVIEW)
		for user in interviewers:
			doc.append("interview_details", {"interviewer": user})
		doc.check_permission = lambda ptype="read": None
		return doc

	def test_hr_staff_sees_every_interview(self):
		with patch("next_hire.utils.is_hr_staff", return_value=True):
			self.assertEqual(interview_scope(), [])
			check_interview_change(self.interview(["someone@example.com"]))

	def test_a_panel_member_changes_only_their_interviews(self):
		with patch("next_hire.utils.is_hr_staff", return_value=False):
			self.assertEqual(len(interview_scope()), 1)
			check_interview_change(self.interview([frappe.session.user]))
			with self.assertRaises(frappe.PermissionError):
				check_interview_change(self.interview(["someone@example.com"]))


class TestRescoreToast(IntegrationTestCase):
	def save(self, **values) -> bool:
		settings = frappe.get_single(NEXT_HIRE_SETTINGS)
		settings.update(values)
		with (
			patch("next_hire.utils.rematch.enqueue_rematch_open_jobs"),
			patch("next_hire.utils.ai.resume_pause"),
		):
			settings.save(ignore_permissions=True)
		return bool(settings.flags.rescored)

	def test_only_a_scoring_change_rescores(self):
		settings = frappe.get_single(NEXT_HIRE_SETTINGS)
		if not settings.ai_match:
			self.save(ai_match=1, ai_model="nh-test-model", ai_api_key="nh-test-key")
			settings.reload()
		self.assertFalse(self.save(ai_daily_limit=(settings.ai_daily_limit or 0) + 1))
		self.assertTrue(self.save(ai_match_weight=(settings.ai_match_weight or 1) + 1))
