"""Integrations: the user's Google Calendar, through Frappe's own Google integration.

Settings, Integrations has one Connect button. It makes (or turns on) the user's Frappe
Google Calendar record on their primary Google calendar and signs them in with Google.
With it, an interview's Event syncs to Google, which sends the invites and adds a Meet
link, and the user's Google events come into Frappe, so their busy times count when
Schedule interview looks for free times.

The site's Google (Frappe's Google Settings: the OAuth client of a Google Cloud project)
is set up in Desk. Without it, Connect is not offered and the panel links to Desk.

Next Hire signs users in through its own callback (`google_callback`), not Frappe's:
Frappe's sends the user to the Desk form afterwards, and an app such as Frappe
Appointment may already override it. The callback's address (`redirect_uri`) must be
an authorised redirect URI of the Google OAuth client.
"""

from urllib.parse import urlencode, urlsplit

import frappe
import requests
from frappe import _
from frappe.integrations.google_oauth import GoogleOAuth
from frappe.utils import get_url, now_datetime

from next_hire.utils.constants import APP_ROUTE, GOOGLE_CALENDAR, USER

GOOGLE_SETTINGS = "Google Settings"
AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
SCOPES = "https://www.googleapis.com/auth/calendar"
CALLBACK = "next_hire.api.integrations.google_callback"
# The user's main Google calendar: busy times and invites use it, not a new calendar.
PRIMARY = "primary"
# A sign-in started in Next Hire, keyed by its `state`, until Google sends the user back.
STATE_KEY = "next_hire:google_sign_in:{}"
STATE_SECONDS = 600
# Set by Frappe Appointment on Google Calendar; kept in step when it is installed.
APPOINTMENT_AUTHORIZED = "custom_is_google_calendar_authorized"
# When the user's Google Calendar last synced from Next Hire (a user default).
SYNCED_AT = "next_hire_google_synced_at"
# Addresses a developer may sign in from, in developer mode.
LOCAL_HOSTS = ("localhost", "127.0.0.1")


@frappe.whitelist(methods=["GET"])
def get_google(origin: str | None = None) -> dict:
	"""Whether the site's Google is set up, and the user's own Google Calendar. The redirect
	URI is the one a sign-in from `origin` (the page's address) uses."""
	calendar = _my_calendar()
	return {
		"configured": _configured(frappe.get_cached_doc(GOOGLE_SETTINGS)),
		"can_set_up": bool(frappe.has_permission(GOOGLE_SETTINGS, "write")),
		"redirect_uri": redirect_uri(origin),
		"calendar": calendar
		and {
			"name": calendar.name,
			"connected": _connected(calendar),
			"calendar_name": calendar.calendar_name,
			"google_calendar_id": calendar.google_calendar_id,
			"pull": bool(calendar.pull_from_google_calendar),
			"push": bool(calendar.push_to_google_calendar),
			# The last Sync now; Frappe's hourly sync keeps no time.
			"synced_at": frappe.defaults.get_user_default(SYNCED_AT),
		},
		"email": frappe.db.get_value(USER, frappe.session.user, "email"),
	}


@frappe.whitelist(methods=["POST"])
def connect_google_calendar(return_to: str | None = None, origin: str | None = None) -> dict:
	"""Start the user's Google sign-in: make (or turn on) their Google Calendar record,
	and return Google's consent page to open. Google sends them back to `google_callback`,
	which returns them to `return_to` (a Next Hire page)."""
	if not _configured(frappe.get_cached_doc(GOOGLE_SETTINGS)):
		frappe.throw(_("Google is not set up for this site yet. Set it up in Desk first."))
	user = frappe.session.user
	calendar = _my_calendar()
	if calendar:
		doc = frappe.get_doc(GOOGLE_CALENDAR, calendar.name)
		doc.update({"enable": 1, "push_to_google_calendar": 1, "pull_from_google_calendar": 1})
		doc.google_calendar_id = doc.google_calendar_id or PRIMARY
		# The record is the user's own (`user`), but Desk User may only write it as its
		# owner, and an administrator may have made it for them.
		doc.save(ignore_permissions=True)
	else:
		full_name = frappe.db.get_value(USER, user, "full_name") or user
		doc = frappe.get_doc(
			{
				"doctype": GOOGLE_CALENDAR,
				"user": user,
				"calendar_name": _("{0}'s calendar").format(full_name),
				"google_calendar_id": PRIMARY,
				"enable": 1,
				"push_to_google_calendar": 1,
				"pull_from_google_calendar": 1,
			}
		).insert()
	callback = redirect_uri(origin)
	state = frappe.generate_hash(length=32)
	frappe.cache.set_value(
		STATE_KEY.format(state),
		{
			"calendar": doc.name,
			"user": user,
			"return_to": _app_path(return_to),
			# Google checks the token request uses the same redirect URI.
			"redirect_uri": callback,
		},
		expires_in_sec=STATE_SECONDS,
	)
	params = {
		"access_type": "offline",
		"response_type": "code",
		"prompt": "consent",
		"include_granted_scopes": "true",
		"client_id": frappe.get_cached_doc(GOOGLE_SETTINGS).client_id,
		"scope": SCOPES,
		"redirect_uri": callback,
		"state": state,
	}
	return {"url": f"{AUTH_URL}?{urlencode(params)}"}


