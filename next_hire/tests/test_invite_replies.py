# Run on a test site:
#   bench --site <test-site> run-tests --module next_hire.tests.test_invite_replies

from unittest.mock import MagicMock, patch

import frappe
from frappe.tests import IntegrationTestCase
from frappe.utils import now_datetime

from next_hire.api import calendar, home
from next_hire.utils import accepted_invites, candidate_replies
from next_hire.utils.constants import (
	EMPLOYEE,
	EVENT,
	EVENT_PARTICIPANTS,
	INTERVIEW,
	JOB_APPLICANT,
	LEAVE_APPLICATION,
	USER,
)
from next_hire.utils.integrations import frappe_appointment, invite_replies

CANDIDATE = "nh-candidate@example.com"
GOOGLE_OBJECT = "frappe.integrations.doctype.google_calendar.google_calendar.get_google_calendar_object"


def make_event(interview: str, participants: list[dict], **values) -> frappe._dict:
	"""An interview's Event, written straight to the database: only its rows matter
	here, and the interview does not exist."""
	event = frappe.get_doc(
		{
			"doctype": EVENT,
			"subject": "nh-test",
			"starts_on": "2026-10-27 10:00:00",
			"event_type": "Private",
			"reference_doctype": INTERVIEW,
			"reference_docname": interview,
			**values,
		}
	)
	event.set_new_name()
	event.owner = frappe.session.user
	event.creation = event.modified = now_datetime()
	event.db_insert()
	for index, row in enumerate(participants, start=1):
		child = frappe.get_doc(
			{
				"doctype": EVENT_PARTICIPANTS,
				"parent": event.name,
				"parenttype": EVENT,
				"parentfield": "event_participants",
				"idx": index,
				**row,
			}
		)
		child.set_new_name()
		child.db_insert()
	return event


def panelist(email: str, attending: str | None = None) -> dict:
	return {"reference_doctype": USER, "reference_docname": email, "email": email, "attending": attending}


def candidate(attending: str | None = None) -> dict:
	return {
		"reference_doctype": JOB_APPLICANT,
		"reference_docname": "nh-applicant",
		"email": CANDIDATE,
		"attending": attending,
	}


class TestInviteReplies(IntegrationTestCase):
	def test_owner_reply_counts_as_accepted(self):
		make_event("nh-int-owner", [], attending="Yes")
		self.assertIn(("nh-int-owner", frappe.session.user), accepted_invites(["nh-int-owner"]))

	def test_candidate_reply(self):
		make_event("nh-int-yes", [candidate("Yes")])
		make_event("nh-int-no", [candidate("No")])
		make_event("nh-int-wait", [candidate()])
		make_event("nh-int-panel", [panelist("Administrator", "Yes")])
		replies = candidate_replies(["nh-int-yes", "nh-int-no", "nh-int-wait", "nh-int-panel", "nh-none"])
		self.assertEqual(replies["nh-int-yes"], "accepted")
		self.assertEqual(replies["nh-int-no"], "declined")
		self.assertEqual(replies["nh-int-wait"], "no_reply")
		# No candidate on the Event, or no Event: nothing to show.
		self.assertNotIn("nh-int-panel", replies)
		self.assertNotIn("nh-none", replies)

	def test_booked_slot_without_a_reply(self):
		if not frappe.get_meta(EVENT).has_field("custom_appointment_group"):
			self.skipTest("frappe_appointment is not installed")
		group = frappe.db.get_value("Appointment Group", {}, "name")
		if not group:
			self.skipTest("no Appointment Group on this site")
		make_event("nh-int-booked", [candidate()], custom_appointment_group=group)
		self.assertEqual(candidate_replies(["nh-int-booked"])["nh-int-booked"], "booked")

	def test_google_replies_are_copied(self):
		event = make_event(
			"nh-int-google",
			[panelist("panel@example.com"), candidate("Yes")],
			google_calendar="nh-calendar",
			google_calendar_event_id="nh-google-id",
		)
		body = {
			"attendees": [
				{"email": "Panel@Example.com", "responseStatus": "accepted"},
				{"email": CANDIDATE, "responseStatus": "declined"},
			]
		}
		with patch(GOOGLE_OBJECT, return_value=google_client(body)):
			self.assertTrue(invite_replies.sync_event(event.name))
			# A second read with the same replies changes nothing.
			self.assertFalse(invite_replies.sync_event(event.name))
		self.assertEqual(candidate_replies(["nh-int-google"])["nh-int-google"], "declined")
		emails = dict(
			frappe.get_all(
				EVENT_PARTICIPANTS,
				filters={"parent": event.name},
				fields=["email", "attending"],
				as_list=True,
			)
		)
		self.assertEqual(emails["panel@example.com"], "Yes")

	def test_no_answer_in_google_keeps_the_reply_in_frappe(self):
		# Accept without a connected Google Calendar: Frappe has Yes, Google still waits.
		event = make_event(
			"nh-int-wait-google",
			[panelist("panel@example.com", "Yes")],
			google_calendar="nh-calendar",
			google_calendar_event_id="nh-google-id",
		)
		body = {"attendees": [{"email": "panel@example.com", "responseStatus": "needsAction"}]}
		with patch(GOOGLE_OBJECT, return_value=google_client(body)):
			self.assertFalse(invite_replies.sync_event(event.name))
		self.assertEqual(frappe.db.get_value(EVENT_PARTICIPANTS, {"parent": event.name}, "attending"), "Yes")

	def test_opening_an_interview_hides_google_sign_in_errors(self):
		event = make_event(
			"nh-int-signed-out",
			[panelist("panel@example.com")],
			google_calendar="nh-calendar",
			google_calendar_event_id="nh-google-id",
		)

		def signed_out(_calendar):
			frappe.throw("Click on Allow Google Calendar Access to generate Refresh Token.")

		frappe.cache.delete_value(invite_replies.FRESH_KEY.format(event.name))
		frappe.local.message_log = []
		with (
			patch.object(invite_replies, "signed_in_calendars", return_value=["nh-calendar"]),
			patch(GOOGLE_OBJECT, side_effect=signed_out),
			patch.object(invite_replies.frappe, "log_error"),
		):
			self.assertFalse(invite_replies.sync_interview("nh-int-signed-out"))
		self.assertFalse(frappe.local.message_log)

	def test_a_revoked_google_token_keeps_the_reply_in_frappe(self):
		event = make_event("nh-int-revoked", [panelist(frappe.session.user)])
		event.db_set("google_calendar_event_id", "nh-google-id")
		email = frappe.db.get_value(USER, frappe.session.user, "email") or frappe.session.user
		client = MagicMock()
		client.events.return_value.get.return_value.execute.side_effect = RuntimeError("RefreshError")
		with (
			patch.object(
				invite_replies, "connected_calendars", return_value={frappe.session.user: "nh-mine"}
			),
			patch(GOOGLE_OBJECT, return_value=(client, frappe._dict(google_calendar_id="primary"))),
			patch.object(invite_replies.frappe, "log_error"),
		):
			self.assertFalse(
				invite_replies._reply_in_google(event, frappe.session.user, email.lower(), "Yes")
			)

	def test_an_event_outside_google_is_left_alone(self):
		event = make_event("nh-int-local", [candidate()])
		self.assertFalse(invite_replies.sync_event(event.name))

	def test_respond_checks_the_reply_and_the_panel(self):
		with self.assertRaises(frappe.ValidationError):
			calendar.respond_to_invite("nh-any", "Sure")
		with (
			patch.object(calendar.frappe, "has_permission", return_value=True),
			patch.object(calendar, "interview_panels", return_value={"nh-any": ["someone@example.com"]}),
		):
			with self.assertRaises(frappe.PermissionError):
				calendar.respond_to_invite("nh-any", "Yes")


