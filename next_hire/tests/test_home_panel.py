from datetime import timedelta
from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase, set_user
from frappe.utils import getdate, today

from next_hire.api import home
from next_hire.tests.utils import make_interview, make_offer, make_user
from next_hire.utils import COUNT, is_hr_staff
from next_hire.utils.constants import INTERVIEW, JOB_APPLICANT, JOB_OFFER, JOB_OFFER_AWAITING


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
		interview = make_interview()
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

		def get_list(doctype, fields=None, offset=0, limit=None, **_kwargs):
			if fields == [COUNT]:
				counted.append(doctype)
				return [frappe._dict(count=held)]
			return rows[offset : offset + limit]

		with (
			patch("next_hire.api.home.check_read"),
			patch("next_hire.api.home.frappe.get_list", side_effect=get_list),
			patch("next_hire.api.home.submitted_feedback", return_value=set()),
			patch("next_hire.api.home.interview_panels", return_value={}),
			patch("next_hire.api.home.set_job_titles", side_effect=lambda rows: rows),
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


class TestHomeCalendarAndOffers(IntegrationTestCase):
	def setUp(self):
		super().setUp()
		self.hr = make_user("nh-home-hr@example.com", ["HR User"])
		self.panel = make_user("nh-home-panel@example.com", ["Interviewer"])

	def tearDown(self):
		frappe.set_user("Administrator")
		super().tearDown()

	def test_interview_days_count_the_panel_member_s_own_only(self):
		day = "2031-03-03"
		before = {}
		for user in (self.panel, self.hr):
			with set_user(user):
				before[user] = home.get_interview_days(day, day)["days"].get(day, 0)
		for panel in ([self.panel], ["Administrator"]):
			# An installed app may clear the date on insert.
			frappe.db.set_value(INTERVIEW, make_interview(panel=panel), "scheduled_on", day)
		with set_user(self.panel):
			self.assertEqual(home.get_interview_days(day, day)["days"][day], before[self.panel] + 1)
		with set_user(self.hr):
			self.assertEqual(home.get_interview_days(day, day)["days"][day], before[self.hr] + 2)

	def test_time_off_is_empty_for_a_user_who_is_not_an_employee(self):
		with set_user(self.hr):
			self.assertEqual(home.get_time_off(), {"employee": None, "rows": []})

	def nudge(self, offer: str, template: str | None = "nh-test-template"):
		with (
			patch.object(home, "get_settings", return_value=frappe._dict(offer_reminder_template=template)),
			patch.object(home, "send_template") as send,
		):
			home.nudge_offer(offer)
		return send

	def test_hr_nudges_a_candidate_about_a_submitted_offer(self):
		offer = frappe.get_doc(JOB_OFFER, make_offer())
		offer.submit()
		# An installed app may give a submitted offer a status of its own.
		frappe.db.set_value(JOB_OFFER, offer.name, "status", JOB_OFFER_AWAITING)
		with set_user(self.hr):
			send = self.nudge(offer.name)
		self.assertEqual(send.call_args.args[:2], ("nh-test-template", [offer.applicant_email]))

	def test_a_draft_offer_is_not_nudged(self):
		with set_user(self.hr), self.assertRaisesRegex(frappe.ValidationError, "waiting for a reply"):
			self.nudge(make_offer())

	def test_a_nudge_needs_the_reminder_template(self):
		with set_user(self.hr), self.assertRaisesRegex(frappe.ValidationError, "Reminder Template"):
			self.nudge(make_offer(), template=None)

	def test_a_panel_member_cannot_nudge(self):
		offer = make_offer()
		with set_user(self.panel), self.assertRaises(frappe.PermissionError):
			self.nudge(offer)
