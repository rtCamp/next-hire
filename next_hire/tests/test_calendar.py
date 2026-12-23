from datetime import date, timedelta

import frappe
from frappe.tests import IntegrationTestCase
from frappe.utils import now_datetime

from next_hire.api import calendar, candidates, people
from next_hire.tests.utils import make_applicant, make_interview, unique
from next_hire.utils import check_once_a_day
from next_hire.utils.constants import COMMUNICATION, EMAIL_TEMPLATE, EVENT, INTERVIEW


class TestCalendarScheduling(IntegrationTestCase):
	def test_busy_range_is_capped(self):
		start = date(2026, 10, 1)
		last = start + timedelta(days=calendar.MAX_BUSY_DAYS - 1)
		self.assertIn("busy", calendar.get_busy([], str(start), str(last)))
		with self.assertRaises(frappe.ValidationError):
			calendar.get_busy([], str(start), str(last + timedelta(days=1)))

	def test_schedule_is_checked_before_anything_changes(self):
		with self.assertRaises(frappe.ValidationError):
			calendar._checked_panel("2026-10-27", "11:00", "10:00", ["Administrator"])
		with self.assertRaises(frappe.ValidationError):
			calendar._checked_panel("2026-10-27", "10:00", "11:00", [])
		with self.assertRaises(frappe.ValidationError):
			calendar._checked_panel("2026-10-27", "10:00", "11:00", ["nh-no-such-user@example.com"])
		self.assertEqual(
			calendar._checked_panel("2026-10-27", "10:00", "11:00", ["Administrator", "Administrator"]),
			["Administrator"],
		)

	def test_reschedule_and_cancel_need_a_reason(self):
		with self.assertRaises(frappe.ValidationError):
			calendar.reschedule_interview("nh-any", "2026-10-27", "10:00", "11:00", ["Administrator"], " ")
		with self.assertRaises(frappe.ValidationError):
			calendar.cancel_interview("nh-any", "")

	def test_meeting_type_follows_the_location(self):
		self.assertEqual(calendar._meeting_type("https://meet.google.com/abc", None), "google_meet")
		self.assertEqual(calendar._meeting_type(None, "https://us02web.zoom.us/j/1"), "zoom")
		self.assertEqual(calendar._meeting_type(None, "https://teams.microsoft.com/l/x"), "link")
		self.assertEqual(calendar._meeting_type(None, "https://whereby.com/room"), "link")
		self.assertIsNone(calendar._meeting_type(None, "Pune office, room 2"))
		self.assertEqual(calendar._meeting_type(None, "https://meet.google.com/abc-defg-hij"), "google_meet")
		self.assertIsNone(calendar._meeting_type(None, None))

	def test_each_meeting_type_needs_its_place(self):
		for meeting_type in (None, ""):
			self.assertIsNone(calendar._checked_location(meeting_type, "anything"))
		for meeting_type in ("google_meet", "zoom", "link"):
			self.assertEqual(
				calendar._checked_location(meeting_type, " https://x.example/j/1 "), "https://x.example/j/1"
			)
			for bad in (None, "", "zoom.us/j/1", "Pune office"):
				with self.assertRaises(frappe.ValidationError):
					calendar._checked_location(meeting_type, bad)

	def test_meeting_type_reads_what_was_picked(self):
		def event(**values):
			# Only the row matters to the read-back; the interview does not exist.
			doc = frappe.get_doc(
				{
					"doctype": EVENT,
					"subject": "nh-test",
					"starts_on": "2026-10-27 10:00:00",
					"event_type": "Private",
					"reference_doctype": INTERVIEW,
					"reference_docname": f"nh-test-{len(values)}-{values.get('location')}",
					**values,
				}
			)
			doc.set_new_name()
			doc.creation = doc.modified = now_datetime()
			doc.db_insert()
			return doc.reference_docname

		# A Zoom link on a custom domain keeps its type.
		zoom = event(location="https://meet.rtcamp.com/j/1", custom_nh_meeting_type="zoom")
		# Google Meet waiting for its link from Google is still Google Meet.
		meet = event(add_video_conferencing=1, custom_nh_meeting_type=None, location=None)
		meetings = calendar._meetings([zoom, meet])
		self.assertEqual(meetings[zoom]["meeting_type"], "zoom")
		self.assertEqual(meetings[zoom]["meeting_link"], "https://meet.rtcamp.com/j/1")
		self.assertEqual(meetings[meet]["meeting_type"], "google_meet")

	def test_invite_says_how_to_join(self):
		self.assertEqual(
			calendar._meeting_note("zoom", "https://zoom.us/j/1"), "Join on Zoom: https://zoom.us/j/1"
		)
		self.assertEqual(
			calendar._meeting_note("link", "https://teams.microsoft.com/l/x"),
			"Join: https://teams.microsoft.com/l/x",
		)
		self.assertEqual(
			calendar._meeting_note("google_meet", "https://meet.google.com/abc"),
			"Join on Google Meet: https://meet.google.com/abc",
		)
		self.assertIsNone(calendar._meeting_note("google_meet", None))
		self.assertIsNone(calendar._meeting_note("zoom", None))

	def test_default_stage_is_theirs_or_the_next_interview(self):
		rows = [frappe._dict(stage=name) for name in ("Applied", "Screening", "Technical", "Offer")]
		with_interviews = ["Screening", "Technical"]
		self.assertEqual(calendar._default_stage("Technical", with_interviews, rows), "Technical")
		self.assertEqual(calendar._default_stage("Applied", with_interviews, rows), "Screening")
		self.assertEqual(calendar._default_stage("Offer", with_interviews, rows), "Screening")
		self.assertIsNone(calendar._default_stage("Applied", [], rows))

	def test_schedule_hours_follow_the_settings(self):
		settings = frappe.get_single("Next Hire Settings")
		before = (settings.interview_day_start, settings.interview_day_end, settings.slot_interval)
		try:
			settings.update(
				{"interview_day_start": "10:00:00", "interview_day_end": "17:30:00", "slot_interval": "15"}
			)
			settings.save()
			self.assertEqual(calendar.get_schedule_hours(), {"start": 600, "end": 1050, "step": 15})
			settings.interview_day_end = "10:10:00"
			with self.assertRaises(frappe.ValidationError):
				settings.save()
		finally:
			settings.reload()
			settings.update(
				dict(zip(("interview_day_start", "interview_day_end", "slot_interval"), before, strict=True))
			)
			settings.save()

	def test_restore_needs_an_undecided_status(self):
		with self.assertRaises(frappe.ValidationError):
			calendar.restore_interview("nh-any", "Cleared")

	def test_match_scores_take_a_bounded_list(self):
		self.assertEqual(calendar.get_match_scores("[]"), {})
		self.assertEqual(calendar.get_match_scores('["nh-no-such-applicant"]'), {})

	def test_only_the_same_reminder_counts_once_a_day(self):
		template = frappe.get_doc(
			{"doctype": EMAIL_TEMPLATE, "name": "nh-test-reminder", "subject": "Reminder", "response": "Hi"}
		).insert(ignore_permissions=True, ignore_if_duplicate=True)
		email = "nh-panel@example.com"

		def sent(email_template=None):
			# Only the row matters to the reminder check. The interview does not exist,
			# so the row is written without Communication's hooks, which load it.
			doc = frappe.get_doc(
				{
					"doctype": COMMUNICATION,
					"subject": "nh-test",
					"communication_medium": "Email",
					"sent_or_received": "Sent",
					"recipients": email,
					"reference_doctype": INTERVIEW,
					"reference_name": "nh-any",
					"email_template": email_template,
				}
			)
			doc.set_new_name()
			doc.creation = doc.modified = now_datetime()
			doc.db_insert()

		# A reschedule or stage email about the interview is not a reminder.
		sent()
		check_once_a_day(INTERVIEW, "nh-any", email, template.name)
		sent(template.name)
		with self.assertRaises(frappe.ValidationError):
			check_once_a_day(INTERVIEW, "nh-any", email, template.name)

	def test_person_lookup_is_exact(self):
		rows = people.search_users(user="Administrator")
		self.assertEqual([row["user"] for row in rows], ["Administrator"])
		self.assertEqual(people.search_users(user="Administrat"), [])

	def test_unscored_match_is_none(self):
		self.assertIsNone(calendar._scored(0.0, None))
		self.assertIsNone(calendar._scored(0.0, "[]"))
		self.assertEqual(calendar._scored(72.0, '[{"provider": "skill_match"}]'), 72.0)


