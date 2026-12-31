from unittest.mock import MagicMock, patch
from urllib.parse import parse_qs, urlsplit

import frappe
from frappe.tests import IntegrationTestCase

from next_hire.api import integrations
from next_hire.tests.utils import make_user
from next_hire.utils.constants import GOOGLE_CALENDAR
from next_hire.utils.integrations.frappe_appointment import without_default_port


def enable_google_settings(test: IntegrationTestCase):
	"""Frappe saves a Google Calendar only when Google Settings is on and has a client."""
	settings = integrations.GOOGLE_SETTINGS
	values = {"enable": 1, "client_id": "nh-test-client", "client_secret": "nh-test-secret"}
	before = {field: frappe.db.get_single_value(settings, field) for field in values}

	def apply(changes: dict):
		for field, value in changes.items():
			frappe.db.set_single_value(settings, field, value)
		frappe.clear_document_cache(settings, settings)

	apply(values)
	test.addCleanup(apply, before)


class TestGoogleIntegration(IntegrationTestCase):
	def test_callback_needs_the_sign_in_it_started(self):
		integrations.google_callback(code="any", state="nh-unknown-state")
		self.assertEqual(frappe.local.response["type"], "redirect")
		self.assertTrue(frappe.local.response["location"].endswith("?google=expired"))

	def test_callback_without_a_code_is_denied(self):
		state = "nh-test-state"
		frappe.cache.set_value(
			integrations.STATE_KEY.format(state),
			{"calendar": "nh-any", "user": frappe.session.user},
			expires_in_sec=60,
		)
		integrations.google_callback(state=state, error="access_denied")
		self.assertTrue(frappe.local.response["location"].endswith("?google=denied"))
		# A state is used once.
		self.assertIsNone(frappe.cache.get_value(integrations.STATE_KEY.format(state)))

	def test_only_signed_in_pulling_calendars_count(self):
		enable_google_settings(self)
		self.assertEqual(integrations.connected_calendars([]), {})
		user = "Administrator"
		calendar = frappe.get_doc(
			{
				"doctype": GOOGLE_CALENDAR,
				"user": user,
				"calendar_name": "nh-test-calendar",
				"enable": 1,
				"pull_from_google_calendar": 1,
			}
		).insert(ignore_permissions=True)
		self.addCleanup(frappe.delete_doc, GOOGLE_CALENDAR, calendar.name, force=True)
		self.assertNotIn(user, integrations.connected_calendars([user]))
		calendar.db_set("refresh_token", "nh-token")
		self.assertEqual(integrations.connected_calendars([user]).get(user), calendar.name)
		calendar.db_set("pull_from_google_calendar", 0)
		self.assertNotIn(user, integrations.connected_calendars([user]))

	def test_invites_need_a_calendar_that_pushes(self):
		enable_google_settings(self)
		user = "Administrator"
		calendar = frappe.get_doc(
			{
				"doctype": GOOGLE_CALENDAR,
				"user": user,
				"calendar_name": "nh-test-push",
				"enable": 1,
				"pull_from_google_calendar": 0,
				"push_to_google_calendar": 0,
			}
		).insert(ignore_permissions=True)
		self.addCleanup(frappe.delete_doc, GOOGLE_CALENDAR, calendar.name, force=True)
		calendar.db_set("refresh_token", "nh-token")
		self.assertNotIn(user, integrations.connected_calendars([user], pulling=False, pushing=True))
		calendar.db_set("push_to_google_calendar", 1)
		self.assertEqual(
			integrations.connected_calendars([user], pulling=False, pushing=True).get(user), calendar.name
		)

	def _calendar(self, **values):
		enable_google_settings(self)
		calendar = frappe.get_doc(
			{
				"doctype": GOOGLE_CALENDAR,
				"user": "Administrator",
				"calendar_name": "nh-test-disconnect",
				"enable": 1,
				"pull_from_google_calendar": 1,
				"push_to_google_calendar": 1,
				**values,
			}
		).insert(ignore_permissions=True)
		self.addCleanup(frappe.delete_doc, GOOGLE_CALENDAR, calendar.name, force=True)
		return calendar

	def test_disconnect_stops_pushing_and_pulling(self):
		calendar = self._calendar()
		with patch.object(integrations, "_my_calendar", return_value=frappe._dict(name=calendar.name)):
			integrations.disconnect_google_calendar()
		calendar.reload()
		self.assertEqual(
			(calendar.enable, calendar.push_to_google_calendar, calendar.pull_from_google_calendar), (0, 0, 0)
		)

	def test_callback_keeps_the_token_encrypted(self):
		calendar = self._calendar()
		state = "nh-test-token"
		frappe.cache.set_value(
			integrations.STATE_KEY.format(state),
			{"calendar": calendar.name, "user": frappe.session.user},
			expires_in_sec=60,
		)
		answer = MagicMock()
		answer.json.return_value = {"refresh_token": "nh-refresh", "access_token": "nh-access"}
		with (
			patch.object(integrations.requests, "post", return_value=answer),
			patch.object(integrations.frappe.db, "commit"),
		):
			integrations.google_callback(code="nh-code", state=state)
		self.assertTrue(frappe.local.response["location"].endswith("google=connected"))
		self.assertNotEqual(
			frappe.db.get_value(GOOGLE_CALENDAR, calendar.name, "refresh_token"), "nh-refresh"
		)
		self.assertEqual(
			frappe.get_doc(GOOGLE_CALENDAR, calendar.name).get_password("refresh_token"), "nh-refresh"
		)

	def test_a_missing_refresh_token_logs_no_access_token(self):
		state = "nh-test-no-refresh"
		frappe.cache.set_value(
			integrations.STATE_KEY.format(state),
			{"calendar": "nh-any", "user": frappe.session.user},
			expires_in_sec=60,
		)
		answer = MagicMock()
		answer.json.return_value = {"access_token": "nh-live-access"}
		with (
			patch.object(integrations.requests, "post", return_value=answer),
			patch.object(integrations, "_secret", return_value="nh-secret"),
			patch.object(integrations.frappe, "log_error") as log_error,
		):
			integrations.google_callback(code="nh-code", state=state)
		self.assertNotIn("nh-live-access", str(log_error.call_args))

	def test_a_revoked_sign_in_asks_to_connect_again(self):
		from google.auth.exceptions import RefreshError

		with (
			patch.object(integrations, "_my_calendar_name", return_value="nh-any"),
			patch(
				"frappe.integrations.doctype.google_calendar.google_calendar.sync_events_from_google_calendar",
				side_effect=RefreshError("invalid_grant"),
			),
			patch.object(integrations.frappe, "log_error"),
			self.assertRaises(frappe.ValidationError) as raised,
		):
			integrations.sync_google_calendar()
		self.assertIn("Connect your Google Calendar again", str(raised.exception))

	def test_sign_in_returns_to_a_next_hire_page_only(self):
		self.assertEqual(integrations._app_path("/next-hire/jobs?tab=open"), "/next-hire/jobs?tab=open")
		for outside in (None, "", "https://example.com/next-hire/x", "//example.com", "/desk/user"):
			self.assertEqual(integrations._app_path(outside), "/next-hire/calendar")
		state = "nh-test-return"
		frappe.cache.set_value(
			integrations.STATE_KEY.format(state),
			{"calendar": "nh-any", "user": frappe.session.user, "return_to": "/next-hire/jobs?tab=open"},
			expires_in_sec=60,
		)
		integrations.google_callback(state=state, error="access_denied")
		self.assertEqual(frappe.local.response["location"], "/next-hire/jobs?tab=open&google=denied")

	def test_redirect_uri_is_next_hire_callback(self):
		self.assertTrue(integrations.redirect_uri().endswith(f"/api/method/{integrations.CALLBACK}"))

	def test_redirect_uri_drops_default_ports(self):
		self.assertEqual(without_default_port("http://site.test:80"), "http://site.test")
		self.assertEqual(without_default_port("https://site.test:443"), "https://site.test")
		self.assertEqual(without_default_port("http://localhost:5173"), "http://localhost:5173")

	def test_redirect_uri_follows_a_local_origin_only_in_developer_mode(self):
		# get_url() adds the web server port in developer mode, so read the site URL in each mode.
		with self._developer_mode(1):
			site = without_default_port(frappe.utils.get_url().rstrip("/"))
			self.assertEqual(integrations._base_url("http://localhost:5173"), "http://localhost:5173")
			self.assertEqual(integrations._base_url("https://evil.example"), site)
			self.assertEqual(integrations._base_url("http://localhost:5173/x"), site)
		with self._developer_mode(0):
			site = without_default_port(frappe.utils.get_url().rstrip("/"))
			self.assertEqual(integrations._base_url("http://localhost:5173"), site)

	def _developer_mode(self, value: int):
		conf = frappe._dict(frappe.local.conf)
		conf.developer_mode = value
		return patch.object(frappe.local, "conf", conf)


