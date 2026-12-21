# Run on a test site:
#   bench --site <test-site> run-tests --module next_hire.tests.test_home_panel

from datetime import timedelta
from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase, set_user
from frappe.utils import getdate, today

from next_hire.api import home
from next_hire.tests.test_boot import make_user
from next_hire.utils import COUNT, is_hr_staff
from next_hire.utils.constants import INTERVIEW, JOB_APPLICANT


class TestHomeForPanelMembers(IntegrationTestCase):
	def test_hr_staff_is_a_role_check(self):
		staff = make_user("nh-home-hr@example.com", ["HR User"])
		panel = make_user("nh-home-panel@example.com", ["Interviewer"])
		self.assertTrue(is_hr_staff(staff))
		self.assertFalse(is_hr_staff(panel))

	def test_panel_member_gets_their_own_home(self):
		user = make_user("nh-home-panel@example.com", ["Interviewer"])
		with set_user(user):
			summary = home.get_summary()
			for key in ("open_jobs", "new_applicants", "applicants_since_yesterday", "offers_out", "hires"):
				self.assertIsNone(summary[key], key)
			# On no panel: nothing, whatever the role may read.
			self.assertEqual(summary["interviews_today"], 0)
			self.assertEqual(home.get_interviews("week")["rows"], [])
			self.assertEqual(home.get_evaluations()["rows"], [])
			feedback = home.get_pending_feedback()
			self.assertEqual(feedback["rows"], [])
			self.assertFalse(feedback["can_remind"])
			if frappe.has_permission(JOB_APPLICANT, "read"):
				self.assertEqual(home.get_applicants_to_review()["rows"], [])
			else:
				with self.assertRaises(frappe.PermissionError):
					home.get_applicants_to_review()

	def test_panel_member_cannot_remind(self):
		user = make_user("nh-home-panel@example.com", ["Interviewer"])
		interview = frappe.db.get_value(INTERVIEW, {"docstatus": 0}, "name")
		if not interview:
			self.skipTest("No Interview on this site")
		with set_user(user), self.assertRaises(frappe.PermissionError):
			home.remind_feedback(interview, "someone@example.com")


def _interview(name: str, days_ago: int) -> frappe._dict:
	return frappe._dict(
		name=name,
		job_applicant=f"JA-{name}",
		applicant_name=f"Candidate {name}",
		job_opening="JOB-TEST",
		job_title="Test Job",
		interview_type="Round",
		scheduled_on=getdate(today()) - timedelta(days=days_ago),
	)


class TestHomeViewAll(IntegrationTestCase):
	"""The pages behind View all on Pending feedback and Evaluations."""

	def _pending(self, **kwargs):
		# Two held interviews; the older one owes feedback from two panel members.
		interviews = [_interview("INT-OLD", 5), _interview("INT-NEW", 2)]
		panels = {"INT-OLD": ["a@example.com", "b@example.com"], "INT-NEW": ["c@example.com"]}
		with (
			patch("next_hire.api.home.check_read"),
			patch("next_hire.api.home.is_hr_staff", return_value=True),
			patch("next_hire.api.home._held_interviews", return_value=interviews),
			patch("next_hire.api.home.submitted_feedback", return_value=set()),
			patch("next_hire.api.home.interview_panels", return_value=panels),
			patch("next_hire.api.home.user_info", return_value={}),
			patch("next_hire.api.home._average_feedback_days", return_value=None),
		):
			return home.get_pending_feedback(**kwargs)

	def test_pending_feedback_pages_one_row_per_panel_member(self):
		first = self._pending(limit=2)
		rest = self._pending(limit=2, offset=2)
		self.assertEqual((first["total"], rest["total"]), (3, 3))
		rows = [(row["name"], row["interviewer"]["user"]) for row in first["rows"] + rest["rows"]]
		# Oldest first; the two rows of one interview are both kept, across pages too.
		self.assertEqual(
			rows,
			[("INT-OLD", "a@example.com"), ("INT-OLD", "b@example.com"), ("INT-NEW", "c@example.com")],
		)

	def test_pending_feedback_ignores_a_negative_offset(self):
		self.assertEqual(len(self._pending(limit=5, offset=-4)["rows"]), 3)

	def _evaluations(self, held: int, **kwargs):
		"""`get_evaluations` over `held` interviews, with the query patched; the counts asked."""
		rows = [_interview(f"INT-{index}", 1) for index in range(held)]
		counted = []

		def get_list(doctype, fields=None, limit_start=0, limit_page_length=None, **_kwargs):
			if fields == [COUNT]:
				counted.append(doctype)
				return [frappe._dict(count=held)]
			return rows[limit_start : limit_start + limit_page_length]

		with (
			patch("next_hire.api.home.check_read"),
			patch("next_hire.api.home.frappe.get_list", side_effect=get_list),
			patch("next_hire.api.home.submitted_feedback", return_value=set()),
			patch("next_hire.api.home.interview_panels", return_value={}),
		):
			return home.get_evaluations(**kwargs), counted

	def test_evaluations_count_all_on_the_first_page_only(self):
		first, counted = self._evaluations(12, limit=5)
		self.assertEqual((len(first["rows"]), first["has_more"], first["total"]), (5, True, 12))
		self.assertEqual(counted, [INTERVIEW])
		later, counted = self._evaluations(12, limit=5, offset=5)
		self.assertEqual((len(later["rows"]), later["has_more"], later["total"]), (5, True, None))
		self.assertEqual(counted, [])

	def test_evaluations_of_one_page_count_without_a_query(self):
		page, counted = self._evaluations(3, limit=5)
		self.assertEqual((page["total"], page["has_more"]), (3, False))
		self.assertEqual(counted, [])