class TestCandidateSearch(IntegrationTestCase):
	def test_finds_by_name_start_and_surname_and_skips_closed(self):
		row = make_applicant(applicant_name=unique("Nhsearch"))
		surname = row.applicant_name.split()[-1]
		self.assertIn(row.name, [r["name"] for r in candidates.search_candidates(row.applicant_name)])
		self.assertIn(row.name, [r["name"] for r in candidates.search_candidates(surname)])
		closed = [r["name"] for r in candidates.search_candidates("")]
		self.assertLessEqual(len(closed), candidates.SEARCH_LIMIT)
		statuses = frappe.get_all("Job Applicant", filters={"name": ["in", closed or [""]]}, pluck="status")
		self.assertFalse(set(statuses) & {"Accepted", "Rejected"})


class TestRescheduleOnStockHRMS(IntegrationTestCase):
	def test_an_interview_made_without_a_time_can_be_scheduled_and_moved(self):
		# HRMS sets an Interview's times once; Next Hire's property setters lift that.
		interview = frappe.get_doc(INTERVIEW, make_interview(scheduled_on=None, from_time=None, to_time=None))
		for day in (2, 3):
			interview.update(
				{
					"scheduled_on": date.today() + timedelta(days=day),
					"from_time": "10:00:00",
					"to_time": "11:00:00",
				}
			)
			interview.save()
		self.assertEqual(str(interview.scheduled_on), str(date.today() + timedelta(days=3)))
