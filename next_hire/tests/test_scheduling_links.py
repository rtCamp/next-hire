import json
from datetime import date, time
from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase
from frappe.utils import CallbackManager

from next_hire.api import calendar
from next_hire.patches import set_candidate_email_templates
from next_hire.utils import interview_email
from next_hire.utils.constants import EMAIL_TEMPLATE, EVENT, INTERVIEW, NEXT_HIRE_SETTINGS
from next_hire.utils.integrations import frappe_appointment


def interview_row(**values):
	return frappe._dict({"name": "nh-int", "scheduled_on": None, **values})


class TestSchedulingLinks(IntegrationTestCase):
	def test_tracker_groups_by_what_the_interview_needs(self):
		group = calendar._tracker_group
		day = date(2026, 12, 1)
		self.assertEqual(group(interview_row(), []), "needs_time")
		self.assertEqual(group(interview_row(scheduled_on=day), []), "waiting")
		self.assertEqual(
			group(interview_row(scheduled_on=day), [{"reply": "Yes"}, {"reply": None}]), "waiting"
		)
		self.assertEqual(
			group(interview_row(scheduled_on=day), [{"reply": "Yes"}, {"reply": "No"}]), "declined"
		)
		self.assertEqual(
			group(interview_row(scheduled_on=day), [{"reply": "Yes"}, {"reply": "Yes"}]), "confirmed"
		)

	def test_booking_link_is_the_candidates_own(self):
		link = "https://example.com/schedule/gr/demo"
		self.assertIsNone(calendar.candidate_booking_link("nh-int", None))
		with patch.object(frappe, "get_hooks", return_value=[]):
			self.assertTrue(
				calendar.candidate_booking_link("nh-int", link).startswith(f"{link}?interview_token=")
			)
		with (
			patch.object(frappe, "get_hooks", return_value=["my_app.booking_link"]),
			patch.object(frappe, "get_attr", return_value=lambda interview, url: f"{url}?t={interview}"),
		):
			self.assertTrue(
				calendar.candidate_booking_link("nh-int", link).startswith(
					f"{link}?t=nh-int&interview_token="
				)
			)

	def test_email_values_are_escaped_for_the_body_only(self):
		values = interview_email._values(
			name="<b>Raj</b> & co", round="Tech & Culture", link="https://meet.example/a?b=1&c=2"
		)
		self.assertEqual(values["name"], "&lt;b&gt;Raj&lt;/b&gt; &amp; co")
		self.assertEqual(values["link"], "https://meet.example/a?b=1&amp;c=2")
		self.assertIsNone(interview_email._values(link="javascript:alert(1)")["link"])
		# The plain-text subject gets the values unescaped.
		self.assertEqual(values["round_text"], "Tech & Culture")
		subject = frappe.render_template(
			interview_email.INTERVIEW_SUBJECT, {"kind": "cancelled", **values, "status_text": "is cancelled"}
		)
		self.assertEqual(subject, "Your Tech & Culture interview is cancelled")
		self.assertLessEqual(len(interview_email.INTERVIEW_SUBJECT), 140)

	def test_calendar_file_holds_only_the_interview(self):
		doc = frappe._dict(name="nh-int-ics")
		slot = (date(2026, 12, 1), time(10, 0), time(11, 0))
		ics = interview_email.calendar_file(
			doc, "HR Interview", "Engineer, Web", "https://meet.example/x", slot
		)
		self.assertIn(f"UID:nh-int-ics@{frappe.local.site}", ics)
		self.assertIn("STATUS:CONFIRMED", ics)
		self.assertIn("SUMMARY:HR Interview interview · Engineer\\, Web", ics)
		self.assertNotIn("ATTENDEE", ics)
		self.assertNotIn("ORGANIZER", ics)
		self.assertIn("METHOD:PUBLISH", ics)
		with patch.object(interview_email, "default_sender", return_value="HR <hr@example.com>"):
			cancelled = interview_email.calendar_file(
				doc, "HR Interview", None, None, slot, cancelled=True, attendee="nh-cand@example.com"
			)
		lines = cancelled.split("\r\n")
		# RFC 5546: a cancel names its organizer and the attendee it removes the event for.
		for line in (
			"METHOD:CANCEL",
			"STATUS:CANCELLED",
			f"UID:nh-int-ics@{frappe.local.site}",
			"ORGANIZER:mailto:hr@example.com",
			"ATTENDEE:mailto:nh-cand@example.com",
		):
			self.assertIn(line, lines)
		self.assertNotIn("LOCATION", cancelled)
		sequence = [line for line in lines if line.startswith("SEQUENCE:")]
		self.assertEqual(len(sequence), 1)
		self.assertGreater(int(sequence[0].split(":")[1]), 0)

	def test_resend_needs_an_open_interview_without_a_time(self):
		doc = frappe._dict(
			name="nh-int",
			job_applicant="nh-app",
			interview_type="nh-type",
			docstatus=0,
			status="Cancelled",
			scheduled_on=None,
			check_permission=lambda *args: None,
		)
		with (
			patch.object(frappe, "get_doc", return_value=doc),
			patch.object(frappe, "has_permission", return_value=True),
		):
			with self.assertRaises(frappe.ValidationError):
				calendar.send_booking_link("nh-int")
			doc.update(status="Pending", scheduled_on=date(2026, 12, 1))
			with self.assertRaises(frappe.ValidationError):
				calendar.send_booking_link("nh-int")
		with self.assertRaises(frappe.ValidationError):
			interview_email.email_booking_link(doc, "javascript:alert(1)")

	def test_zoom_is_deleted_only_after_commit(self):
		event = frappe._dict(
			name="nh-ev-zoom",
			reference_doctype=INTERVIEW,
			google_calendar="nh-cal",
			custom_meet_link="https://zoom.us/j/1",
			custom_meet_data=json.dumps({"id": 42}),
		)
		with (
			patch.object(frappe_appointment, "installed", return_value=True),
			patch.object(frappe_appointment, "_delete_zoom") as delete,
		):
			frappe_appointment.drop_zoom(event)
			self.assertIsNone(event.custom_meet_data)
			delete.assert_not_called()
			# A savepoint that undid the change leaves the Event holding the meeting: kept.
			with patch.object(frappe.db, "get_value", return_value=json.dumps({"id": 42})):
				frappe_appointment._delete_dropped_zoom("nh-ev-zoom", "nh-cal", 42)
			delete.assert_not_called()
			with patch.object(frappe.db, "get_value", return_value=None):
				frappe_appointment._delete_dropped_zoom("nh-ev-zoom", "nh-cal", 42)
			delete.assert_called_once_with("nh-cal", 42)

	def test_a_rolled_back_move_puts_zoom_back(self):
		event = frappe._dict(
			name="nh-ev-zoom",
			subject="Interview",
			starts_on="2026-12-08 11:00:00",
			ends_on="2026-12-08 12:00:00",
			description=None,
			google_calendar="nh-cal",
			custom_meet_data=json.dumps({"id": 42}),
		)
		before = frappe._dict(
			subject="Interview",
			starts_on="2026-12-07 10:00:00",
			ends_on="2026-12-07 10:30:00",
			description=None,
		)
		after_rollback = CallbackManager()
		with (
			patch.object(frappe.db, "get_value", return_value=before),
			patch.object(frappe.db, "after_rollback", after_rollback),
			patch.object(frappe_appointment, "_update_zoom") as update,
		):
			frappe_appointment.move_zoom(event)
			update.assert_called_once_with("nh-cal", 42, event)
			after_rollback.run()
			self.assertEqual(update.call_args_list[-1].args, ("nh-cal", 42, before))

	def test_meeting_is_made_when_no_link_is_pasted(self):
		def event(**values):
			return frappe._dict(
				{"doctype": EVENT, "sync_with_google_calendar": 1, "google_calendar": "nh-cal", **values}
			)

		with (
			patch.object(frappe_appointment, "installed", return_value=False),
			patch.object(frappe_appointment, "zoom_ready", return_value=False),
		):
			meet = event()
			calendar._set_meeting(meet, "google_meet", "", False)
			self.assertEqual(meet.add_video_conferencing, 1)
			self.assertIsNone(meet.location)

			pasted = event()
			calendar._set_meeting(pasted, "google_meet", "https://meet.google.com/abc", False)
			self.assertEqual(pasted.add_video_conferencing, 0)
			self.assertEqual(pasted.location, "https://meet.google.com/abc")

			# Without invites to Google there is no Meet to make: a link is needed.
			with self.assertRaises(frappe.ValidationError):
				calendar._set_meeting(event(sync_with_google_calendar=0), "google_meet", "", False)

		with (
			patch.object(frappe_appointment, "installed", return_value=True),
			patch.object(frappe_appointment, "zoom_ready", return_value=True),
			patch.object(frappe_appointment, "create_zoom") as create,
			patch.object(frappe_appointment, "move_zoom") as move,
		):
			made = event(custom_meet_link="https://zoom.us/j/9", custom_meet_data=json.dumps({"id": 9}))
			calendar._set_meeting(made, "zoom", "https://zoom.us/j/9", True)
			move.assert_called_once()
			create.assert_not_called()
			self.assertEqual(made.location, "https://zoom.us/j/9")

	def test_patch_makes_missing_templates_and_keeps_choices(self):
		field = interview_email.BOOKING_LINK_TEMPLATE_FIELD
		name = interview_email.DEFAULT_TEMPLATES[field][0]
		frappe.db.set_single_value(NEXT_HIRE_SETTINGS, field, None)
		frappe.db.delete(EMAIL_TEMPLATE, {"name": name})
		set_candidate_email_templates.execute()
		self.assertTrue(frappe.db.exists(EMAIL_TEMPLATE, name))
		self.assertEqual(frappe.db.get_single_value(NEXT_HIRE_SETTINGS, field), name)
		# A template HR picked stays, and the default's text HR edited is kept.
		frappe.db.set_value(EMAIL_TEMPLATE, name, "subject", "Edited")
		frappe.db.set_single_value(NEXT_HIRE_SETTINGS, field, "nh-hr-pick")
		set_candidate_email_templates.execute()
		self.assertEqual(frappe.db.get_single_value(NEXT_HIRE_SETTINGS, field), "nh-hr-pick")
		self.assertEqual(frappe.db.get_value(EMAIL_TEMPLATE, name, "subject"), "Edited")

	def test_candidate_email_uses_the_template_in_settings(self):
		settings = frappe._dict(candidate_interview_template="nh-test-template")
		context = {"kind": "scheduled", "name": "Raj"}
		with (
			patch.object(interview_email, "get_settings", return_value=settings),
			patch.object(frappe.db, "exists", return_value=True),
			patch.object(interview_email, "send_template", return_value="nh-comm") as template,
		):
			self.assertEqual(
				interview_email._send("candidate_interview_template", context, "raj@example.com", "nh-app"),
				"nh-comm",
			)
			self.assertEqual(template.call_args.args[0], "nh-test-template")
		with patch.object(interview_email, "get_settings", return_value=frappe._dict()):
			self.assertIsNone(
				interview_email._send("candidate_interview_template", context, "raj@example.com", "nh-app")
			)

	def test_setup_says_which_candidate_emails_are_set(self):
		def template_of(field):
			return "nh-template" if field == interview_email.INTERVIEW_TEMPLATE_FIELD else None

		with (
			patch.object(interview_email, "template_of", side_effect=template_of),
			patch.object(calendar, "_google_calendar", return_value=None),
		):
			setup = calendar.get_scheduling_setup()
		self.assertTrue(setup["candidate_email"])
		self.assertFalse(setup["booking_link_email"])
		self.assertFalse(setup["google_meet"])