class TestConnectGoogleCalendar(IntegrationTestCase):
	def setUp(self):
		enable_google_settings(self)
		# A user per test: a test's calendar lives until the class rolls back.
		frappe.set_user(make_user(f"nh-google-{frappe.generate_hash(length=6)}@example.com", ["HR User"]))

	def tearDown(self):
		frappe.set_user("Administrator")
		super().tearDown()

	def connect(self) -> dict:
		result = integrations.connect_google_calendar(return_to="/next-hire/calendar")
		state = parse_qs(urlsplit(result["url"]).query)["state"][0]
		self.addCleanup(frappe.cache.delete_value, integrations.STATE_KEY.format(state))
		return frappe.cache.get_value(integrations.STATE_KEY.format(state))

	def test_connect_makes_the_user_s_calendar_and_opens_google(self):
		sign_in = self.connect()
		self.assertEqual(
			(sign_in["user"], sign_in["return_to"]), (frappe.session.user, "/next-hire/calendar")
		)
		calendar = frappe.get_doc(GOOGLE_CALENDAR, sign_in["calendar"])
		self.assertEqual((calendar.user, calendar.enable), (frappe.session.user, 1))
		self.assertEqual(calendar.google_calendar_id, frappe.session.user)

	def test_connect_moves_a_primary_calendar_to_the_user_s_email(self):
		calendar = self.connect()["calendar"]
		frappe.db.set_value(GOOGLE_CALENDAR, calendar, "google_calendar_id", integrations.PRIMARY)
		self.connect()
		self.assertEqual(
			frappe.db.get_value(GOOGLE_CALENDAR, calendar, "google_calendar_id"), frappe.session.user
		)

	def test_reauthorize_keeps_what_the_calendar_syncs(self):
		calendar = self.connect()["calendar"]
		frappe.db.set_value(
			GOOGLE_CALENDAR, calendar, {"refresh_token": "nh-token", "pull_from_google_calendar": 0}
		)
		self.connect()
		self.assertEqual(frappe.db.get_value(GOOGLE_CALENDAR, calendar, "pull_from_google_calendar"), 0)

	def test_get_google_asks_to_reauthorize_a_sign_in_frappe_appointment_marked(self):
		if not frappe.get_meta(GOOGLE_CALENDAR).has_field(integrations.APPOINTMENT_AUTHORIZED):
			self.skipTest("Frappe Appointment is not installed")
		calendar = self.connect()["calendar"]
		frappe.db.set_value(GOOGLE_CALENDAR, calendar, "refresh_token", "nh-token")
		frappe.db.set_value(GOOGLE_CALENDAR, calendar, integrations.APPOINTMENT_AUTHORIZED, 0)
		self.assertTrue(integrations.get_google()["calendar"]["needs_reauthorization"])

	def test_starting_reauthorize_keeps_asking_until_google_signs_in(self):
		if not frappe.get_meta(GOOGLE_CALENDAR).has_field(integrations.APPOINTMENT_AUTHORIZED):
			self.skipTest("Frappe Appointment is not installed")
		calendar = self.connect()["calendar"]
		frappe.db.set_value(GOOGLE_CALENDAR, calendar, "refresh_token", "nh-token")
		frappe.db.set_value(GOOGLE_CALENDAR, calendar, integrations.APPOINTMENT_AUTHORIZED, 0)
		self.connect()
		self.assertTrue(integrations.get_google()["calendar"]["needs_reauthorization"])

	def test_get_google_never_asks_to_reauthorize_without_frappe_appointment(self):
		calendar = self.connect()["calendar"]
		frappe.db.set_value(GOOGLE_CALENDAR, calendar, "refresh_token", "nh-token")
		with patch.object(integrations, "APPOINTMENT_AUTHORIZED", "nh_missing_field"):
			google = integrations.get_google()
		self.assertTrue(google["calendar"]["connected"])
		self.assertFalse(google["calendar"]["needs_reauthorization"])

	def test_connect_needs_google_set_up(self):
		with (
			patch.object(integrations, "_configured", return_value=False),
			self.assertRaises(frappe.ValidationError),
		):
			integrations.connect_google_calendar()

	def test_get_google_shows_the_calendar_connected_after_sign_in(self):
		calendar = self.connect()["calendar"]
		self.assertFalse(integrations.get_google()["calendar"]["connected"])
		frappe.db.set_value(GOOGLE_CALENDAR, calendar, "refresh_token", "nh-token")
		self.assertTrue(integrations.get_google()["calendar"]["connected"])

	def test_update_sets_what_the_calendar_syncs(self):
		calendar = self.connect()["calendar"]
		frappe.db.set_value(GOOGLE_CALENDAR, calendar, "refresh_token", "nh-token")
		integrations.update_google_calendar(pull=False, push=True)
		self.assertEqual(
			frappe.db.get_value(
				GOOGLE_CALENDAR, calendar, ["pull_from_google_calendar", "push_to_google_calendar"]
			),
			(0, 1),
		)

	def test_update_needs_a_connected_calendar(self):
		with self.assertRaises(frappe.ValidationError):
			integrations.update_google_calendar(pull=True, push=True)
