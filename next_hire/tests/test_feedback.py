import json
from datetime import datetime, timedelta
from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase
from frappe.utils import now_datetime

from next_hire.api import candidate
from next_hire.tasks import reminders
from next_hire.tests import utils as test_utils
from next_hire.tests.utils import make_user
from next_hire.utils import feedback, feedback_reminders
from next_hire.utils.constants import (
	APP_ROUTE,
	COMMUNICATION,
	HR_SETTINGS,
	INTERVIEW,
	INTERVIEW_DETAIL,
	INTERVIEW_FEEDBACK,
	INTERVIEW_PENDING,
	JOB_APPLICANT,
	JOB_OPENING,
	JOB_OPENING_STAGE,
	USER,
)

TEMPLATE = "nh-test-feedback-reminder"
# A fixed "now", so an interview's end is always on the same day as the run.
NOW = datetime(2026, 11, 3, 15, 0)
OWNER = "nh-feedback-owner@example.com"
ALICE = "nh-feedback-alice@example.com"
BOB = "nh-feedback-bob@example.com"
CAROL = "nh-feedback-carol@example.com"


def stamp(doc, created: datetime | None = None):
	"""Write the row without its doc events: other apps' hooks need data these tests
	do not care about. The test transaction rolls the row back."""
	doc.creation = doc.modified = created or now_datetime()
	doc.owner = doc.modified_by = frappe.session.user
	doc.db_insert()
	return doc


def make_interview(day, to_time: str | None, panel: list[str], **values) -> str:
	doc = frappe.new_doc(INTERVIEW)
	doc.update(
		{
			"name": f"nh-test-{frappe.generate_hash(length=8)}",
			"scheduled_on": day,
			"from_time": "09:00:00",
			"to_time": to_time,
			"status": INTERVIEW_PENDING,
			**values,
		}
	)
	stamp(doc)
	for idx, interviewer in enumerate(panel, start=1):
		row = frappe.new_doc(INTERVIEW_DETAIL, parent_doc=doc, parentfield="interview_details")
		row.update({"name": frappe.generate_hash(length=10), "idx": idx, "interviewer": interviewer})
		stamp(row)
	return doc.name


def make_feedback(interview: str, interviewer: str, created: datetime, **values) -> str:
	doc = frappe.new_doc(INTERVIEW_FEEDBACK)
	doc.update(
		{
			"name": f"nh-test-{frappe.generate_hash(length=8)}",
			"interview": interview,
			"interviewer": interviewer,
			"result": "Cleared",
			"custom_nh_recommendation": "Yes",
			"docstatus": 1,
			**values,
		}
	)
	stamp(doc, created)
	return doc.name


def make_applicant(owner: str | None) -> str:
	doc = frappe.new_doc(JOB_APPLICANT)
	doc.update(
		{
			"name": f"nh-test-{frappe.generate_hash(length=8)}",
			"applicant_name": "Jake Ryan",
			"email_id": "nh-feedback-jake@example.com",
		}
	)
	stamp(doc)
	# `_assign` is a standard column, not a field of the doctype.
	frappe.db.set_value(JOB_APPLICANT, doc.name, "_assign", json.dumps([owner] if owner else []))
	return doc.name


def remind_log(interview: str, email: str, created: datetime | None = None) -> str:
	"""A reminder sent with the template (now, by default), as `send_template` logs it."""
	doc = frappe.new_doc(COMMUNICATION)
	doc.update(
		{
			"name": frappe.generate_hash(length=10),
			"subject": "Feedback reminder",
			"communication_medium": "Email",
			"communication_type": "Communication",
			"sent_or_received": "Sent",
			"recipients": email,
			"reference_doctype": INTERVIEW,
			"reference_name": interview,
			"email_template": TEMPLATE,
		}
	)
	stamp(doc, created)
	return doc.name


