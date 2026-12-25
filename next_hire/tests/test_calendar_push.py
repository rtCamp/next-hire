from unittest.mock import MagicMock, patch

import frappe
import requests
from frappe.tests import IntegrationTestCase

from next_hire.api import calendar
from next_hire.tests.test_integrations import enable_google_settings
from next_hire.tests.test_invite_replies import candidate, make_event
from next_hire.utils.constants import EVENT, GOOGLE_CALENDAR
from next_hire.utils.integrations import calendar_push


def pulled(event_name: str, **changes):
	"""The Event as Frappe's pull from Google saves it: the stored Event, with Google's
	values set on it."""
	doc = frappe.get_doc(EVENT, event_name)
	doc._doc_before_save = frappe.get_doc(EVENT, event_name)
	doc.update(changes)
	return doc


class TestCalendarPush(IntegrationTestCase):
	def setUp(self):
		self.event = make_event(
			"nh-int-push",
			[candidate()],
			sync_with_google_calendar=1,
			# Pulled from Google, so it is there already.
			google_calendar_event_id="nh-google-id",
			repeat_on="",
			ends_on="2026-10-27 10:30:00",
		)

	def test_unchanged_save_is_not_sent(self):
		# Frappe's pull turns an empty repeat_on ("") into None: nothing Google shows changed.
		doc = pulled(self.event.name, repeat_on=None)
		calendar_push.hold_unchanged_push(doc)
		self.assertEqual(doc.sync_with_google_calendar, 0)

		frappe.db.set_value(EVENT, doc.name, "sync_with_google_calendar", 0, update_modified=False)
		calendar_push.release_push(doc)
		self.assertEqual(doc.sync_with_google_calendar, 1)
		self.assertEqual(frappe.db.get_value(EVENT, doc.name, "sync_with_google_calendar"), 1)

	def test_changed_time_is_sent(self):
		doc = pulled(self.event.name, starts_on="2026-10-27 11:00:00")
		calendar_push.hold_unchanged_push(doc)
		self.assertEqual(doc.sync_with_google_calendar, 1)

	def test_new_guest_is_sent(self):
		doc = pulled(self.event.name)
		doc.append("event_participants", {"reference_doctype": "User", "email": "nh-panel@example.com"})
		calendar_push.hold_unchanged_push(doc)
		self.assertEqual(doc.sync_with_google_calendar, 1)

	def test_other_events_are_left_alone(self):
		frappe.db.set_value(EVENT, self.event.name, "reference_doctype", None, update_modified=False)
		doc = pulled(self.event.name)
		calendar_push.hold_unchanged_push(doc)
		self.assertEqual(doc.sync_with_google_calendar, 1)

	def test_release_without_hold_does_nothing(self):
		frappe.db.set_value(EVENT, self.event.name, "sync_with_google_calendar", 0, update_modified=False)
		calendar_push.release_push(frappe.get_doc(EVENT, self.event.name))
		self.assertEqual(frappe.db.get_value(EVENT, self.event.name, "sync_with_google_calendar"), 0)


class TestInsertInGoogle(IntegrationTestCase):
	def setUp(self):
		enable_google_settings(self)
		self.calendar = frappe.get_doc(
			{
				"doctype": GOOGLE_CALENDAR,
				"user": "Administrator",
				"calendar_name": "nh-test-insert",
				"enable": 1,
				"push_to_google_calendar": 1,
			}
		).insert(ignore_permissions=True)
		self.addCleanup(frappe.delete_doc, GOOGLE_CALENDAR, self.calendar.name, force=True)

	def event(self, **values):
		return make_event(
			"nh-int-insert",
			[candidate()],
			google_calendar=self.calendar.name,
			google_calendar_id="primary",
			sync_with_google_calendar=1,
			**values,
		)

	def test_event_made_without_invites_is_inserted(self):
		# frappe_appointment marks every saved Event as pulled from Google, so Frappe's
		# update hook does not insert one whose sync is turned on later.
		event = frappe.get_doc(EVENT, self.event(pulled_from_google_calendar=1).name)
		seen = {}

		def insert(doc):
			seen["pulled"] = doc.pulled_from_google_calendar
			frappe.db.set_value(EVENT, doc.name, "google_calendar_event_id", "nh-new-id")

		with patch(
			"frappe.integrations.doctype.google_calendar.google_calendar.insert_event_in_google_calendar",
			side_effect=insert,
		):
			calendar._insert_in_google(event)
		self.assertEqual(seen["pulled"], 0)
		self.assertEqual(event.google_calendar_event_id, "nh-new-id")


class TestSignedIn(IntegrationTestCase):
	def setUp(self):
		enable_google_settings(self)
		self.calendar = frappe.get_doc(
			{
				"doctype": GOOGLE_CALENDAR,
				"user": "Administrator",
				"calendar_name": "nh-test-signed-in",
				"enable": 1,
				"push_to_google_calendar": 1,
				"refresh_token": "nh-refresh",
			}
		).insert(ignore_permissions=True)
		self.addCleanup(frappe.delete_doc, GOOGLE_CALENDAR, self.calendar.name, force=True)
		frappe.local.request_cache.clear()

	def signed_in(self, answer=None, error=None) -> bool:
		frappe.local.request_cache.clear()
		reply = MagicMock()
		reply.json.return_value = answer
		with patch.object(calendar_push.requests, "post", return_value=reply, side_effect=error) as post:
			result = calendar_push.signed_in(self.calendar.name)
		self.assertEqual(post.call_args.kwargs["data"]["refresh_token"], "nh-refresh")
		return result

	def test_only_a_revoked_sign_in_is_signed_out(self):
		self.assertFalse(self.signed_in({"error": "invalid_grant"}))
		self.assertTrue(self.signed_in({"access_token": "nh-token"}))
		# A passing failure at Google or on the way keeps the sync on.
		self.assertTrue(self.signed_in({"error": "temporarily_unavailable"}))
		self.assertTrue(self.signed_in(error=requests.ConnectionError()))

	def test_a_calendar_without_a_sign_in_is_signed_out(self):
		frappe.db.set_value(GOOGLE_CALENDAR, self.calendar.name, "refresh_token", None)
		frappe.db.delete("__Auth", {"doctype": GOOGLE_CALENDAR, "name": self.calendar.name})
		with patch.object(calendar_push.requests, "post", side_effect=AssertionError("Google")):
			self.assertFalse(calendar_push.signed_in(self.calendar.name))

	def test_google_is_asked_once_a_request(self):
		reply = MagicMock()
		reply.json.return_value = {"access_token": "nh-token"}
		with patch.object(calendar_push.requests, "post", return_value=reply) as post:
			self.assertTrue(calendar_push.signed_in(self.calendar.name))
			self.assertTrue(calendar_push.signed_in(self.calendar.name))
		post.assert_called_once()

	def test_a_passing_failure_keeps_the_sync(self):
		event = frappe._dict(name="nh-any", sync_with_google_calendar=1, google_calendar=self.calendar.name)
		with patch.object(calendar_push.requests, "post", side_effect=requests.Timeout()):
			self.assertFalse(calendar_push.drop_dead_sync(event))
		self.assertEqual(event.sync_with_google_calendar, 1)