def google_client(body: dict) -> tuple:
	client = MagicMock()
	client.events.return_value.get.return_value.execute.return_value = body
	return client, frappe._dict(google_calendar_id="primary")


class TestBookingPanelCheck(IntegrationTestCase):
	def test_panel_and_group_members_are_compared(self):
		members = [
			frappe._dict(user="a@example.com", is_mandatory=1),
			frappe._dict(user="b@example.com", is_mandatory=0),
			frappe._dict(user="c@example.com", is_mandatory=1),
		]
		with patch.object(frappe_appointment.frappe, "get_all", return_value=members):
			check = frappe_appointment.panel_check(
				["a@example.com", "b@example.com", "d@example.com"], "hr-call"
			)
		self.assertEqual(check["group"], "hr-call")
		self.assertEqual(check["not_in_group"], ["d@example.com"])
		self.assertEqual(check["not_mandatory"], ["b@example.com"])
		self.assertEqual(check["not_on_panel"], ["c@example.com"])

	def test_no_check_without_a_booking_page(self):
		self.assertIsNone(frappe_appointment.group_of("https://calendly.com/x"))
		self.assertIsNone(frappe_appointment.group_of(None))
		with patch.object(frappe_appointment, "installed", return_value=True):
			self.assertIsNone(calendar.get_booking_panel_check(scheduler_link="https://calendly.com/x"))

	def test_interviewers_must_be_a_list_of_users(self):
		with patch.object(frappe_appointment, "installed", return_value=True):
			for bad in ('{"a": 1}', "[1, 2]", '"a@example.com"'):
				with self.assertRaises(frappe.ValidationError):
					calendar.get_booking_panel_check(scheduler_link="https://x", interviewers=bad)

	def test_a_group_the_user_cannot_read_is_not_shown(self):
		with (
			patch.object(frappe_appointment, "installed", return_value=True),
			patch.object(frappe_appointment, "group_of", return_value="hr-call"),
			patch.object(
				calendar.frappe,
				"has_permission",
				side_effect=lambda doctype, *a, **k: doctype != "Appointment Group",
			),
		):
			self.assertIsNone(
				calendar.get_booking_panel_check(
					scheduler_link="https://x/schedule/gr/hr-call", interviewers="[]"
				)
			)


class TestOutOfOffice(IntegrationTestCase):
	def test_leave_is_read_without_the_status_permission(self):
		# A site whose Leave Application status (permission level 1) only Leave Approver
		# reads: a permission-checked read of it would raise.
		def get_list(doctype, *args, **kwargs):
			if doctype == LEAVE_APPLICATION:
				raise frappe.PermissionError("Leave Application.status")
			return ["nh-int"]

		def get_all(doctype, *args, **kwargs):
			if doctype == EMPLOYEE:
				return [("nh-emp", "panel@example.com")]
			return [frappe._dict(employee="nh-emp", employee_name="Panel")]

		with (
			patch.object(home, "check_read"),
			patch.object(home, "is_hr_staff", return_value=True),
			patch.object(home.frappe, "get_list", side_effect=get_list),
			patch.object(home.frappe, "get_all", side_effect=get_all),
			patch.object(home, "interview_panels", return_value={"nh-int": ["panel@example.com"]}),
			patch.object(home, "user_info", return_value={"panel@example.com": {"image": "/files/p.png"}}),
		):
			out = home.get_out_of_office()
		self.assertEqual(out["total"], 1)
		self.assertEqual(out["people"][0]["image"], "/files/p.png")
