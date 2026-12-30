from datetime import datetime
from unittest.mock import patch

import frappe
from frappe.desk.form.utils import add_comment
from frappe.permissions import add_user_permission, remove_user_permission
from frappe.tests import IntegrationTestCase, freeze_time, set_user
from frappe.utils import add_days, add_to_date, now_datetime, today

from next_hire.api.filters import get_filter_meta
from next_hire.api.interview_notes import (
	delete_note,
	fetch_interview_notes,
	get_feedback_draft,
	get_interview_notes,
	get_notes_count,
	get_notes_list,
	save_meeting_notes,
	update_note,
)
from next_hire.tasks import interview_notes as task
from next_hire.tests.utils import make_applicant, make_interview, make_job, make_user
from next_hire.utils import interview_notes
from next_hire.utils.ai import calls_today
from next_hire.utils.constants import (
	HIRING_MANAGERS_FIELD,
	HR_USER,
	INTERVIEW,
	INTERVIEW_NOTES,
	JOB_APPLICANT,
	JOB_APPLICANT_REJECTED,
	JOB_OPENING,
	STATUS_LOG,
)
from next_hire.utils.integrations import google_meet

INTERVIEWER = "Interviewer"
HR = "nh-notes-hr@example.com"
PANELIST = "nh-notes-panel@example.com"
MANAGER = "nh-notes-manager@example.com"
OUTSIDER = "nh-notes-outsider@example.com"
NO_ROLE = "nh-notes-no-role@example.com"
LINK = "https://meet.google.com/abc-defg-hij"
NOTES_DOC = "https://docs.google.com/document/d/doc1/edit"
MEETING = {
	"transcript": [{"speaker": "Asha", "at": 5, "text": "Tell me about your last project."}],
	"recording_link": "https://drive.google.com/file/d/rec/view",
	"started_on": datetime(2026, 12, 27, 10, 0),
	"ended_on": datetime(2026, 12, 27, 10, 40),
}
EMPTY_MEETING = {
	"transcript": [],
	"participants": [],
	"recording_link": None,
	"meeting_notes_link": None,
}
KEEP = 90