class TestFeedbackReminders(IntegrationTestCase):
	def setUp(self):
		for email in (ALICE, BOB):
			make_user(email)
		make_user(CAROL, enabled=0)
		frappe.db.set_single_value(HR_SETTINGS, "feedback_reminder_notification_template", TEMPLATE)

	def due(self) -> dict[str, list[str]]:
		return feedback.due_reminders(NOW)

	def test_reminds_the_panel_of_an_interview_that_ended_over_an_hour_ago(self):
		interview = make_interview(NOW.date(), "13:30:00", [ALICE, BOB])
		self.assertEqual(sorted(self.due()[interview]), [ALICE, BOB])

	def test_waits_an_hour_after_the_interview_ends(self):
		just_ended = make_interview(NOW.date(), "14:30:00", [ALICE])
		still_on = make_interview(NOW.date(), "16:00:00", [ALICE])
		no_end_time = make_interview(NOW.date(), None, [ALICE])
		due = self.due()
		self.assertNotIn(just_ended, due)
		self.assertNotIn(still_on, due)
		# Without an end time, the interview counts as ended once its day is over.
		self.assertNotIn(no_end_time, due)

	def test_an_interview_of_an_earlier_day_is_due(self):
		interview = make_interview(NOW.date() - timedelta(days=1), "18:00:00", [ALICE])
		self.assertEqual(self.due()[interview], [ALICE])

	def test_only_pending_draft_interviews_of_the_last_days(self):
		old = make_interview(NOW.date() - timedelta(days=feedback.REMIND_DAYS + 1), "10:00:00", [ALICE])
		reviewed = make_interview(NOW.date(), "10:00:00", [ALICE], status="Under Review")
		decided = make_interview(NOW.date(), "10:00:00", [ALICE], status="Cleared")
		submitted = make_interview(NOW.date(), "10:00:00", [ALICE], docstatus=1)
		due = self.due()
		for interview in (old, reviewed, decided, submitted):
			self.assertNotIn(interview, due)

	def test_leaves_out_who_submitted_is_disabled_or_was_reminded(self):
		interview = make_interview(NOW.date(), "10:00:00", [ALICE, BOB, CAROL])
		make_feedback(interview, ALICE, NOW)
		self.assertEqual(self.due()[interview], [BOB])
		remind_log(interview, BOB)
		self.assertNotIn(interview, self.due())

	def test_a_reminder_to_a_longer_address_does_not_count(self):
		interview = make_interview(NOW.date(), "10:00:00", [ALICE])
		remind_log(interview, f"x{ALICE}")
		self.assertEqual(self.due()[interview], [ALICE])

	def test_a_failed_send_leaves_no_record_and_does_not_stop_the_others(self):
		broken = make_interview(NOW.date(), "10:00:00", [ALICE])
		working = make_interview(NOW.date(), "10:00:00", [BOB])

		def send(template, emails, context, doctype, name, check_permission=True):
			# What send_template writes first, before the email is queued.
			remind_log(name, emails[0])
			if name == broken:
				raise frappe.OutgoingEmailError("SMTP is down")

		frappe.db.set_single_value(HR_SETTINGS, "feedback_reminder_notification_template", TEMPLATE)
		frappe.db.set_single_value(HR_SETTINGS, "send_interview_feedback_reminder", 1)
		with (
			patch("next_hire.tasks.reminders.now_datetime", return_value=NOW),
			patch("next_hire.tasks.reminders.send_template", side_effect=send),
			patch("next_hire.tasks.reminders.frappe.log_error"),
		):
			reminders.send_feedback_reminders()
		logged = lambda name: frappe.db.exists(  # noqa: E731
			COMMUNICATION, {"reference_name": name, "email_template": TEMPLATE}
		)
		# The failed one can be tried again on the next run; the other one was sent.
		self.assertFalse(logged(broken))
		self.assertTrue(logged(working))

	def test_follows_the_hr_settings_switch(self):
		interview = make_interview(NOW.date(), "10:00:00", [ALICE])
		frappe.db.set_single_value(HR_SETTINGS, "feedback_reminder_notification_template", TEMPLATE)
		with (
			patch("next_hire.tasks.reminders.now_datetime", return_value=NOW),
			patch("next_hire.tasks.reminders.send_template") as send,
		):
			frappe.db.set_single_value(HR_SETTINGS, "send_interview_feedback_reminder", 0)
			reminders.send_feedback_reminders()
			send.assert_not_called()

			frappe.db.set_single_value(HR_SETTINGS, "send_interview_feedback_reminder", 1)
			reminders.send_feedback_reminders()
		sent = {call.args[4]: call.args[1] for call in send.call_args_list}
		self.assertEqual(sent[interview], [ALICE])


