import time
from contextlib import contextmanager
from unittest.mock import MagicMock, call, patch

import frappe
from cryptography.fernet import Fernet
from frappe.tests import IntegrationTestCase, set_user
from frappe.utils import add_days, escape_html, today
from frappe.utils.password import encrypt, get_encryption_key

from next_hire.api import filters, records
from next_hire.tests.test_calendar import no_google
from next_hire.tests.utils import make_interview, make_user
from next_hire.utils.constants import (
	APPOINTMENT_GROUP,
	EVENT,
	INTERVIEW,
	INTERVIEW_CANCELLED,
	INTERVIEW_TYPE,
)
from next_hire.utils.feedback import candidate_url
from next_hire.utils.integrations import frappe_appointment


def booked_event(
	interview: str | None = None, token: str | None = None, before=None, **values
) -> frappe._dict:
	"""A booked Event as a guest's request makes it: link rows and `event_info` are the caller's.
	`before` is the Event as it was stored before this save."""
	event = frappe._dict(
		name="nh-booked",
		custom_appointment_group="nh-group",
		custom_doctype_link_with_event=[
			frappe._dict(reference_doctype=INTERVIEW, reference_docname=interview)
		],
		event_info={frappe_appointment.BOOKING_TOKEN: token} if token else {},
		db_set=MagicMock(),
		get_doc_before_save=lambda: before,
	)
	return event.update(values)


def token(claim: str, issued: int | None = None) -> str:
	"""A token as the site's key makes it, issued `issued` (a Unix time) or now."""
	fernet = Fernet(get_encryption_key())
	data = claim.encode()
	return (fernet.encrypt_at_time(data, issued) if issued else fernet.encrypt(data)).decode()


def interview_token(interview: str) -> str:
	return token(f"{frappe_appointment.BOOKING_TOKEN_PREFIX}{interview}")


@contextmanager
def booking_steps(group: str | None = "nh-group"):
	"""Booking with the Interview Type's booking page at `group`, its steps mocked."""
	steps = MagicMock()
	steps.drop.return_value = []
	with (
		patch.object(frappe_appointment, "installed", return_value=True),
		patch.object(frappe_appointment, "group_of", return_value=group),
		patch.object(frappe_appointment, "_set_interview_time", steps.set_time),
		patch.object(frappe_appointment, "_drop_other_events", steps.drop),
	):
		yield steps