class TestInterviewNotes(IntegrationTestCase):
	def setUp(self):
		super().setUp()
		make_user(HR, [HR_USER])
		for user in (PANELIST, MANAGER, OUTSIDER):
			make_user(user, [INTERVIEWER])
		make_user(NO_ROLE)
		self.job = make_job(**{HIRING_MANAGERS_FIELD: [{"user": MANAGER}]})
		self.applicant = make_applicant(self.job).name
		self.interview = make_interview(self.applicant, panel=[PANELIST], job_opening=self.job)
		# Ended yesterday, so the job takes it. Set after the insert: an app may set the date on save.
		frappe.db.set_value(INTERVIEW, self.interview, "scheduled_on", add_days(today(), -1))
		self.event = frappe._dict(
			reference_docname=self.interview,
			google_meet_link=LINK,
			google_calendar="nh-test-calendar",
			starts_on=now_datetime(),
			ends_on=now_datetime(),
		)
		frappe.cache.delete(task._tries_key(self.interview))
		# Take Interview Notes on, whatever the site has.
		enabled = patch.object(interview_notes, "notes_enabled", return_value=True)
		enabled.start()
		self.addCleanup(enabled.stop)

	def tearDown(self):
		frappe.cache.delete(task._tries_key(self.interview))
		super().tearDown()

	def make_notes(self, **values) -> str:
		doc = frappe.get_doc(
			{
				"doctype": INTERVIEW_NOTES,
				"interview": self.interview,
				"job_applicant": self.applicant,
				"job_opening": self.job,
				**values,
			}
		).insert(ignore_permissions=True)
		return doc.name

	def run_job(self, answer):
		with (
			# The job commits after each interview; that would keep the test records.
			patch.object(frappe.db, "commit"),
			patch.object(task, "notes_enabled", return_value=True),
			# Only the test interview: try counts live in Redis, which no rollback undoes.
			patch.object(
				task,
				"meet_events",
				side_effect=lambda names: {self.interview: self.event} if self.interview in names else {},
			),
			patch.object(interview_notes, "fetch_meeting", return_value=answer) as fetch,
		):
			task.fetch_transcripts()
		return fetch

	def test_hr_panel_and_hiring_managers_see_the_notes(self):
		name = self.make_notes()
		for user in (HR, PANELIST, MANAGER):
			with set_user(user):
				self.assertTrue(frappe.has_permission(INTERVIEW_NOTES, "read", doc=name), user)
				self.assertIn(name, frappe.get_list(INTERVIEW_NOTES, pluck="name"), user)

	def test_another_interviewer_does_not(self):
		name = self.make_notes()
		with set_user(OUTSIDER):
			self.assertFalse(frappe.has_permission(INTERVIEW_NOTES, "read", doc=name))
			self.assertNotIn(name, frappe.get_list(INTERVIEW_NOTES, pluck="name"))

	def test_owner_without_a_role_is_refused(self):
		name = self.make_notes(meeting_notes_link=NOTES_DOC)
		frappe.db.set_value(INTERVIEW_NOTES, name, "owner", NO_ROLE)
		with patch("next_hire.api.interview_notes.meet_event", return_value=self.event), set_user(NO_ROLE):
			self.assertRaises(frappe.PermissionError, get_interview_notes, self.interview)
			self.assertRaises(frappe.PermissionError, get_notes_list)
			self.assertRaises(frappe.PermissionError, fetch_interview_notes, self.interview)
			self.assertRaises(frappe.PermissionError, save_meeting_notes, self.interview, "<p>x</p>")
			self.assertRaises(frappe.PermissionError, get_feedback_draft, self.interview)
		self.assertIsNone(frappe.db.get_value(INTERVIEW_NOTES, name, "meeting_notes"))

	def test_guest_is_refused(self):
		name = self.make_notes()
		with set_user(PANELIST):
			comment = add_comment(INTERVIEW_NOTES, name, "<p>Kept.</p>", "", "Panel").name
		calls = [
			(get_interview_notes, (self.interview,)),
			(get_notes_list, ()),
			(get_notes_count, ()),
			(fetch_interview_notes, (self.interview,)),
			(save_meeting_notes, (self.interview, "<p>x</p>")),
			(get_feedback_draft, (self.interview,)),
			(update_note, (comment, "<p>Changed.</p>")),
			(delete_note, (comment,)),
		]
		with set_user("Guest"):
			for method, args in calls:
				self.assertRaises(frappe.PermissionError, frappe.is_whitelisted, method)
				self.assertRaises(frappe.PermissionError, method, *args)
		self.assertEqual(frappe.db.get_value("Comment", comment, "content"), "<p>Kept.</p>")

	def test_user_permission_limits_hr_to_their_jobs(self):
		name = self.make_notes()
		other_job = make_job()
		add_user_permission(JOB_OPENING, other_job, HR)
		self.addCleanup(remove_user_permission, JOB_OPENING, other_job, HR)
		with patch("next_hire.api.interview_notes.meet_event", return_value=None), set_user(HR):
			self.assertRaises(frappe.PermissionError, get_interview_notes, self.interview)
			self.assertRaises(frappe.PermissionError, get_feedback_draft, self.interview)
			rows = [row["name"] for row in get_notes_list(limit=500)["rows"]]
		self.assertNotIn(name, rows)

	def test_only_the_writer_edits_a_comment(self):
		name = self.make_notes()
		with set_user(PANELIST):
			comment = add_comment(INTERVIEW_NOTES, name, "<p>First.</p>", "", "Panel").name
		with set_user(MANAGER):
			self.assertRaises(frappe.PermissionError, update_note, comment, "<p>Changed.</p>")
		self.assertEqual(frappe.db.get_value("Comment", comment, "content"), "<p>First.</p>")
		with set_user(PANELIST):
			update_note(comment, "<p>Second.</p>")
		self.assertEqual(frappe.db.get_value("Comment", comment, "content"), "<p>Second.</p>")

	def test_turned_off_the_feature_is_not_found(self):
		self.make_notes(transcript=frappe.as_json(MEETING["transcript"]))
		with patch.object(interview_notes, "notes_enabled", return_value=False), set_user(HR):
			for method, args in (
				(get_interview_notes, (self.interview,)),
				(get_notes_list, ()),
				(get_notes_count, ()),
				(fetch_interview_notes, (self.interview,)),
				(get_feedback_draft, (self.interview,)),
				(get_filter_meta, (INTERVIEW_NOTES,)),
			):
				self.assertRaises(frappe.DoesNotExistError, method, *args)
			interview = frappe.db.get_value(
				INTERVIEW, self.interview, ["name", "job_opening", "scheduled_on", "to_time"], as_dict=True
			)
			self.assertEqual(interview_notes.notes_states([interview], {}, now_datetime()), {})

	def test_feedback_draft_comes_from_the_notes_for_the_panel(self):
		self.make_notes(transcript=frappe.as_json(MEETING["transcript"]))
		with (
			patch.object(interview_notes, "ai_settings", return_value=frappe._dict(provider="x")),
			patch.object(interview_notes, "ai_paused", return_value=False),
			patch.object(
				interview_notes, "complete", return_value='{"comment": "Clear on trade-offs."}'
			) as model,
		):
			calls = calls_today()
			with set_user(OUTSIDER):
				self.assertRaises(frappe.PermissionError, get_feedback_draft, self.interview)
				self.assertFalse(interview_notes.can_draft_feedback(self.interview))
			with set_user(PANELIST):
				self.assertTrue(interview_notes.can_draft_feedback(self.interview))
				self.assertEqual(get_feedback_draft(self.interview), {"comment": "Clear on trade-offs."})
			# Counted in Settings > Match scoring > Model calls today, like a match.
			self.assertEqual(calls_today(), calls + 1)
		self.assertIn("Tell me about your last project.", model.call_args.args[2])

	def test_an_empty_answer_is_an_error_not_a_blank_comment(self):
		self.make_notes(transcript=frappe.as_json(MEETING["transcript"]))
		with (
			patch.object(interview_notes, "ai_settings", return_value=frappe._dict(provider="x")),
			patch.object(interview_notes, "ai_paused", return_value=False),
			patch.object(interview_notes, "within_daily_limit", return_value=True),
			patch.object(interview_notes, "complete", return_value='{"comment": " "}'),
			set_user(PANELIST),
		):
			self.assertRaises(frappe.ValidationError, get_feedback_draft, self.interview)

	def test_feedback_draft_needs_ai_set_up(self):
		self.make_notes(transcript=frappe.as_json(MEETING["transcript"]))
		with patch.object(interview_notes, "ai_settings", return_value=None), set_user(PANELIST):
			self.assertFalse(interview_notes.can_draft_feedback(self.interview))
			self.assertRaises(frappe.ValidationError, get_feedback_draft, self.interview)

	def test_unsafe_links_never_reach_the_page(self):
		self.make_notes(
			meeting_link="javascript:alert(1)", recording_link="https://drive.google.com/file/d/x/view"
		)
		with patch("next_hire.api.interview_notes.meet_event", return_value=None), set_user(HR):
			page = get_interview_notes(self.interview)
		self.assertIsNone(page["meeting_link"])
		self.assertEqual(page["notes"]["recording_link"], "https://drive.google.com/file/d/x/view")

	def test_an_unknown_interview_is_not_found(self):
		with set_user(HR):
			self.assertRaises(frappe.DoesNotExistError, get_interview_notes, "HR-INT-NO-SUCH")

	def test_job_saves_an_ended_interview_once(self):
		self.run_job(MEETING)
		doc = frappe.get_doc(INTERVIEW_NOTES, {"interview": self.interview})
		self.assertEqual(doc.job_applicant, self.applicant)
		self.assertEqual(doc.provider, interview_notes.GOOGLE_MEET)
		self.assertEqual(doc.recording_link, MEETING["recording_link"])
		self.assertEqual(frappe.parse_json(doc.transcript), MEETING["transcript"])

		self.assertFalse(self.run_job(MEETING).called)

	def test_job_skips_interviews_still_to_come(self):
		frappe.db.set_value(INTERVIEW, self.interview, "scheduled_on", add_days(today(), 1))
		self.assertFalse(self.run_job(MEETING).called)

	def test_job_waits_half_an_hour_after_the_interview(self):
		# At midday, so the hour-long interview does not cross midnight.
		with freeze_time("2026-12-30 12:00:00"):
			just_ended = add_to_date(now_datetime(), minutes=-10)
			frappe.db.set_value(
				INTERVIEW,
				self.interview,
				{
					"scheduled_on": just_ended.date(),
					"from_time": add_to_date(just_ended, hours=-1).time(),
					"to_time": just_ended.time(),
				},
			)
			self.assertFalse(self.run_job(MEETING).called)

	def test_job_asks_again_while_meet_makes_the_files(self):
		for _ in range(task.MAX_TRIES + 1):
			self.run_job(None)
		self.assertTrue(self.run_job(MEETING).called)
		self.assertTrue(frappe.db.exists(INTERVIEW_NOTES, {"interview": self.interview}))

	def test_job_stops_after_three_empty_tries(self):
		for _ in range(task.MAX_TRIES):
			self.assertTrue(self.run_job(EMPTY_MEETING).called)
		self.assertFalse(self.run_job(MEETING).called)
		self.assertFalse(frappe.db.exists(INTERVIEW_NOTES, {"interview": self.interview}))

	def test_job_does_nothing_while_the_setting_is_off(self):
		with patch.object(interview_notes, "fetch_meeting", return_value=MEETING) as fetch:
			with patch.object(task, "notes_enabled", return_value=False):
				task.fetch_transcripts()
		self.assertFalse(fetch.called)

	def test_fetch_again_replaces_the_call_files(self):
		name = self.make_notes(recording_link="https://old")
		row = frappe._dict(name=self.interview, job_applicant=self.applicant, job_opening=self.job)
		with patch.object(interview_notes, "fetch_meeting", return_value=MEETING):
			self.assertEqual(interview_notes.save_meet_notes(row, self.event), interview_notes.SAVED)
		self.assertEqual(
			frappe.db.get_value(INTERVIEW_NOTES, name, "recording_link"), MEETING["recording_link"]
		)

	def test_meeting_notes_are_added_by_hr_or_the_organizer(self):
		self.make_notes(meeting_notes_link=NOTES_DOC)
		html = "<h3>Summary</h3><p>Strong.</p><script>alert(1)</script>"
		with (
			patch("next_hire.api.interview_notes.meet_event", return_value=self.event),
			patch.object(interview_notes, "organizer", return_value=MANAGER),
		):
			for user in (PANELIST, OUTSIDER):
				with set_user(user):
					self.assertRaises(frappe.PermissionError, save_meeting_notes, self.interview, html)
			self.assertIsNone(
				frappe.db.get_value(INTERVIEW_NOTES, {"interview": self.interview}, "meeting_notes")
			)
			with set_user(MANAGER):
				save_meeting_notes(self.interview, html)
		row = frappe.db.get_value(
			INTERVIEW_NOTES,
			{"interview": self.interview},
			["meeting_notes", "meeting_notes_by"],
			as_dict=True,
		)
		self.assertIn("Summary", row.meeting_notes)
		self.assertNotIn("<script", row.meeting_notes)
		self.assertEqual(row.meeting_notes_by, MANAGER)

	def test_only_those_who_may_add_meeting_notes_get_the_picker(self):
		self.make_notes(meeting_notes_link=NOTES_DOC)
		with (
			patch("next_hire.api.interview_notes.meet_event", return_value=self.event),
			patch("next_hire.api.interview_notes._picker", return_value={"client_id": "c", "app_id": "1"}),
			patch.object(interview_notes, "organizer", return_value=MANAGER),
		):
			with set_user(PANELIST):
				self.assertIsNone(get_interview_notes(self.interview)["picker"])
			for user in (HR, MANAGER):
				with set_user(user):
					self.assertIsNotNone(get_interview_notes(self.interview)["picker"])

	def test_a_new_meeting_notes_document_nudges_the_organizer_once(self):
		row = frappe._dict(name=self.interview, job_applicant=self.applicant, job_opening=self.job)
		with (
			patch.object(
				interview_notes, "fetch_meeting", return_value={**MEETING, "meeting_notes_link": NOTES_DOC}
			),
			patch.object(interview_notes, "organizer", return_value=MANAGER),
			patch.object(interview_notes, "enqueue_create_notification") as notify,
		):
			interview_notes.save_meet_notes(row, self.event)
			interview_notes.save_meet_notes(row, self.event)
		notify.assert_called_once()
		self.assertEqual(notify.call_args.args[0], [MANAGER])

	def test_meeting_notes_need_a_notes_document(self):
		self.make_notes()
		with set_user(HR):
			self.assertRaises(frappe.DoesNotExistError, save_meeting_notes, self.interview, "<p>x</p>")

	def test_a_new_notes_document_drops_the_old_text(self):
		name = self.make_notes(meeting_notes_link=NOTES_DOC, meeting_notes="<p>Old</p>")
		row = frappe._dict(name=self.interview, job_applicant=self.applicant, job_opening=self.job)
		with patch.object(
			interview_notes, "fetch_meeting", return_value={**MEETING, "meeting_notes_link": NOTES_DOC}
		):
			interview_notes.save_meet_notes(row, self.event)
		self.assertEqual(frappe.db.get_value(INTERVIEW_NOTES, name, "meeting_notes"), "<p>Old</p>")
		with patch.object(
			interview_notes, "fetch_meeting", return_value={**MEETING, "meeting_notes_link": "https://other"}
		):
			interview_notes.save_meet_notes(row, self.event)
		self.assertIsNone(frappe.db.get_value(INTERVIEW_NOTES, name, "meeting_notes"))

	def test_fetch_now_is_for_those_who_see_the_notes(self):
		with (
			patch("next_hire.api.interview_notes.meet_event", return_value=self.event),
			patch.object(interview_notes, "fetch_meeting", return_value=MEETING),
		):
			with set_user(OUTSIDER):
				self.assertRaises(frappe.PermissionError, fetch_interview_notes, self.interview)
			with set_user(PANELIST):
				self.assertEqual(fetch_interview_notes(self.interview), {"status": interview_notes.SAVED})

	def test_notes_page_shows_the_transcript_to_the_panel_only(self):
		self.make_notes(transcript=frappe.as_json(MEETING["transcript"]))
		with patch("next_hire.api.interview_notes.meet_event", return_value=None):
			with set_user(PANELIST):
				page = get_interview_notes(self.interview)
			with set_user(OUTSIDER):
				self.assertRaises(frappe.PermissionError, get_interview_notes, self.interview)
		self.assertEqual(page["notes"]["transcript"], MEETING["transcript"])
		self.assertEqual(page["interview"]["job_applicant"], self.applicant)
		self.assertEqual([person["user"] for person in page["interview"]["panel"]], [PANELIST])
		self.assertFalse(page["can_fetch"])

	def test_list_finds_a_candidate_by_name(self):
		name = self.make_notes()
		applicant_name = frappe.db.get_value(JOB_APPLICANT, self.applicant, "applicant_name")
		with set_user(HR):
			found = [row["name"] for row in get_notes_list(search=applicant_name, limit=500)["rows"]]
			missed = [row["name"] for row in get_notes_list(search="nh-no-such-candidate")["rows"]]
		self.assertIn(name, found)
		self.assertNotIn(name, missed)

	def test_list_has_a_filter_menu(self):
		with set_user(HR):
			fields = [field["fieldname"] for field in get_filter_meta(INTERVIEW_NOTES)["fields"]]
		self.assertIn("job_applicant", fields)
		self.assertIn("started_on", fields)

	def test_the_panel_writes_notes_and_only_the_writer_deletes_them(self):
		name = self.make_notes()
		with set_user(PANELIST):
			comment = add_comment(INTERVIEW_NOTES, name, "<p>Clear on trade-offs.</p>", "", "Panel")
		with set_user(OUTSIDER):
			self.assertRaises(frappe.PermissionError, add_comment, INTERVIEW_NOTES, name, "x", "", "x")
		with set_user(MANAGER):
			self.assertRaises(frappe.PermissionError, delete_note, comment.name)
		self.assertTrue(frappe.db.exists("Comment", comment.name))
		with patch("next_hire.api.interview_notes.meet_event", return_value=None), set_user(MANAGER):
			shown = get_interview_notes(self.interview)["notes"]["team_notes"]
		self.assertEqual([row["name"] for row in shown], [comment.name])
		self.assertFalse(shown[0]["can_delete"])
		with set_user(PANELIST):
			delete_note(comment.name)
		self.assertFalse(frappe.db.exists("Comment", comment.name))

	def test_notes_go_90_days_after_the_decision(self):
		name = self.make_notes()
		frappe.db.set_value(JOB_APPLICANT, self.applicant, "status", JOB_APPLICANT_REJECTED)
		log = frappe.get_doc(
			{"doctype": STATUS_LOG, "applicant": self.applicant, "to_status": JOB_APPLICANT_REJECTED}
		).insert(ignore_permissions=True)

		logs = {"applicant": self.applicant}
		frappe.db.set_value(STATUS_LOG, logs, "changed_on", add_days(now_datetime(), -KEEP - 2))
		frappe.db.set_value(STATUS_LOG, log.name, "changed_on", add_days(now_datetime(), -KEEP + 1))
		with patch.object(task, "keep_days", return_value=KEEP):
			task.delete_expired_notes()
		self.assertTrue(frappe.db.exists(INTERVIEW_NOTES, name))

		frappe.db.set_value(STATUS_LOG, log.name, "changed_on", add_days(now_datetime(), -KEEP - 1))
		with patch.object(task, "keep_days", return_value=KEEP):
			task.delete_expired_notes()
		self.assertFalse(frappe.db.exists(INTERVIEW_NOTES, name))

	def test_notes_go_with_the_interview(self):
		name = self.make_notes()
		notice = frappe.get_doc(
			{
				"doctype": "Notification Log",
				"subject": "Meeting notes are ready",
				"for_user": HR,
				"type": "Alert",
				"document_type": INTERVIEW_NOTES,
				"document_name": name,
			}
		).insert(ignore_permissions=True)
		frappe.delete_doc(INTERVIEW, self.interview, ignore_permissions=True)
		self.assertFalse(frappe.db.exists(INTERVIEW_NOTES, name))
		self.assertFalse(frappe.db.exists("Notification Log", notice.name))