class TestOverdueReminders(IntegrationTestCase):
	def overdue(self, job: str) -> str:
		applicant = test_utils.make_applicant(job).name
		frappe.db.set_value(
			JOB_APPLICANT,
			applicant,
			{"custom_nh_stage": test_utils.TEST_STAGES[0], "custom_nh_stage_since": NOW - timedelta(days=5)},
		)
		return applicant

	def test_a_failed_send_is_tried_again_and_a_sent_one_is_not(self):
		job = test_utils.make_job()
		frappe.db.set_value(JOB_OPENING, job, "custom_nh_reminder_email_template", TEMPLATE)
		frappe.db.set_value(
			JOB_OPENING_STAGE,
			{"parent": job, "stage": test_utils.TEST_STAGES[0]},
			{"time_limit": 2, "team": ALICE},
		)
		broken, working = self.overdue(job), self.overdue(job)

		def send(template, emails, context, doctype, name, check_permission=True):
			# What send_template writes first, before the email is queued.
			log = frappe.get_doc(COMMUNICATION, remind_log(name, emails[0]))
			log.db_set({"reference_doctype": JOB_APPLICANT, "email_template": template})
			if name == broken:
				raise frappe.OutgoingEmailError("SMTP is down")

		runs = []
		for _run in range(2):
			with (
				patch("next_hire.tasks.reminders.now_datetime", return_value=NOW),
				patch("next_hire.tasks.reminders.send_template", side_effect=send) as sent,
				patch("next_hire.tasks.reminders.frappe.log_error"),
			):
				reminders.send_overdue_reminders()
			# The site's own jobs can have overdue candidates too.
			runs.append(
				{
					call.args[4]: call.args[1]
					for call in sent.call_args_list
					if call.args[4] in (broken, working)
				}
			)
		self.assertEqual(runs[0], {broken: [ALICE], working: [ALICE]})
		# The second run tries only the one that failed.
		self.assertEqual(runs[1], {broken: [ALICE]})
		self.assertFalse(
			frappe.db.exists(COMMUNICATION, {"reference_name": broken, "email_template": TEMPLATE})
		)
		self.assertTrue(
			frappe.db.exists(COMMUNICATION, {"reference_name": working, "email_template": TEMPLATE})
		)


class TestFeedbackAlerts(IntegrationTestCase):
	def setUp(self):
		for email in (OWNER, ALICE, BOB):
			make_user(email)
		self.applicant = make_applicant(OWNER)
		self.interview = make_interview(
			NOW.date(), "10:00:00", [ALICE, BOB], job_applicant=self.applicant, interview_type=None
		)

	def alerts(self, feedback_name: str) -> list[dict]:
		with patch("next_hire.utils.feedback.frappe.sendmail") as sendmail:
			feedback.send_feedback_alerts(feedback_name)
		return [call.kwargs for call in sendmail.call_args_list]

	def test_nothing_until_the_whole_panel_is_in(self):
		first = make_feedback(self.interview, ALICE, NOW)
		self.assertEqual(self.alerts(first), [])

	def test_owner_gets_one_email_with_every_recommendation(self):
		make_feedback(self.interview, ALICE, NOW, custom_nh_recommendation="Yes")
		last = make_feedback(
			self.interview, BOB, NOW + timedelta(seconds=1), custom_nh_recommendation="Strong no"
		)
		(mail,) = self.alerts(last)
		self.assertEqual(mail["recipients"], [OWNER])
		self.assertIn("All feedback is in", mail["subject"])
		self.assertIn("nh-feedback-alice: Yes", mail["message"])
		self.assertIn("nh-feedback-bob: Strong no", mail["message"])

	def test_an_owner_who_submitted_last_still_gets_it(self):
		frappe.db.set_value(JOB_APPLICANT, self.applicant, "_assign", json.dumps([BOB]))
		make_feedback(self.interview, ALICE, NOW)
		last = make_feedback(self.interview, BOB, NOW + timedelta(seconds=1))
		(mail,) = self.alerts(last)
		self.assertEqual(mail["recipients"], [BOB])

	def test_all_feedback_is_in_goes_out_once(self):
		# The last two panelists submit at once: both jobs see the whole panel in.
		alice = make_feedback(self.interview, ALICE, NOW)
		bob = make_feedback(self.interview, BOB, NOW + timedelta(seconds=1))
		(mail,) = self.alerts(bob)
		self.assertIn("All feedback is in", mail["subject"])
		self.assertEqual(self.alerts(alice), [])
		note = frappe.db.get_value(
			"Comment", {"reference_doctype": INTERVIEW, "reference_name": self.interview}, "content"
		)
		self.assertEqual(note, f"{feedback.ALERT_NOTE} {OWNER}")

	def test_a_draft_submitted_last_still_sends_the_alert(self):
		# Alice drafted first and submitted after Bob: her job is the one that sees all in.
		alice = make_feedback(self.interview, ALICE, NOW - timedelta(hours=1))
		frappe.db.set_value(INTERVIEW_FEEDBACK, alice, "docstatus", 0)
		bob = make_feedback(self.interview, BOB, NOW)
		self.assertEqual(self.alerts(bob), [])
		frappe.db.set_value(INTERVIEW_FEEDBACK, alice, "docstatus", 1)
		(mail,) = self.alerts(alice)
		self.assertIn("All feedback is in", mail["subject"])

	def test_a_decided_interview_sends_nothing(self):
		frappe.db.set_value(INTERVIEW, self.interview, "status", "Cleared")
		first = make_feedback(self.interview, ALICE, NOW)
		self.assertEqual(self.alerts(first), [])

	def test_an_edited_feedback_is_not_queued(self):
		doc = frappe._dict(amended_from="nh-earlier", name="nh-edit")
		with patch("next_hire.utils.feedback.frappe.enqueue") as enqueue:
			feedback.on_feedback_submit(doc)
		enqueue.assert_not_called()


