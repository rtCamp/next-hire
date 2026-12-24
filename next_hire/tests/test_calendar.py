import importlib
import sys
from contextlib import ExitStack, contextmanager
from datetime import date, datetime, timedelta
from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase, set_user
from frappe.utils import add_days, get_time, now_datetime, today

from next_hire.api import calendar, candidates, people
from next_hire.tests.utils import TEST_STAGES, make_applicant, make_interview, make_job, make_user, unique
from next_hire.utils import Period, check_once_a_day, feedback_reminders, interviews
from next_hire.utils.constants import (
	COMMUNICATION,
	EMAIL_TEMPLATE,
	EVENT,
	EVENT_ATTENDING,
	EVENT_PARTICIPANTS,
	HR_SETTINGS,
	INTERVIEW,
	INTERVIEWER,
	JOB_APPLICANT,
	JOB_OPENING,
)
from next_hire.utils.integrations import calendar_push


# Load every Event and Interview hook first, so each copy of Frappe's Google client can be patched.
def _google_clients():
	for doctype in (EVENT, INTERVIEW):
		paths = list(frappe.get_hooks("override_doctype_class").get(doctype) or [])
		for handlers in (frappe.get_hooks("doc_events").get(doctype) or {}).values():
			paths += handlers if isinstance(handlers, list) else [handlers]
		for path in paths:
			importlib.import_module(path.rsplit(".", 1)[0])
	return [
		module
		for module in list(sys.modules.values())
		if callable(getattr(module, "get_google_calendar_object", None))
	]


@contextmanager
def no_google():
	"""Fail any call to Google instead of making it."""
	with ExitStack() as stack:
		for module in _google_clients():
			stack.enter_context(
				patch.object(module, "get_google_calendar_object", side_effect=AssertionError("Google"))
			)
		yield


def busy_event(owner: str, starts_on: str, ends_on: str | None, **values) -> str:
	"""An Event written straight to the database: only its row matters to busy times."""
	doc = frappe.get_doc(
		{
			"doctype": EVENT,
			"subject": "nh-test",
			"starts_on": starts_on,
			"ends_on": ends_on,
			"event_type": "Private",
			"status": "Open",
			**values,
		}
	)
	doc.set_new_name()
	doc.owner = owner
	doc.creation = doc.modified = now_datetime()
	doc.db_insert()
	return doc.name