@frappe.whitelist(methods=["GET"])
def google_callback(code: str | None = None, state: str | None = None, error: str | None = None) -> None:
	"""Google sends the user here after the consent page. Keep the refresh token on
	their Google Calendar record, then go back to the Next Hire page they started on."""
	pending = frappe.cache.get_value(STATE_KEY.format(state)) if state else None
	if not pending or pending.get("user") != frappe.session.user:
		return _back("expired")
	frappe.cache.delete_value(STATE_KEY.format(state))
	back_to = pending.get("return_to")
	if error or not code:
		return _back("denied", back_to)
	settings = frappe.get_cached_doc(GOOGLE_SETTINGS)
	try:
		answer = requests.post(
			GoogleOAuth.OAUTH_URL,
			data={
				"code": code,
				"client_id": settings.client_id,
				"client_secret": _secret(settings),
				"redirect_uri": pending.get("redirect_uri") or redirect_uri(),
				"grant_type": "authorization_code",
			},
			timeout=30,
		).json()
	except requests.RequestException:
		frappe.log_error(title="Next Hire: Google sign-in failed")
		return _back("failed", back_to)
	if not answer.get("refresh_token"):
		frappe.log_error(title="Next Hire: Google gave no refresh token", message=str(answer))
		return _back("failed", back_to)
	values = {"refresh_token": answer["refresh_token"]}
	if frappe.get_meta(GOOGLE_CALENDAR).has_field(APPOINTMENT_AUTHORIZED):
		values[APPOINTMENT_AUTHORIZED] = 1
	frappe.db.set_value(GOOGLE_CALENDAR, pending["calendar"], values)
	# A GET request is not committed by Frappe; the token must stay.
	frappe.db.commit()  # nosemgrep
	return _back("connected", back_to)


@frappe.whitelist(methods=["POST"])
def update_google_calendar(pull: bool, push: bool) -> None:
	"""What the user's Google Calendar syncs: Google events into Next Hire (`pull`, so
	they count as busy) and interviews out to Google (`push`, with their invites)."""
	doc = frappe.get_doc(GOOGLE_CALENDAR, _my_calendar_name())
	doc.pull_from_google_calendar = 1 if frappe.utils.sbool(pull) else 0
	doc.push_to_google_calendar = 1 if frappe.utils.sbool(push) else 0
	# The user's own record, as in `connect_google_calendar`.
	doc.save(ignore_permissions=True)


@frappe.whitelist(methods=["POST"])
def sync_google_calendar() -> None:
	"""Bring the user's Google events in now, as Frappe's hourly sync does."""
	from frappe.integrations.doctype.google_calendar.google_calendar import (
		sync_events_from_google_calendar,
	)

	name = _my_calendar_name()
	try:
		sync_events_from_google_calendar(name)
		frappe.defaults.set_user_default(SYNCED_AT, str(now_datetime()))
	except Exception:
		frappe.log_error(title="Next Hire: Google Calendar sync failed")
		reason = _google_refusal(name)
		frappe.throw(
			_("Google refused the sync: {0}").format(reason)
			if reason
			else _(
				"Next Hire reached Google, but saving your Google events failed. The details are in the Error Log in Desk."
			),
			title=_("Sync failed"),
		)


def _google_refusal(name: str) -> str | None:
	"""Google's own reason for refusing the user's calendar, such as the Calendar API being
	off in the Cloud project. Frappe's sync keeps only the status code."""
	import google.oauth2.credentials
	from frappe.integrations.doctype.google_calendar.google_calendar import SCOPES as CALENDAR_SCOPES
	from googleapiclient.discovery import build
	from googleapiclient.errors import HttpError

	try:
		account = frappe.get_doc(GOOGLE_CALENDAR, name)
		settings = frappe.get_cached_doc(GOOGLE_SETTINGS)
		credentials = google.oauth2.credentials.Credentials(
			token=account.get_access_token(),
			refresh_token=account.get_password("refresh_token", raise_exception=False),
			token_uri=GoogleOAuth.OAUTH_URL,
			client_id=settings.client_id,
			client_secret=_secret(settings),
			scopes=[CALENDAR_SCOPES],
		)
		service = build(serviceName="calendar", version="v3", credentials=credentials, static_discovery=False)
		service.calendars().get(calendarId=account.google_calendar_id or PRIMARY).execute()
	except HttpError as error:
		return error.reason or None
	except Exception:
		return None
	return None