class TestReminderHistory(IntegrationTestCase):
	def setUp(self):
		for email in (OWNER, ALICE, BOB):
			make_user(email)
		frappe.db.set_single_value(HR_SETTINGS, "feedback_reminder_notification_template", TEMPLATE)
		self.applicant = make_applicant(OWNER)
		self.interview = make_interview(
			NOW.date(), "10:00:00", [ALICE, BOB], job_applicant=self.applicant, interview_type=None
		)

	def test_the_template_gets_the_candidate_and_links(self):
		context = feedback.reminder_context(frappe.get_doc(INTERVIEW, self.interview))
		self.assertEqual(context["applicant_name"], "Jake Ryan")
		self.assertEqual(context["name"], self.interview)
		self.assertIn(f"{APP_ROUTE}/candidates/{self.applicant}", context["candidate_url"])
		self.assertTrue(
			context["feedback_url"].endswith(
				f"/candidates/{self.applicant}?tab=evaluation&evaluate={self.interview}"
			)
		)

	def test_counts_each_panel_members_reminders(self):
		day = now_datetime() - timedelta(days=3)
		remind_log(self.interview, ALICE, day)
		last = remind_log(self.interview, f"{BOB}, {ALICE}")
		sent = feedback_reminders([self.interview])
		self.assertEqual(sent[(self.interview, ALICE)]["count"], 2)
		self.assertEqual(sent[(self.interview, ALICE)]["email"], last)
		self.assertTrue(sent[(self.interview, ALICE)]["recent"])
		self.assertEqual(sent[(self.interview, BOB)]["count"], 1)

	def test_an_old_reminder_does_not_hold_back_the_next(self):
		remind_log(self.interview, ALICE, now_datetime() - timedelta(days=2))
		sent = feedback_reminders([self.interview])
		self.assertFalse(sent[(self.interview, ALICE)]["recent"])

	def test_the_activity_lists_reminders_and_opens_them(self):
		sent = remind_log(self.interview, ALICE)
		emails = [item for item in candidate._emails(self.applicant, 50) if item["name"] == sent]
		self.assertEqual(len(emails), 1)
		self.assertEqual(emails[0]["reminder"], "feedback")
		self.assertEqual(candidate.get_email(self.applicant, sent)["recipients"], ALICE)

	def test_an_email_of_another_candidate_does_not_open(self):
		other = make_interview(NOW.date(), "10:00:00", [ALICE], job_applicant=make_applicant(None))
		sent = remind_log(other, ALICE)
		with self.assertRaises(frappe.DoesNotExistError):
			candidate.get_email(self.applicant, sent)
