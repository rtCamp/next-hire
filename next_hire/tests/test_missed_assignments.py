# Run every test in this file (Reject is mocked; nothing is written):
#   bench --site <test-site> run-tests --module next_hire.tests.test_missed_assignments

from unittest.mock import MagicMock, patch

import frappe
from frappe.tests import IntegrationTestCase
from frappe.utils import add_days, now_datetime

from next_hire.tasks import assignments
from next_hire.utils import pipeline
from next_hire.utils.constants import JOB_APPLICANT

REASON = "Missed the deadline"


class TestMissedAssignments(IntegrationTestCase):
	def run_job(self, settings: dict, names: list[str], reason_exists=True, template="Rejection"):
		with (
			patch("next_hire.tasks.assignments.get_settings", return_value=frappe._dict(settings)),
			patch("next_hire.tasks.assignments.frappe.db.exists", return_value=reason_exists),
			patch("next_hire.tasks.assignments.frappe.get_all", return_value=names) as get_all,
			patch("next_hire.tasks.assignments.frappe.db.commit"),
			patch("next_hire.tasks.assignments._rejection_template", return_value=template),
			patch(
				"next_hire.tasks.assignments.reject", return_value={"failed": [], "changed": names}
			) as reject,
		):
			assignments.reject_missed_assignments()
		return get_all, reject

	def test_candidates_past_the_deadline_are_rejected_with_the_reason(self):
		get_all, reject = self.run_job(
			{"assignment_stage": "Assignment", "assignment_missed_reason": REASON}, ["JA-1", "JA-2"]
		)
		filters = get_all.call_args.kwargs["filters"]
		self.assertIn(["custom_nh_stage", "=", "Assignment"], filters)
		self.assertIn(["custom_nh_assignment_deadline", "is", "set"], filters)
		self.assertIn(["custom_nh_assignment_link", "is", "not set"], filters)
		self.assertIn("custom_nh_assignment_deadline", [row[0] for row in filters if row[1] == "<"])
		reject.assert_called_once_with(["JA-1", "JA-2"], REASON, send_email=True)

	def test_no_email_without_a_template(self):
		_, reject = self.run_job(
			{"assignment_stage": "Assignment", "assignment_missed_reason": REASON}, ["JA-1"], template=None
		)
		reject.assert_called_once_with(["JA-1"], REASON, send_email=False)

	def test_off_without_a_reason_or_a_stage(self):
		for settings in (
			{"assignment_stage": "Assignment", "assignment_missed_reason": None},
			{"assignment_stage": None, "assignment_missed_reason": REASON},
		):
			get_all, reject = self.run_job(settings, ["JA-1"])
			get_all.assert_not_called()
			reject.assert_not_called()
		get_all, reject = self.run_job(
			{"assignment_stage": "Assignment", "assignment_missed_reason": REASON},
			["JA-1"],
			reason_exists=False,
		)
		reject.assert_not_called()

	def test_the_default_reason_when_the_missed_deadline_reason_is_empty(self):
		_, reject = self.run_job(
			{
				"assignment_stage": "Assignment",
				"assignment_missed_reason": None,
				"default_rejection_reason": "Global",
			},
			["JA-1"],
		)
		reject.assert_called_once_with(["JA-1"], "Global", send_email=True)


class TestDefaultRejectionReason(IntegrationTestCase):
	def applicant(self, status="Rejected", changed=True, reason=None):
		doc = MagicMock(status=status)
		doc.has_value_changed.return_value = changed
		doc.get.return_value = reason
		doc.custom_nh_rejection_reason = reason
		return doc

	def set_default(self, doc, default="Global"):
		settings = frappe._dict(default_rejection_reason=default)
		with patch("next_hire.utils.pipeline.get_settings", return_value=settings):
			pipeline.set_default_rejection_reason(doc)
		return doc.custom_nh_rejection_reason

	def test_a_rejection_without_a_reason_gets_the_default(self):
		self.assertEqual(self.set_default(self.applicant()), "Global")

	def test_a_picked_reason_stays(self):
		self.assertEqual(self.set_default(self.applicant(reason="Over budget")), "Over budget")

	def test_only_on_the_change_to_rejected(self):
		self.assertIsNone(self.set_default(self.applicant(changed=False)))
		self.assertIsNone(self.set_default(self.applicant(status="Open")))


class TestMissedAssignmentQuery(IntegrationTestCase):
	"""The job's query on a real applicant of the site, changed in the database and rolled
	back with the test: who counts as late."""

	STAGE = "nh-test assignment stage"

	def setUp(self):
		self.applicant = frappe.db.get_value(JOB_APPLICANT, {"status": "Open"}, "name")
		if not self.applicant:
			self.skipTest("No open applicant on this site")

	def late(self, deadline, links=None) -> bool:
		frappe.db.set_value(
			JOB_APPLICANT,
			self.applicant,
			{
				"custom_nh_stage": self.STAGE,
				"custom_nh_assignment_deadline": deadline,
				"custom_nh_assignment_link": links,
			},
			update_modified=False,
		)
		settings = {"assignment_stage": self.STAGE, "assignment_missed_reason": REASON}
		with (
			patch("next_hire.tasks.assignments.get_settings", return_value=frappe._dict(settings)),
			patch("next_hire.tasks.assignments.frappe.db.exists", return_value=True),
			patch("next_hire.tasks.assignments.frappe.db.commit"),
			patch("next_hire.tasks.assignments._rejection_template", return_value=None),
			patch("next_hire.tasks.assignments.reject", return_value={"failed": []}) as reject,
		):
			assignments.reject_missed_assignments()
		return any(self.applicant in call.args[0] for call in reject.call_args_list)

	def test_past_the_deadline_without_links_is_late(self):
		self.assertTrue(self.late(add_days(now_datetime(), -1)))

	def test_no_deadline_is_never_late(self):
		self.assertFalse(self.late(None))

	def test_sent_links_are_never_late(self):
		self.assertFalse(self.late(add_days(now_datetime(), -1), "https://example.com/work"))

	def test_a_deadline_still_ahead_is_not_late(self):
		self.assertFalse(self.late(add_days(now_datetime(), 1)))