@frappe.whitelist(methods=["POST"])
def disconnect_google_calendar() -> None:
	"""Stop syncing the user's Google Calendar: invites stop going out from it and its
	events stop coming in. The record stays, so connecting again needs one sign-in."""
	calendar = _my_calendar()
	if not calendar:
		return
	doc = frappe.get_doc(GOOGLE_CALENDAR, calendar.name)
	doc.enable = 0
	# The user's own record, as in `connect_google_calendar`.
	doc.save(ignore_permissions=True)


def redirect_uri(origin: str | None = None) -> str:
	"""The address Google sends users back to. It must be an authorised redirect URI of
	the site's Google OAuth client. It is on the site's own address, or, in developer mode,
	on a localhost address the user works from (the Vite dev server forwards `/api` to the
	site): Google allows plain http only for localhost."""
	return f"{_base_url(origin)}/api/method/{CALLBACK}"


def _base_url(origin: str | None) -> str:
	site = _without_default_port(get_url())
	if not origin:
		return site
	parts = urlsplit(origin)
	if parts.path.strip("/") or parts.query or parts.fragment:
		return site
	origin = _without_default_port(origin)
	if origin == site:
		return site
	if frappe.conf.developer_mode and parts.scheme in ("http", "https") and parts.hostname in LOCAL_HOSTS:
		return origin
	return site


def _without_default_port(url: str) -> str:
	"""`http://site:80` as `http://site`: Google matches the redirect URI letter by letter."""
	parts = urlsplit(url.rstrip("/"))
	default = {"http": 80, "https": 443}.get(parts.scheme)
	host = parts.hostname or ""
	port = f":{parts.port}" if parts.port and parts.port != default else ""
	return f"{parts.scheme}://{host}{port}"


def connected_calendars(users: list[str], pulling: bool = True, pushing: bool = False) -> dict[str, str]:
	"""Each user's connected Google Calendar (enabled and signed in), by user. With
	`pulling`, only calendars that bring Google events in, so their busy times count.
	With `pushing`, only calendars that send events to Google, so invites go out.
	Read without permissions: only which users are connected is used."""
	if not users:
		return {}
	filters = {"user": ["in", users], "enable": 1}
	if pulling:
		filters["pull_from_google_calendar"] = 1
	if pushing:
		filters["push_to_google_calendar"] = 1
	return {
		row.user: row.name
		for row in frappe.get_all(
			GOOGLE_CALENDAR,
			fields=["name", "user", "refresh_token"],
			filters=filters,
			# A user with two calendars: the newest one wins.
			order_by="modified asc",
		)
		if row.refresh_token
	}


def _my_calendar():
	rows = frappe.get_all(
		GOOGLE_CALENDAR,
		fields=[
			"name",
			"calendar_name",
			"enable",
			"refresh_token",
			"google_calendar_id",
			"pull_from_google_calendar",
			"push_to_google_calendar",
		],
		filters={"user": frappe.session.user},
		order_by="enable desc, modified desc",
		limit=1,
	)
	return rows[0] if rows else None


def _my_calendar_name() -> str:
	calendar = _my_calendar()
	if not _connected(calendar):
		frappe.throw(_("Connect your Google Calendar first."))
	return calendar.name


def _app_path(path: str | None) -> str:
	"""A Next Hire page to come back to; anything else is the Calendar."""
	if path and path.startswith(f"{APP_ROUTE}/") and "//" not in path and "\\" not in path:
		return path
	return f"{APP_ROUTE}/calendar"


def _connected(calendar) -> bool:
	return bool(calendar and calendar.enable and calendar.refresh_token)


def _configured(settings) -> bool:
	return bool(settings.enable and settings.client_id and _secret(settings))


def _secret(settings) -> str | None:
	return settings.get_password("client_secret", raise_exception=False)


def _back(result: str, path: str | None = None) -> None:
	path = _app_path(path)
	frappe.local.response["type"] = "redirect"
	frappe.local.response["location"] = f"{path}{'&' if '?' in path else '?'}google={result}"
