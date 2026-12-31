"""The user's Google Calendar, through Frappe's Google integration. Uses its own callback: Frappe's
returns the user to Desk, and another app may override it.
"""

from urllib.parse import urlencode, urlsplit

import frappe
import requests
from frappe import _
from frappe.integrations.google_oauth import GoogleOAuth
from frappe.utils import get_url, now_datetime

from next_hire.utils.constants import APP_ROUTE, GOOGLE_CALENDAR, USER
from next_hire.utils.integrations.frappe_appointment import without_default_port

GOOGLE_SETTINGS = "Google Settings"
AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
SCOPES = "https://www.googleapis.com/auth/calendar"
CALLBACK = "next_hire.api.integrations.google_callback"
# Google's alias for the signed-in account's main calendar, older records saved it. Records now save the user's email, as Desk do.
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
@frappe.read_only()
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
			"needs_reauthorization": _needs_reauthorization(calendar),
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
		# Reauthorize only renews the token: what syncs stays as the user set it.
		if not _connected(calendar):
			doc.update({"enable": 1, "push_to_google_calendar": 1, "pull_from_google_calendar": 1})
		if doc.google_calendar_id in (None, "", PRIMARY):
			doc.google_calendar_id = calendar_id(user)
		# The record is the user's own (`user`), but Desk User may only write it as its
		# owner, and an administrator may have made it for them.
		doc.save(ignore_permissions=True)
		# Frappe Appointment's save marks any record with a token authorized; only a finished
		# sign-in (`google_callback`) may.
		if calendar.get(APPOINTMENT_AUTHORIZED) == 0:
			doc.db_set(APPOINTMENT_AUTHORIZED, 0, update_modified=False)
	else:
		full_name = frappe.db.get_value(USER, user, "full_name") or user
		doc = frappe.get_doc(
			{
				"doctype": GOOGLE_CALENDAR,
				"user": user,
				# Unique: it names the record, and two people may share a name.
				"calendar_name": _("{0}'s calendar ({1})").format(full_name, user),
				"google_calendar_id": calendar_id(user),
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
		# Only the error: the answer may hold a live access token.
		frappe.log_error(
			title="Next Hire: Google gave no refresh token",
			message=f"{answer.get('error')}: {answer.get('error_description')}",
		)
		return _back("failed", back_to)
	doc = frappe.get_doc(GOOGLE_CALENDAR, pending["calendar"])
	# Saved, not set_value: a save keeps the Password field encrypted.
	doc.refresh_token = answer["refresh_token"]
	if doc.meta.has_field(APPOINTMENT_AUTHORIZED):
		doc.set(APPOINTMENT_AUTHORIZED, 1)
	# The state is bound to the session user and to their own calendar, made in `connect_google_calendar`.
	doc.save(ignore_permissions=True)
	# A GET request is not committed by Frappe; the token must stay.
	frappe.db.commit()  # nosemgrep: frappe-semgrep-rules.rules.frappe-manual-commit
	return _back("connected", back_to)


@frappe.whitelist(methods=["POST"])
def update_google_calendar(pull: bool, push: bool) -> None:
	"""What the user's Google Calendar syncs: Google events into Next Hire (`pull`, so
	they count as busy) and interviews out to Google (`push`, with their invites)."""
	doc = frappe.get_doc(GOOGLE_CALENDAR, _my_calendar_name())
	doc.pull_from_google_calendar = 1 if pull else 0
	doc.push_to_google_calendar = 1 if push else 0
	# The user's own record, as in `connect_google_calendar`.
	doc.save(ignore_permissions=True)


@frappe.whitelist(methods=["POST"])
def sync_google_calendar() -> None:
	"""Bring the user's Google events in now, as Frappe's hourly sync does."""
	from frappe.integrations.doctype.google_calendar.google_calendar import (
		sync_events_from_google_calendar,
	)
	from google.auth.exceptions import RefreshError

	name = _my_calendar_name()
	try:
		sync_events_from_google_calendar(name)
		frappe.defaults.set_user_default(SYNCED_AT, str(now_datetime()))
	except RefreshError:
		frappe.log_error(title="Next Hire: Google Calendar sync failed")
		frappe.throw(
			_("Google no longer accepts your sign-in. Connect your Google Calendar again."),
			title=_("Sync failed"),
		)
	except Exception as error:
		frappe.log_error(title="Next Hire: Google Calendar sync failed")
		# Frappe throws inside `except HttpError`, so Google's reason is on the context.
		reason = getattr(error.__context__, "reason", None)
		frappe.throw(
			_("Google refused the sync: {0}").format(reason)
			if reason
			else _(
				"Next Hire reached Google, but saving your Google events failed. The details are in the Error Log in Desk."
			),
			title=_("Sync failed"),
		)


@frappe.whitelist(methods=["POST"])
def disconnect_google_calendar() -> None:
	"""Turn the user's Google Calendar off. The record stays, so connecting again needs one sign-in."""
	calendar = _my_calendar()
	if not calendar:
		return
	doc = frappe.get_doc(GOOGLE_CALENDAR, calendar.name)
	# Frappe's push and pull check these, not `enable`. Connect turns them on again.
	doc.update({"enable": 0, "push_to_google_calendar": 0, "pull_from_google_calendar": 0})
	# The user's own record, as in `connect_google_calendar`.
	doc.save(ignore_permissions=True)


def calendar_id(user: str) -> str:
	"""The user's main Google calendar, by its ID: their email."""
	return frappe.db.get_value(USER, user, "email") or user


def redirect_uri(origin: str | None = None) -> str:
	"""The OAuth redirect URI: the site's address, or a localhost origin in developer mode (Google
	allows http only there)."""
	return f"{_base_url(origin)}/api/method/{CALLBACK}"


def _base_url(origin: str | None) -> str:
	site = without_default_port(get_url().rstrip("/"))
	if not origin:
		return site
	parts = urlsplit(origin)
	if parts.path.strip("/") or parts.query or parts.fragment:
		return site
	origin = without_default_port(origin.rstrip("/"))
	if origin == site:
		return site
	if frappe.conf.developer_mode and parts.scheme in ("http", "https") and parts.hostname in LOCAL_HOSTS:
		return origin
	return site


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
	fields = [
		"name",
		"calendar_name",
		"enable",
		"refresh_token",
		"google_calendar_id",
		"pull_from_google_calendar",
		"push_to_google_calendar",
	]
	if frappe.get_meta(GOOGLE_CALENDAR).has_field(APPOINTMENT_AUTHORIZED):
		fields.append(APPOINTMENT_AUTHORIZED)
	rows = frappe.get_all(
		GOOGLE_CALENDAR,
		fields=fields,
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


def _needs_reauthorization(calendar) -> bool:
	"""Frappe Appointment's daily check found the sign-in no longer works."""
	return _connected(calendar) and calendar.get(APPOINTMENT_AUTHORIZED) == 0


def _configured(settings) -> bool:
	return bool(settings.enable and settings.client_id and _secret(settings))


def _secret(settings) -> str | None:
	return settings.get_password("client_secret", raise_exception=False)


def _back(result: str, path: str | None = None) -> None:
	path = _app_path(path)
	frappe.local.response["type"] = "redirect"
	frappe.local.response["location"] = f"{path}{'&' if '?' in path else '?'}google={result}"