RECORD = {
	"name": "conferenceRecords/r1",
	"startTime": "2026-12-27T04:30:00Z",
	"endTime": "2026-12-27T05:10:00Z",
}


class TestPanelJoined(IntegrationTestCase):
	def test_a_meet_name_without_the_middle_name_is_the_same_person(self):
		from next_hire.api.interview_notes import _seen

		self.assertTrue(_seen("Siddhantgautam Manojkumar Singh", ["Siddhantgautam Singh"]))
		self.assertFalse(_seen("Siddhantgautam Manojkumar Singh", ["Siddhant Singh"]))
		self.assertFalse(_seen("Asha Rao", [""]))


class TestGoogleMeet(IntegrationTestCase):
	def fake_list(self, answers: dict):
		return lambda token, path, key, params=None: answers.get(path.split("/")[-1], [])

	def fetch(self, answers: dict):
		with (
			patch.object(google_meet, "_access_token", return_value="token"),
			patch.object(google_meet, "_list", side_effect=self.fake_list(answers)),
		):
			return google_meet.fetch_meeting("nh-test-calendar", LINK, now_datetime(), now_datetime())

	def test_gemini_notes_keep_only_the_notes_in_plain_tags(self):
		html = (
			'<p>Dec 29, 2026</p><h2>Call</h2><p>Want more? <a href="https://www.google.com/url?q=https://support.google.com/x">Tips</a></p>'
			"<p>Dec 29, 2026</p><h2>Call</h2><p>Invited Asha</p>"
			'<h3><span style="font-weight:700">Summary</span></h3>'
			'<p style="color:#000"><span style="font-weight:700">Plan</span> Talked about '
			'<a href="https://www.google.com/url?q=https://example.com/doc&amp;sa=D">the doc</a>.</p><p></p>'
			'<p><a href="https://www.google.com/url?q=https://google.qualtrics.com/s">Take a survey</a></p>'
			"<p>Dec 29, 2026</p><h2>Call - Transcript</h2><h3>00:00:00</h3><p>Asha: Hello.</p>"
		)
		self.assertEqual(
			google_meet.clean_gemini_notes(html),
			"<h3><strong>Summary</strong></h3><p><strong>Plan</strong> Talked about "
			'<a href="https://example.com/doc" rel="noopener noreferrer" target="_blank">the doc</a>.</p>',
		)

	def test_meeting_code_of_a_link(self):
		self.assertEqual(google_meet.meeting_code(LINK), "abc-defg-hij")
		self.assertEqual(google_meet.meeting_code(LINK + "?authuser=1"), "abc-defg-hij")

	def test_transcript_lines_with_speakers_and_offsets(self):
		meeting = self.fetch(
			{
				"conferenceRecords": [RECORD],
				"transcripts": [{"name": "conferenceRecords/r1/transcripts/t1", "state": "FILE_GENERATED"}],
				"recordings": [
					{"state": "FILE_GENERATED", "driveDestination": {"exportUri": "https://drive/rec"}}
				],
				"smartNotes": [
					{
						"state": "FILE_GENERATED",
						"docsDestination": {"document": "doc1", "exportUri": "https://docs/notes"},
					},
					{"state": "ENDED"},
				],
				"participants": [
					{"name": "conferenceRecords/r1/participants/p1", "signedinUser": {"displayName": "Asha"}},
					{
						"name": "conferenceRecords/r1/participants/p2",
						"anonymousUser": {"displayName": "Ravi"},
					},
				],
				"entries": [
					{
						"participant": "conferenceRecords/r1/participants/p2",
						"text": "Thanks.",
						"startTime": "2026-12-27T04:31:00Z",
					},
					{
						"participant": "conferenceRecords/r1/participants/p1",
						"text": "Welcome.",
						"startTime": "2026-12-27T04:30:10Z",
					},
				],
			}
		)
		self.assertEqual(
			meeting["transcript"],
			[
				{"speaker": "Asha", "at": 10, "text": "Welcome."},
				{"speaker": "Ravi", "at": 60, "text": "Thanks."},
			],
		)
		self.assertEqual(meeting["recording_link"], "https://drive/rec")
		self.assertEqual(meeting["meeting_notes_link"], "https://docs/notes")

	def test_waits_for_the_call_and_its_files(self):
		live = {**RECORD, "endTime": None}
		self.assertIsNone(self.fetch({"conferenceRecords": [live]}))
		making = {"name": "conferenceRecords/r1/transcripts/t1", "state": "ENDED"}
		self.assertIsNone(self.fetch({"conferenceRecords": [RECORD], "transcripts": [making]}))

	def test_a_call_that_never_took_place_is_empty(self):
		self.assertEqual(self.fetch({}), EMPTY_MEETING)
