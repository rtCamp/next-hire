from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase

from next_hire.api import integrations
from next_hire.utils.constants import GOOGLE_CALENDAR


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
		self.assertEqual(integrations._without_default_port("http://site.test:80/"), "http://site.test")
		self.assertEqual(integrations._without_default_port("https://site.test:443"), "https://site.test")
		self.assertEqual(integrations._without_default_port("http://localhost:5173"), "http://localhost:5173")

	def test_redirect_uri_follows_a_local_origin_only_in_developer_mode(self):
		# get_url() adds the web server port in developer mode, so read the site URL in each mode.
		with self._developer_mode(1):
			site = integrations._without_default_port(frappe.utils.get_url())
			self.assertEqual(integrations._base_url("http://localhost:5173"), "http://localhost:5173")
			self.assertEqual(integrations._base_url("https://evil.example"), site)
			self.assertEqual(integrations._base_url("http://localhost:5173/x"), site)
		with self._developer_mode(0):
			site = integrations._without_default_port(frappe.utils.get_url())
			self.assertEqual(integrations._base_url("http://localhost:5173"), site)

	def _developer_mode(self, value: int):
		conf = frappe._dict(frappe.local.conf)
		conf.developer_mode = value
		return patch.object(frappe.local, "conf", conf)