class TestFrappeAppointment(IntegrationTestCase):
	def test_providers_map_to_meeting_types(self):
		self.assertEqual(frappe_appointment.meeting_type("Google Meet"), "google_meet")
		self.assertEqual(frappe_appointment.meeting_type("Zoom"), "zoom")
		self.assertEqual(frappe_appointment.meeting_type("Custom"), "link")
		self.assertIsNone(frappe_appointment.meeting_type("None"))
		self.assertIsNone(frappe_appointment.meeting_type(None))

	def test_nothing_shows_without_the_app(self):
		with patch.object(frappe_appointment, "installed", return_value=False):
			self.assertEqual(frappe_appointment.app_doctypes(), ())
			self.assertFalse(frappe_appointment.is_booked(frappe._dict(custom_appointment_group="any")))
			with self.assertRaises(frappe.PermissionError):
				records._check_doctype(APPOINTMENT_GROUP)
			with self.assertRaises(frappe.PermissionError):
				filters.get_filter_meta(APPOINTMENT_GROUP)
			# A plain Event is left alone.
			frappe_appointment.link_booking(frappe._dict(custom_appointment_group="any"))

	def test_a_booking_needs_the_interview_token(self):
		interview = make_interview()
		with booking_steps() as steps:
			# Link rows alone are the caller's word.
			frappe_appointment.link_booking(booked_event(interview))
			frappe_appointment.link_booking(booked_event(interview, token="not-a-token"))
			# Another token made with the site's key, such as frappe_appointment's Event token.
			frappe_appointment.link_booking(booked_event(token=encrypt("nh-booked")))
			steps.assert_not_called()
			event = booked_event(token=interview_token(interview))
			frappe_appointment.link_booking(event)
		# The time is set before other Events are dropped.
		self.assertEqual(
			steps.mock_calls, [call.set_time(interview, event), call.drop(interview, "nh-booked")]
		)
		event.db_set.assert_called_once()

	def test_a_token_binds_only_the_interview_types_booking_page(self):
		interview = make_interview()
		new, old = interview_token(interview), encrypt(interview)
		with booking_steps(group="another-group") as steps:
			for value in (new, old):
				frappe_appointment.link_booking(booked_event(token=value))
		steps.set_time.assert_not_called()
		with booking_steps(group=None) as steps:
			frappe_appointment.link_booking(booked_event(token=new, custom_appointment_group=None))
		steps.set_time.assert_not_called()
		# A link sent before the prefix still books on its own page.
		with booking_steps() as steps:
			frappe_appointment.link_booking(booked_event(token=old))
		steps.set_time.assert_called_once()

	def test_an_old_token_is_refused(self):
		interview = make_interview()
		issued = int(time.time()) - frappe_appointment.BOOKING_TOKEN_TTL - 60
		old = token(f"{frappe_appointment.BOOKING_TOKEN_PREFIX}{interview}", issued)
		with booking_steps() as steps:
			frappe_appointment.link_booking(booked_event(token=old))
		steps.set_time.assert_not_called()

	def test_a_booking_leaves_a_decided_or_cancelled_interview(self):
		submitted = make_interview()
		frappe.db.set_value(INTERVIEW, submitted, "docstatus", 1)
		cancelled = make_interview(status=INTERVIEW_CANCELLED)
		with booking_steps() as steps:
			for interview in (submitted, cancelled):
				frappe_appointment.link_booking(booked_event(token=interview_token(interview)))
				linked = {"reference_doctype": INTERVIEW, "reference_docname": interview}
				frappe_appointment.link_booking(booked_event(before=booked_event(**linked), **linked))
		steps.assert_not_called()

	def test_a_closed_interview_refuses_a_booking_from_its_link(self):
		open_ = make_interview()
		cancelled = make_interview(status=INTERVIEW_CANCELLED)
		submitted = make_interview()
		frappe.db.set_value(INTERVIEW, submitted, "docstatus", 1)
		# A booking page's Zoom meeting is found through its group, a frappe_appointment table.
		has_app = frappe_appointment.installed()
		zoom = {"custom_meeting_provider": "Zoom", "custom_meet_data": '{"id": 7}'} if has_app else {}
		with booking_steps(), patch.object(frappe_appointment, "_delete_zoom") as delete_zoom:
			for interview in (cancelled, submitted):
				with self.assertRaisesRegex(frappe.ValidationError, "no longer open for booking"):
					frappe_appointment.refuse_closed_booking(
						booked_event(token=interview_token(interview), **zoom)
					)
			# The open interview's booking, and one without a valid token, are not refused.
			frappe_appointment.refuse_closed_booking(booked_event(token=interview_token(open_)))
			frappe_appointment.refuse_closed_booking(booked_event(cancelled, token="not-a-token"))
			frappe_appointment.refuse_closed_booking(booked_event(token=encrypt(f"nh-interview:{open_}x")))
		self.assertEqual([c.args[1] for c in delete_zoom.call_args_list], [7, 7] if has_app else [])

	def test_a_booking_links_its_candidate_and_interview(self):
		interview = make_interview()
		applicant = frappe.db.get_value(INTERVIEW, interview, "job_applicant")
		with booking_steps():
			event = booked_event(token=interview_token(interview), description="Meet Link: https://x")
			frappe_appointment.add_event_links(event)
			links = event.description
			self.assertIn(escape_html(candidate_url(applicant, tab="interview", interview=interview)), links)
			self.assertIn(f'href="{candidate_url(applicant)}"', links)
			self.assertTrue(links.endswith("\nMeet Link: https://x"))
			# Once, and not for a booking without a valid token.
			frappe_appointment.add_event_links(event)
			self.assertEqual(event.description, links)
			other = booked_event(token="not-a-token")
			frappe_appointment.add_event_links(other)
			self.assertIsNone(other.description)

	def test_a_linked_booking_moves_without_a_token(self):
		interview = make_interview()
		linked = {"reference_doctype": INTERVIEW, "reference_docname": interview}
		with booking_steps() as steps:
			frappe_appointment.link_booking(booked_event(before=booked_event(**linked), **linked))
		steps.set_time.assert_called_once()
		steps.drop.assert_not_called()

	def test_a_link_set_by_the_saver_is_removed(self):
		interview, other = make_interview(), make_interview()
		linked = {"reference_doctype": INTERVIEW, "reference_docname": interview}
		with booking_steps() as steps:
			# A new Event, an Event linked to another interview, and one that was not booked.
			for before in (
				None,
				booked_event(reference_doctype=INTERVIEW, reference_docname=other),
				frappe._dict(linked),
			):
				event = booked_event(before=before, **linked)
				frappe_appointment.link_booking(event)
				event.db_set.assert_called_once_with(
					{"reference_doctype": None, "reference_docname": None}, update_modified=False
				)
		steps.assert_not_called()

	def test_a_desk_user_cannot_move_an_interview_with_an_event(self):
		if not frappe_appointment.installed():
			self.skipTest("frappe_appointment is not installed")
		from frappe_appointment.overrides import event_override

		interview = make_interview()
		before = frappe.db.get_value(INTERVIEW, interview, ["scheduled_on", "from_time"])
		# Only the row matters: the Event reads the group it names.
		group = frappe.get_doc({"doctype": APPOINTMENT_GROUP, "group_name": "nh-test-desk"})
		group.name = "nh-test-desk"
		group.db_insert()
		day = add_days(today(), 5)
		with (
			set_user(make_user("nh-booking-desk@example.com", ["Employee"])),
			no_google(),
			# frappe_appointment's own work on a booked Event: members, Meet, Google and emails.
			patch.object(event_override.EventOverride, "before_insert"),
			patch.object(event_override, "insert_event_in_google_calendar_override", return_value=(None, {})),
			patch.object(event_override.frappe, "enqueue"),
		):
			event = frappe.get_doc(
				{
					"doctype": EVENT,
					"subject": "nh-test",
					"event_type": "Private",
					"starts_on": f"{day} 08:00:00",
					"ends_on": f"{day} 09:00:00",
					"custom_appointment_group": group.name,
					"reference_doctype": INTERVIEW,
					"reference_docname": interview,
				}
			)
			event.insert()
			self.assertFalse(frappe.db.get_value(EVENT, event.name, "reference_docname"))
			# A second save with the link set again is no proof either.
			event.reload()
			event.update({"reference_doctype": INTERVIEW, "reference_docname": interview})
			event.starts_on = f"{day} 07:00:00"
			event.save()
		self.assertEqual(frappe.db.get_value(INTERVIEW, interview, ["scheduled_on", "from_time"]), before)
		self.assertFalse(frappe.db.get_value(EVENT, event.name, "reference_docname"))

	def test_booking_link_adds_the_token_once(self):
		link = frappe_appointment.booking_link("https://site.test/schedule/gr/hr-call?a=1", "nh-int")
		self.assertTrue(link.startswith("https://site.test/schedule/gr/hr-call?a=1&interview_token="))
		self.assertEqual(frappe_appointment.booking_link(link, "nh-int"), link)
		self.assertEqual(
			frappe_appointment.booking_link("https://calendly.com/a", "nh-int"), "https://calendly.com/a"
		)

	def test_an_interview_keeps_one_event(self):
		# Only the rows matter here: the interview name is not looked up.
		interview = "nh-test-interview"
		names = []
		for _ in range(3):
			doc = frappe.get_doc(
				{
					"doctype": "Event",
					"subject": "nh-test",
					"starts_on": "2026-10-27 10:00:00",
					"event_type": "Private",
					"reference_doctype": "Interview",
					"reference_docname": interview,
				}
			)
			doc.set_new_name()
			doc.creation = doc.modified = frappe.utils.now_datetime()
			doc.db_insert()
			names.append(doc.name)
		frappe_appointment._drop_other_events(interview, names[-1])
		left = frappe.get_all(
			"Event", filters={"reference_doctype": "Interview", "reference_docname": interview}, pluck="name"
		)
		self.assertEqual(left, [names[-1]])

	def test_backfill_leaves_interview_times(self):
		if not frappe_appointment.installed():
			self.skipTest("frappe_appointment is not installed")
		with patch.object(frappe_appointment, "_set_interview_time") as set_time:
			frappe_appointment.link_existing_bookings()
		set_time.assert_not_called()

	def test_booking_pages_have_a_filter_menu(self):
		if not frappe_appointment.installed():
			self.skipTest("frappe_appointment is not installed")
		for doctype in frappe_appointment.app_doctypes():
			self.assertIn("fields", filters.get_filter_meta(doctype))

	def test_scheduler_link_keeps_another_tools_link(self):
		# Fixed groups, so the test does not depend on the site's: one name has "|",
		# which a saved link may encode.
		groups = ["assignment | python interview", "hr call"]
		with patch.object(frappe_appointment.frappe, "get_list", return_value=groups):
			calendly = "https://calendly.com/acme/interview"
			options = frappe_appointment.booking_page_options(calendly)
			self.assertEqual(options[0], calendly)
			# An encoded saved link to a listed page replaces it, so the page shows once.
			first = frappe_appointment.booking_page_options(None)[0]
			encoded = first.replace("|", "%7C").replace(" ", "%20")
			self.assertNotEqual(encoded, first)
			with_encoded = frappe_appointment.booking_page_options(encoded)
		self.assertEqual(len(with_encoded), len(options) - 1)
		self.assertIn(encoded, with_encoded)
		self.assertTrue(all(url.startswith("http") for url in options))

	def test_form_times_have_two_digit_hours(self):
		from datetime import timedelta

		time_field = {"fieldtype": "Time"}
		self.assertEqual(records._form_value(time_field, timedelta(hours=9)), "09:00:00")
		self.assertEqual(records._form_value(time_field, "9:05:00"), "09:05:00")
		self.assertIsNone(records._form_value(time_field, None))
		self.assertEqual(records._form_value({"fieldtype": "Data"}, "9:00"), "9:00")

	def test_a_required_cell_left_empty_is_refused(self):
		table = {
			"label": "Appointment Time Slot",
			"columns": [
				{"fieldname": "day", "label": "Day", "fieldtype": "Select", "reqd": True},
				{"fieldname": "start_time", "label": "Start Time", "fieldtype": "Time", "reqd": True},
			],
		}
		records._check_required_cells(table, [{"day": "Monday", "start_time": "09:00:00"}])
		with self.assertRaises(frappe.MandatoryError):
			records._check_required_cells(table, [{"day": "Monday", "start_time": None}])

	def test_booking_links_drop_the_default_port(self):
		strip = frappe_appointment.without_default_port
		self.assertEqual(strip("http://erp.localhost:80/schedule/gr/a"), "http://erp.localhost/schedule/gr/a")
		self.assertEqual(
			strip("https://erp.example.com:443/schedule/gr/a"), "https://erp.example.com/schedule/gr/a"
		)
		self.assertEqual(
			strip("http://erp.localhost:8000/schedule/gr/a"), "http://erp.localhost:8000/schedule/gr/a"
		)
		with (
			patch.object(frappe_appointment.frappe, "get_list", return_value=["hr-call"]),
			patch.object(
				frappe_appointment, "get_url", side_effect=lambda path: f"http://site.test:80{path}"
			),
		):
			options = frappe_appointment.booking_page_options(None)
			self.assertEqual(options, ["http://site.test/schedule/gr/hr-call"])
			# A saved link with the default port is the same page: it shows once.
			saved = "http://site.test:80/schedule/gr/hr-call"
			self.assertEqual(frappe_appointment.booking_page_options(saved), [saved])

	def test_scheduler_link_is_a_picker_only_for_readers_of_groups(self):
		if not frappe_appointment.installed():
			self.skipTest("frappe_appointment is not installed")

		def scheduler_link():
			form = records.get_record_form(INTERVIEW_TYPE)
			return next(f for f in form["fields"] if f.get("fieldname") == records.SCHEDULER_LINK)

		with patch.object(
			frappe_appointment, "booking_page_options", return_value=["https://x/schedule/gr/a"]
		):
			self.assertEqual(scheduler_link()["fieldtype"], "Select")
		has_permission = frappe.has_permission
		with patch.object(
			records.frappe,
			"has_permission",
			side_effect=lambda doctype, *args, **kwargs: (
				doctype != APPOINTMENT_GROUP and has_permission(doctype, *args, **kwargs)
			),
		):
			self.assertNotEqual(scheduler_link()["fieldtype"], "Select")