class TestCalendarScheduling(IntegrationTestCase):
	def test_busy_range_is_capped(self):
		start = date(2026, 10, 1)
		last = start + timedelta(days=calendar.MAX_BUSY_DAYS - 1)
		self.assertIn("busy", calendar.get_busy([], str(start), str(last)))
		with self.assertRaises(frappe.ValidationError):
			calendar.get_busy([], str(start), str(last + timedelta(days=1)))

	def test_schedule_is_checked_before_anything_changes(self):
		day = add_days(today(), 7)
		with self.assertRaises(frappe.ValidationError):
			calendar._checked_panel(day, "11:00", "10:00", ["Administrator"])
		with self.assertRaises(frappe.ValidationError):
			calendar._checked_panel(day, "10:00", "11:00", [])
		with self.assertRaises(frappe.ValidationError):
			calendar._checked_panel(day, "10:00", "11:00", ["nh-no-such-user@example.com"])
		yesterday = add_days(today(), -1)
		with self.assertRaises(frappe.ValidationError):
			calendar._checked_panel(yesterday, "10:00", "11:00", ["Administrator"])
		# The interview's own start may have passed: only a new start is checked.
		own = datetime.combine(date.fromisoformat(yesterday), datetime.min.time().replace(hour=10))
		self.assertEqual(
			calendar._checked_panel(yesterday, "10:00", "11:00", ["Administrator"], own), ["Administrator"]
		)
		self.assertEqual(
			calendar._checked_panel(day, "10:00", "11:00", ["Administrator", "Administrator"]),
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
		zoom = event(location="https://zoom.example.com/j/1", custom_nh_meeting_type="zoom")
		# Google Meet waiting for its link from Google is still Google Meet.
		meet = event(add_video_conferencing=1, custom_nh_meeting_type=None, location=None)
		meetings = calendar._meetings([zoom, meet])
		self.assertEqual(meetings[zoom]["meeting_type"], "zoom")
		self.assertEqual(meetings[zoom]["meeting_link"], "https://zoom.example.com/j/1")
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


class TestBusyTimes(IntegrationTestCase):
	PERIOD = Period(date(2031, 3, 3), date(2031, 3, 16))

	def blocks(self, user: str) -> list[dict]:
		return [block for _user, block in calendar._event_blocks([user], self.PERIOD, None)]

	def test_a_weekly_meeting_is_busy_every_week(self):
		user = unique("nh-busy") + "@example.com"
		busy_event(
			user,
			"2031-01-06 10:00:00",
			"2031-01-06 10:30:00",
			repeat_this_event=1,
			repeat_on="Weekly",
			monday=1,
		)
		self.assertEqual(
			self.blocks(user),
			[
				{"date": "2031-03-03", "from": "10:00", "to": "10:30"},
				{"date": "2031-03-10", "from": "10:00", "to": "10:30"},
			],
		)

	def test_a_repeat_stops_at_its_end(self):
		row = frappe._dict(
			starts_on="2031-01-01 09:00:00",
			ends_on=None,
			all_day=0,
			repeat_this_event=1,
			repeat_on="Daily",
			repeat_till="2031-03-04",
		)
		days = [str(start.date()) for start, _end in calendar._spans(row, self.PERIOD)]
		self.assertEqual(days, ["2031-03-03", "2031-03-04"])

	def test_an_all_day_event_ends_on_its_last_day(self):
		user = unique("nh-busy") + "@example.com"
		# Google's all-day end is the next day at midnight.
		busy_event(user, "2031-03-05 00:00:00", "2031-03-06 00:00:00", all_day=1)
		self.assertEqual([block["date"] for block in self.blocks(user)], ["2031-03-05"])

	def test_closed_events_are_not_busy(self):
		user = unique("nh-busy") + "@example.com"
		busy_event(user, "2031-03-05 10:00:00", "2031-03-05 11:00:00", status="Closed")
		self.assertEqual(self.blocks(user), [])


class TestInterviewEvents(IntegrationTestCase):
	def interview(self):
		doc = frappe.get_doc(INTERVIEW, make_interview())
		# Set here: the site's apps may clear the time a new Interview is made with.
		doc.scheduled_on = add_days(today(), 1)
		return doc

	def test_a_new_time_needs_new_replies(self):
		doc = self.interview()
		with no_google():
			event = calendar._sync_event(doc, None, None, invite=False)
			frappe.db.set_value(EVENT_PARTICIPANTS, {"parent": event.name}, "attending", EVENT_ATTENDING)
			calendar._sync_event(doc, None, None, invite=False)
			self.assertEqual(
				frappe.get_all(EVENT_PARTICIPANTS, filters={"parent": event.name}, pluck="attending"),
				[EVENT_ATTENDING],
			)
			doc.to_time = "11:30:00"
			calendar._sync_event(doc, None, None, invite=False)
		# An empty Select is stored as "".
		replies = frappe.get_all(EVENT_PARTICIPANTS, filters={"parent": event.name}, pluck="attending")
		self.assertEqual(len(replies), 1)
		self.assertFalse(replies[0])

	def test_unconfirmed_shows_only_the_users_interviews(self):
		with (
			patch.object(calendar, "interview_scope", return_value=[["name", "=", "nh-mine"]]),
			patch.object(calendar.frappe, "get_list", return_value=[]) as get_list,
		):
			calendar._unconfirmed()
		self.assertIn(["name", "=", "nh-mine"], get_list.call_args.kwargs["filters"])

	def test_a_revoked_google_sign_in_does_not_block_a_delete(self):
		name = busy_event(
			"Administrator",
			"2031-03-05 10:00:00",
			"2031-03-05 11:00:00",
			google_calendar="nh-revoked",
			sync_with_google_calendar=1,
		)
		with (
			no_google(),
			patch.object(calendar_push, "pushing", return_value=True),
			patch.object(calendar_push, "signed_in", return_value=False),
			patch.object(calendar_push.frappe, "log_error"),
		):
			calendar_push.delete_event(name)
		self.assertFalse(frappe.db.exists(EVENT, name))

	def test_a_revoked_google_sign_in_saves_without_google(self):
		event = frappe._dict(name="nh-any", sync_with_google_calendar=1, google_calendar="nh-revoked")
		with (
			patch.object(calendar_push, "pushing", return_value=True),
			patch.object(calendar_push, "signed_in", return_value=False),
			patch.object(calendar_push.frappe, "log_error"),
		):
			self.assertTrue(calendar_push.drop_dead_sync(event))
		self.assertEqual(event.sync_with_google_calendar, 0)
		with patch.object(calendar_push, "signed_in", side_effect=AssertionError("Google")):
			# Not synced: Google is not asked.
			self.assertFalse(calendar_push.drop_dead_sync(frappe._dict(sync_with_google_calendar=0)))

	def test_cancel_tells_the_panel(self):
		doc = self.interview()
		with (
			no_google(),
			patch.object(interviews, "can_send_email", return_value=True),
			patch.object(interviews, "_email_panel") as email_panel,
		):
			interviews.cancel(doc, "nh-test")
		self.assertEqual(email_panel.call_args.args[0], doc)

	def test_undo_of_a_cancel_tells_the_panel(self):
		doc = self.interview()
		doc.save()
		for in_google, emails in ((False, 1), (True, 0)):
			with (
				no_google(),
				patch.object(interviews, "can_send_email", return_value=True),
				patch.object(interviews, "_email_panel") as email_panel,
				patch.object(calendar, "_in_google", return_value=in_google),
			):
				interviews.cancel(doc, "nh-test")
				calendar.restore_interview(doc.name, "Pending")
				doc.reload()
			self.assertEqual(doc.status, "Pending")
			# The cancel, then the undo unless Google sends the panel a new invite.
			self.assertEqual(email_panel.call_count, 1 + emails)
			if emails:
				self.assertIn("back on", email_panel.call_args.args[2])

	def test_an_interview_under_way_can_get_a_later_end(self):
		started = now_datetime() - timedelta(minutes=10)
		ends = started + timedelta(hours=1)
		if ends.date() != started.date():
			self.skipTest("The interview would run past midnight")
		doc = frappe.get_doc(INTERVIEW, make_interview())
		doc.update(
			{
				"scheduled_on": started.date(),
				"from_time": started.strftime("%H:%M:00"),
				"to_time": ends.strftime("%H:%M:00"),
			}
		)
		doc.save()
		later = (ends + timedelta(minutes=30)).strftime("%H:%M:00") if ends.hour < 23 else "23:59:00"
		with no_google():
			calendar.reschedule_interview(
				doc.name,
				str(started.date()),
				doc.from_time,
				later,
				["Administrator"],
				"nh-test",
				notify=False,
			)
			self.assertEqual(get_time(frappe.db.get_value(INTERVIEW, doc.name, "to_time")), get_time(later))
			# A new start that has passed is still refused.
			earlier = (started - timedelta(minutes=5)).strftime("%H:%M:00")
			with self.assertRaises(frappe.ValidationError):
				calendar.reschedule_interview(
					doc.name, str(started.date()), earlier, later, ["Administrator"], "nh-test", notify=False
				)

	def test_calendar_reads_only_the_last_days_reminders(self):
		template = frappe.get_doc(
			{"doctype": EMAIL_TEMPLATE, "name": "nh-test-reminder", "subject": "Reminder", "response": "Hi"}
		).insert(ignore_permissions=True, ignore_if_duplicate=True)
		frappe.db.set_single_value(HR_SETTINGS, "feedback_reminder_notification_template", template.name)
		email = frappe.db.get_value("User", "Administrator", "email")
		for days in (3, 0):
			doc = frappe.get_doc(
				{
					"doctype": COMMUNICATION,
					"subject": "nh-test",
					"communication_medium": "Email",
					"sent_or_received": "Sent",
					"recipients": email,
					"reference_doctype": INTERVIEW,
					"reference_name": "nh-any",
					"email_template": template.name,
				}
			)
			doc.set_new_name()
			doc.creation = doc.modified = now_datetime() - timedelta(days=days)
			doc.db_insert()
		key = ("nh-any", "Administrator")
		self.assertEqual(feedback_reminders(["nh-any"])[key]["count"], 2)
		recent = feedback_reminders(["nh-any"], sent_after=now_datetime() - timedelta(days=1))
		self.assertEqual(recent[key]["count"], 1)
		with patch.object(calendar, "feedback_reminders", return_value={}) as reminders:
			calendar.get_events(today(), today())
		self.assertIsNotNone(reminders.call_args.kwargs.get("sent_after"))

	def test_unchanged_push_is_held_only_for_an_event_in_google(self):
		event = frappe.get_doc(
			{
				"doctype": EVENT,
				"subject": "nh-test",
				"starts_on": datetime(2031, 3, 5, 10),
				"reference_doctype": INTERVIEW,
				"sync_with_google_calendar": 1,
				"google_calendar_event_id": None,
			}
		)
		event.name = "nh-any"
		with patch.object(event, "get_doc_before_save", return_value=event):
			event.flags.pop(calendar_push.HELD_FLAG, None)
			with patch.object(event, "is_new", return_value=False):
				calendar_push.hold_unchanged_push(event)
				self.assertEqual(event.sync_with_google_calendar, 1)
				event.google_calendar_event_id = "nh-google-id"
				calendar_push.hold_unchanged_push(event)
		self.assertEqual(event.sync_with_google_calendar, 0)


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


class TestScheduleEndpoints(IntegrationTestCase):
	def setUp(self):
		self.hr = make_user("nh-calendar-hr@example.com", ["HR Manager"])
		self.panel = make_user("nh-calendar-panel@example.com", ["Interviewer"])
		self.applicant = make_applicant().name
		self.day = add_days(today(), 7)
		frappe.set_user(self.hr)

	def tearDown(self):
		frappe.set_user("Administrator")
		super().tearDown()

	def schedule(self) -> dict:
		with no_google(), patch("frappe.sendmail"):
			return calendar.schedule_interview(
				self.applicant,
				TEST_STAGES[1],
				self.day,
				"10:00",
				"11:00",
				[self.panel],
				send_emails=False,
				email_candidate=False,
			)

	def test_schedule_options_offer_the_interview_stage(self):
		options = calendar.get_schedule_options(self.applicant)
		self.assertEqual([row["stage"] for row in options["stages"]], [TEST_STAGES[1]])
		self.assertEqual(options["default_stage"], TEST_STAGES[1])

	def test_schedule_options_need_write_on_the_candidate(self):
		has_permission = frappe.has_permission

		# A site may give Interviewer write on Job Applicant, so take it away here.
		def no_applicant_write(doctype, ptype="read", *args, **kwargs):
			if doctype == JOB_APPLICANT and ptype == "write":
				if kwargs.get("throw"):
					raise frappe.PermissionError
				return False
			return has_permission(doctype, ptype, *args, **kwargs)

		with (
			set_user(self.panel),
			patch("frappe.has_permission", no_applicant_write),
			self.assertRaises(frappe.PermissionError),
		):
			calendar.get_schedule_options(self.applicant)

	def test_schedule_moves_the_candidate_and_sets_the_time_and_panel(self):
		interview = self.schedule()["interview"]
		self.assertEqual(
			frappe.db.get_value(JOB_APPLICANT, self.applicant, "custom_nh_stage"), TEST_STAGES[1]
		)
		doc = frappe.get_doc(INTERVIEW, interview)
		self.assertEqual(str(doc.scheduled_on), str(self.day))
		self.assertEqual([row.interviewer for row in doc.interview_details], [self.panel])

	def test_the_tracker_shows_the_interview_to_hr_and_its_panel_only(self):
		interview = self.schedule()["interview"]
		self.assertIn(interview, [row["name"] for row in calendar.get_tracker()["rows"]])
		with set_user(make_user("nh-calendar-other@example.com", ["Interviewer"])):
			self.assertNotIn(interview, [row["name"] for row in calendar.get_tracker()["rows"]])

	def test_refresh_replies_reads_google_for_a_readable_interview(self):
		interview = self.schedule()["interview"]
		with patch.object(calendar.invite_replies, "sync_interview", return_value=True) as sync:
			self.assertEqual(calendar.refresh_replies(interview), {"changed": True})
		sync.assert_called_once_with(interview)


class TestTrackerWithoutJobRead(IntegrationTestCase):
	"""Many sites give Guest, so every user, read on Job Opening. Without it the tracker still names the job."""

	def setUp(self):
		frappe.db.savepoint("nh_tracker_no_job_read")
		self.panel = make_user("nh-calendar-tracker@example.com", [INTERVIEWER])
		self.job = make_job()
		make_interview(make_applicant(self.job).name, panel=[self.panel])
		frappe.db.delete(
			"Custom DocPerm", {"parent": JOB_OPENING, "role": ["in", ["Guest", "All", INTERVIEWER]]}
		)
		frappe.clear_cache()
		self.addCleanup(self.restore_rules)

	def restore_rules(self):
		frappe.db.rollback(save_point="nh_tracker_no_job_read")
		frappe.clear_cache()

	def test_interview_rows_name_the_job(self):
		title = frappe.db.get_value(JOB_OPENING, self.job, "job_title")
		with set_user(self.panel):
			[row] = calendar.get_tracker()["rows"]
		self.assertEqual(row["job_title"], title)
