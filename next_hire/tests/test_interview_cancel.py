from datetime import timedelta
from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase
from frappe.utils import getdate

from next_hire.tests.test_feedback import make_interview
from next_hire.tests.utils import make_user
from next_hire.utils import interview_email, interviews
from next_hire.utils.constants import (
	INTERVIEW,
	INTERVIEW_CANCELLED,
	INTERVIEW_CLEARED,
	JOB_APPLICANT,
	JOB_APPLICANT_HOLD,
	JOB_APPLICANT_REJECTED,
)

ALICE = "nh-cancel-alice@example.com"


def applicant(status: str, before: str | None = None, reason: str | None = None):
	"""An applicant as the hook sees it on save; `before` is the status it was saved with."""
	doc = frappe.new_doc(JOB_APPLICANT)
	doc.update(
		{
			"name": f"nh-test-{frappe.generate_hash(length=8)}",
			"applicant_name": "Nh Test",
			"status": status,
			"custom_nh_rejection_reason": reason,
		}
	)
	if before:
		doc._doc_before_save = frappe._dict(doc.as_dict(), status=before)
	return doc


class TestCancelOnRejection(IntegrationTestCase):
	def setUp(self):
		make_user(ALICE)
		self.tomorrow = getdate() + timedelta(days=1)
		self.yesterday = getdate() - timedelta(days=1)

	def interview(self, doc, day, **values) -> str:
		return make_interview(day, "10:00:00", [ALICE], job_applicant=doc.name, **values)

	def run_hook(self, doc, can_email: bool = True, in_google: bool = False):
		with (
			patch("next_hire.utils.interviews._close", return_value=in_google) as close,
			patch("next_hire.utils.interviews._email_panel") as email,
			patch("next_hire.utils.interviews.can_send_email", return_value=can_email),
		):
			interviews.cancel_on_rejection(doc)
		return close, email

	def test_rejection_cancels_open_interviews(self):
		doc = applicant(JOB_APPLICANT_REJECTED, before="Open", reason="Not a fit")
		upcoming = self.interview(doc, self.tomorrow)
		past = self.interview(doc, self.yesterday, status="Under Review")
		undated = self.interview(doc, None)
		cleared = self.interview(doc, self.yesterday, status=INTERVIEW_CLEARED)
		close, email = self.run_hook(doc)
		self.assertEqual({call.args[0].name for call in close.call_args_list}, {upcoming, past, undated})
		self.assertEqual({call.args[1] for call in close.call_args_list}, {"Candidate rejected (Not a fit)"})
		for name in (upcoming, past, undated):
			self.assertEqual(frappe.db.get_value(INTERVIEW, name, "status"), INTERVIEW_CANCELLED)
		self.assertEqual(frappe.db.get_value(INTERVIEW, cleared, "status"), INTERVIEW_CLEARED)
		# Only the interview still to come tells its panel.
		self.assertEqual([call.args[0].name for call in email.call_args_list], [upcoming])

	def test_google_tells_the_panel_when_it_cancels_the_invite(self):
		doc = applicant(JOB_APPLICANT_REJECTED, before="Open")
		self.interview(doc, self.tomorrow)
		close, email = self.run_hook(doc, in_google=True)
		close.assert_called_once()
		email.assert_not_called()

	def test_no_email_without_an_outgoing_account(self):
		doc = applicant(JOB_APPLICANT_REJECTED, before="Open")
		self.interview(doc, self.tomorrow)
		close, email = self.run_hook(doc, can_email=False)
		close.assert_called_once()
		email.assert_not_called()

	def test_reason_without_a_rejection_reason(self):
		doc = applicant(JOB_APPLICANT_REJECTED, before="Open")
		self.interview(doc, self.tomorrow)
		close, _email = self.run_hook(doc)
		self.assertEqual(close.call_args.args[1], "Candidate rejected")

	def test_other_statuses_leave_interviews_open(self):
		for doc in (
			applicant(JOB_APPLICANT_HOLD, before="Open"),
			applicant(JOB_APPLICANT_REJECTED, before=JOB_APPLICANT_REJECTED),
		):
			self.interview(doc, self.tomorrow)
			close, email = self.run_hook(doc)
			close.assert_not_called()
			email.assert_not_called()

	def test_panel_email(self):
		doc = applicant(JOB_APPLICANT_REJECTED)
		interview = frappe.get_doc(INTERVIEW, self.interview(doc, self.tomorrow, interview_type="Tech <b>"))
		with patch("frappe.sendmail") as sendmail:
			interviews._email_panel(interview, "Cancelled: {0}", "{0} with {1} on {2}", "Nh Test")
		kwargs = sendmail.call_args.kwargs
		self.assertEqual(kwargs["recipients"], [ALICE])
		self.assertEqual(kwargs["subject"], "Cancelled: Tech <b>")
		self.assertIn("Nh Test", kwargs["message"])
		self.assertIn("Tech &lt;b&gt;", kwargs["message"])
		self.assertIn(
			interview_email.when_text(interview.scheduled_on, interview.from_time, interview.to_time),
			kwargs["message"],
		)
		self.assertIn('?tab=interview">Open in Next Hire</a>', kwargs["message"])
		self.assertEqual(kwargs["reference_name"], interview.name)

	def test_undo_email_says_the_interview_is_back_on(self):
		doc = applicant(JOB_APPLICANT_REJECTED)
		interview = frappe.get_doc(INTERVIEW, self.interview(doc, self.tomorrow))
		past = frappe.get_doc(INTERVIEW, self.interview(doc, self.yesterday))
		with (
			patch("next_hire.utils.interviews.can_send_email", return_value=True),
			patch("frappe.sendmail") as sendmail,
		):
			interviews.email_restored(interview)
			interviews.email_restored(past)
		sendmail.assert_called_once()
		self.assertIn("back on", sendmail.call_args.kwargs["message"])
