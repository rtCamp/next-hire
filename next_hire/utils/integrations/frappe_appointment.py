"""Optional frappe_appointment integration: booking pages and Zoom.

Zoom is kept without the Zoom provider, because that provider moves and deletes meetings through an
Appointment Group, which an interview does not have.
"""

import json
from urllib.parse import parse_qs, unquote, urlencode, urlsplit, urlunsplit

import frappe
from cryptography.fernet import Fernet, InvalidToken
from frappe import _
from frappe.utils import get_datetime, get_system_timezone, get_time, get_url, getdate
from frappe.utils.password import encrypt, get_encryption_key

from next_hire.utils.constants import (
	APP_ROUTE,
	APPOINTMENT_GROUP,
	APPOINTMENT_GROUP_MEMBER,
	APPOINTMENT_SETTINGS,
	BOOKING_FIELDS,
	BOOKING_PAGE_ROUTE,
	EVENT,
	FRAPPE_APPOINTMENT,
	GOOGLE_CALENDAR,
	INTERVIEW,
	INTERVIEW_TYPE,
	INTERVIEW_UNDECIDED,
	SCHEDULER_LINK,
	USER_APPOINTMENT_AVAILABILITY,
)
from next_hire.utils.integrations.calendar_push import delete_event

# The doctypes Next Hire shows when frappe_appointment is installed.
BOOKING_DOCTYPES = (APPOINTMENT_GROUP, USER_APPOINTMENT_AVAILABILITY)
# frappe_appointment's meeting providers, as Next Hire's meeting types.
PROVIDER_TYPES = {"Google Meet": "google_meet", "Zoom": "zoom", "Custom": "link"}
# Event fields frappe_appointment adds that Next Hire reads.
EVENT_FIELDS = (
	"custom_meeting_provider",
	"custom_meet_link",
	"custom_appointment_group",
	"custom_user_calendar",
)
# Rolls back a failed booking link without touching the booking itself.
LINK_SAVEPOINT = "next_hire_link_booking"
MAX_BOOKING_PAGES = 200
# The booking link's query key that proves which Interview a booking is for.
BOOKING_TOKEN = "interview_token"
# The token's claim starts so, so no other token encrypted with the site's key passes.
BOOKING_TOKEN_PREFIX = "nh-interview:"
BOOKING_TOKEN_TTL = 90 * 24 * 60 * 60
# The provider that makes frappe_appointment's Google push add a Meet to the Event.
GOOGLE_MEET_PROVIDER = "Google Meet"


def installed() -> bool:
	return FRAPPE_APPOINTMENT in frappe.get_installed_apps()


def app_doctypes() -> tuple[str, ...]:
	return BOOKING_DOCTYPES if installed() else ()


def booking_page_url(group: str) -> str:
	return without_default_port(get_url(f"{BOOKING_PAGE_ROUTE}{group}"))


def without_default_port(url: str) -> str:
	"""The URL without ":80" on http or ":443" on https. A site without `host_name`
	gets the web server port in `get_url()`, and a candidate's link should not show it."""
	parts = urlsplit(url)
	if (parts.scheme, parts.port) in (("http", 80), ("https", 443)):
		return urlunsplit(parts._replace(netloc=parts.hostname or ""))
	return url


def group_of(link: str | None) -> str | None:
	"""The Appointment Group a booking page link points to, when it exists."""
	if not link or BOOKING_PAGE_ROUTE not in link:
		return None
	name = unquote(urlsplit(link).path.split(BOOKING_PAGE_ROUTE, 1)[-1].strip("/"))
	return name if name and frappe.db.exists(APPOINTMENT_GROUP, name) else None


def panel_check(interviewers: list[str], group: str) -> dict:
	"""How an Interview Type's panel differs from the members of its booking page. A
	booking invites only the group's members, and free times count only its mandatory
	members, so the two lists should hold the same people:

	- `not_in_group`: on the panel, not in the group: they get no invite to a booking.
	- `not_mandatory`: on the panel and in the group, not mandatory: their calendar is
	  not checked for free times.
	- `not_on_panel`: in the group, not on the panel: invited, but owe no feedback.

	The caller checks that the user may read `group` (`group_of` finds it from a link)."""
	members = frappe.get_all(
		APPOINTMENT_GROUP_MEMBER,
		filters={"parent": group, "parenttype": APPOINTMENT_GROUP},
		fields=["user", "is_mandatory"],
	)
	in_group = {row.user for row in members if row.user}
	mandatory = {row.user for row in members if row.user and row.is_mandatory}
	panel = {user for user in interviewers if user}
	return {
		"group": group,
		"not_in_group": sorted(panel - in_group),
		"not_mandatory": sorted((panel & in_group) - mandatory),
		"not_on_panel": sorted(in_group - panel),
	}


def booking_page_options(current: str | None) -> list[str]:
	"""The links of the booking pages the user can read, for Interview Type's Scheduler
	Link. A current link to another tool (Calendly, say) stays as the first choice."""
	urls = [
		booking_page_url(name)
		for name in frappe.get_list(
			APPOINTMENT_GROUP, pluck="name", order_by="name asc", limit=MAX_BOOKING_PAGES
		)
	]
	if not current:
		return urls
	# A saved link may encode the name ("assignment-%7C-python-interview") or carry the
	# default port: it is the same page, kept as saved so the choice shows once.
	saved = unquote(without_default_port(current))
	same = next((url for url in urls if unquote(url) == saved), None)
	if same:
		return [current if url == same else url for url in urls]
	return [current, *urls]


def meeting_type(provider: str | None) -> str | None:
	return PROVIDER_TYPES.get(provider or "")


def is_booked(event) -> bool:
	"""An Event frappe_appointment made from a booking page (an Appointment Group or a
	user's own page). It moves and cancels its Zoom meeting and sends its own emails."""
	return bool(installed() and (event.get("custom_appointment_group") or event.get("custom_user_calendar")))


def refuse_closed_booking(doc) -> None:
	"""Event `before_insert`: refuse a booking from an interview's link once the interview is
	cancelled or decided, so the guest sees why and no one's time is held. A booking without a
	valid token is not Next Hire's and is left alone."""
	if not is_booked(doc):
		return
	interview = _token_interview(doc)
	if not interview or _undecided(interview):
		return
	# frappe_appointment made the booking's Zoom meeting before this hook.
	if doc.get("custom_meeting_provider") == "Zoom" and doc.get("custom_meet_data"):
		calendar = frappe.db.get_value(APPOINTMENT_GROUP, doc.custom_appointment_group, "event_creator")
		_delete_zoom(calendar, _zoom_id(doc))
	frappe.throw(_("This interview is no longer open for booking. Please contact the hiring team."))


def link_booking(doc) -> None:
	"""Tie a booked Event to its Interview and copy its time. Other Events of the Interview are
	deleted, and the candidate is emailed when HR had scheduled one.

	The Event's link fields come from whoever saves it, so they prove nothing: the Event moves
	its Interview only when Next Hire linked the two before this save, or when the booking
	carries the booking link's `interview_token`. An unproven link is removed. Runs as Guest,
	so the Interview is saved without permission checks. A failure is logged, never raised, so
	the booking stands.
	"""
	if not is_booked(doc):
		return
	linked = _linked_before(doc)
	interview = linked or _token_interview(doc)
	if not interview:
		_drop_unproven_link(doc)
		return
	if not _undecided(interview):
		return
	frappe.db.savepoint(LINK_SAVEPOINT)
	replaced = []
	try:
		_set_interview_time(interview, doc)
		if not linked:
			doc.db_set(
				{"reference_doctype": INTERVIEW, "reference_docname": interview}, update_modified=False
			)
			replaced = _drop_other_events(interview, doc.name)
	except Exception:
		frappe.db.rollback(save_point=LINK_SAVEPOINT)
		frappe.clear_last_message()
		frappe.log_error(f"Next Hire could not link booked Event {doc.name} to Interview {interview}")
		return
	for event in replaced:
		_email_replaced(interview, event)


def booking_link(link: str, interview: str) -> str:
	"""A booking page link with the interview's `interview_token`. frappe_appointment passes the
	page's query to the new Event as `event_info`, where `link_booking` reads it."""
	parts = urlsplit(link)
	if BOOKING_PAGE_ROUTE not in parts.path or BOOKING_TOKEN in parse_qs(parts.query):
		return link
	token = encrypt(f"{BOOKING_TOKEN_PREFIX}{interview}")
	query = "&".join(filter(None, [parts.query, urlencode({BOOKING_TOKEN: token})]))
	return urlunsplit(parts._replace(query=query))


def add_event_links(doc) -> None:
	"""Event `before_insert`: runs after frappe_appointment's, before its Google push in `before_save`."""
	from next_hire.utils.feedback import event_links

	if not is_booked(doc) or f"{APP_ROUTE}/candidates/" in (doc.description or ""):
		return
	if (interview := _token_interview(doc)) and (links := event_links(interview)):
		doc.description = "\n".join(filter(None, (links, doc.description)))


def _linked_before(doc) -> str | None:
	"""The Interview Next Hire linked this booked Event to before this save, when the save keeps it."""
	before = doc.get_doc_before_save()
	if not before or not is_booked(before) or before.get("reference_doctype") != INTERVIEW:
		return None
	interview = before.get("reference_docname")
	if doc.get("reference_doctype") == INTERVIEW and doc.get("reference_docname") == interview:
		return interview
	return None


def _drop_unproven_link(doc) -> None:
	"""Remove an Interview link the saver set, so a later save does not take it as Next Hire's."""
	if doc.get("reference_doctype") == INTERVIEW:
		doc.db_set({"reference_doctype": None, "reference_docname": None}, update_modified=False)


def _undecided(interview: str) -> bool:
	values = frappe.db.get_value(INTERVIEW, interview, ["docstatus", "status"], as_dict=True)
	return bool(values and values.docstatus == 0 and values.status in INTERVIEW_UNDECIDED)


def _token_interview(event) -> str | None:
	"""The Interview the booking's `interview_token` names, when the token is the site's, less
	than BOOKING_TOKEN_TTL old, and the booking page is the one the Interview Type sends."""
	info = getattr(event, "event_info", None)
	token = info.get(BOOKING_TOKEN) if isinstance(info, dict) else None
	if not token or not isinstance(token, str):
		return None
	try:
		claim = Fernet(get_encryption_key()).decrypt(token, ttl=BOOKING_TOKEN_TTL).decode()
	except InvalidToken:
		return None
	# Another installed app may issue the bare name; Next Hire's own links carry the prefix. The
	# group match below binds both.
	interview = claim.removeprefix(BOOKING_TOKEN_PREFIX)
	group = event.get("custom_appointment_group")
	if group and group == _booking_group(interview):
		return interview
	return None


def _booking_group(interview: str) -> str | None:
	"""The Appointment Group of the booking link the Interview's type sends."""
	interview_type = frappe.db.get_value(INTERVIEW, interview, "interview_type")
	if not interview_type:
		return None
	return group_of(frappe.db.get_value(INTERVIEW_TYPE, interview_type, SCHEDULER_LINK))


def _drop_other_events(interview: str, keep: str) -> list:
	"""Delete the Interview's other Events: Google emails the guests their cancel
	(`delete_event`; frappe_appointment deletes its Zoom meeting), and the booked Event is the one left.
	Returns the ones HR scheduled (not booked), with their times."""
	meta = frappe.get_meta(EVENT)
	events = frappe.get_all(
		EVENT,
		filters={"reference_doctype": INTERVIEW, "reference_docname": interview, "name": ["!=", keep]},
		fields=[
			"name",
			"starts_on",
			"ends_on",
			*(field for field in BOOKING_FIELDS if meta.has_field(field)),
		],
	)
	for event in events:
		delete_event(event.name)
	return [event for event in events if not is_booked(event)]


def _email_replaced(interview: str, event) -> None:
	"""Tell the candidate a time HR scheduled no longer applies. Never fails the booking."""
	from next_hire.utils import interview_email

	try:
		interview_email.email_replaced(frappe.get_doc(INTERVIEW, interview), event.starts_on, event.ends_on)
	except Exception:
		frappe.clear_last_message()
		frappe.log_error(
			f"Next Hire could not email the candidate of Interview {interview} the replaced time"
		)


def _set_interview_time(interview: str, event) -> None:
	doc = frappe.get_doc(INTERVIEW, interview)
	if doc.docstatus != 0:
		return
	start = get_datetime(event.starts_on)
	end = get_datetime(event.ends_on or event.starts_on)
	if (
		doc.scheduled_on
		and doc.from_time
		and doc.to_time
		and getdate(doc.scheduled_on) == start.date()
		and get_time(doc.from_time) == start.time()
		and get_time(doc.to_time) == end.time()
	):
		return
	doc.update({"scheduled_on": start.date(), "from_time": start.time(), "to_time": end.time()})
	doc.flags.ignore_permissions = True
	doc.save()


def link_existing_bookings() -> int:
	"""Link the Events booked before this integration to their Interviews, after each migrate. The
	Interview's times are left: HR may have moved it since. Returns how many it linked."""
	if not installed():
		return 0
	rows = frappe.get_all(
		"Event DocType Link",
		filters={"parenttype": EVENT, "reference_doctype": INTERVIEW},
		fields=["parent", "reference_docname"],
	)
	events = {
		row.name: row
		for row in frappe.get_all(
			EVENT,
			filters={"name": ["in", list({row.parent for row in rows}) or [""]]},
			fields=["name", "creation", "reference_doctype", *EVENT_FIELDS],
		)
	}
	linked_already = set(
		frappe.get_all(
			EVENT,
			filters={
				"reference_doctype": INTERVIEW,
				"reference_docname": ["in", list({row.reference_docname for row in rows}) or [""]],
			},
			pluck="reference_docname",
		)
	)
	newest: dict[str, frappe._dict] = {}
	for row in rows:
		event = events.get(row.parent)
		if not event or not (event.custom_appointment_group or event.custom_user_calendar):
			continue
		if row.reference_docname in linked_already:
			continue
		if row.reference_docname not in newest or event.creation > newest[row.reference_docname].creation:
			newest[row.reference_docname] = event
	linked = 0
	for interview, event in newest.items():
		try:
			if frappe.db.exists(INTERVIEW, interview):
				frappe.db.set_value(
					EVENT,
					event.name,
					{"reference_doctype": INTERVIEW, "reference_docname": interview},
					update_modified=False,
				)
				linked += 1
		except Exception:
			frappe.log_error(f"Next Hire could not link booked Event {event.name} to Interview {interview}")
	return linked


def zoom_ready(calendar: str | None) -> bool:
	"""frappe_appointment can make a Zoom meeting with this Google Calendar: Zoom is on in
	its Appointment Settings and the calendar has a Zoom user email."""
	if not (calendar and installed()):
		return False
	if not frappe.db.get_single_value(APPOINTMENT_SETTINGS, "enable_zoom"):
		return False
	return bool(frappe.db.get_value(GOOGLE_CALENDAR, calendar, "custom_zoom_user_email"))


def create_zoom(event, calendar: str) -> None:
	"""Make the Event's Zoom meeting with frappe_appointment and keep it on the Event. The meeting is made before the Event is saved (its link goes in the
	invite), so a rolled back request deletes it again."""
	from frappe_appointment.helpers.zoom import create_meeting

	link, data = create_meeting(
		calendar,
		event.subject,
		event.starts_on,
		_minutes(event),
		event.description,
		timezone=get_system_timezone(),
	)
	event.custom_meet_link = link
	event.custom_meet_data = json.dumps(data, indent=4)
	meeting = data.get("id")
	frappe.db.after_rollback.add(lambda: _delete_zoom(calendar, meeting))


def move_zoom(event) -> None:
	"""Move the Event's Zoom meeting to its time. Zoom is not in the transaction: a rolled
	back request moves the meeting back to the time the Event keeps."""
	calendar, meeting = event.google_calendar, _zoom_id(event)
	before = frappe.db.get_value(
		EVENT, event.name, ["subject", "starts_on", "ends_on", "description"], as_dict=True
	)
	_update_zoom(calendar, meeting, event)
	if before:
		frappe.db.after_rollback.add(lambda: _restore_zoom(calendar, meeting, before))


def _update_zoom(calendar: str, meeting, event) -> None:
	from frappe_appointment.helpers.zoom import update_meeting

	update_meeting(
		calendar,
		meeting,
		event.subject,
		event.starts_on,
		_minutes(event),
		event.description,
		timezone=get_system_timezone(),
	)


def _restore_zoom(calendar: str, meeting, before) -> None:
	"""After rollback: the meeting back at its old time. A failure is logged."""
	try:
		_update_zoom(calendar, meeting, before)
	except Exception:
		frappe.log_error(f"Next Hire could not move Zoom meeting {meeting} back")


def drop_zoom(event) -> None:
	"""Take the Zoom meeting Next Hire made off an interview's Event (also the Event hook
	on delete), and delete it once the change is committed. A booked Event's meeting is
	frappe_appointment's own."""
	if event.get("reference_doctype") != INTERVIEW or not has_zoom(event):
		return
	if event.get("custom_meeting_provider") == "Zoom" or not event.get("google_calendar"):
		return
	calendar, meeting, name = event.google_calendar, _zoom_id(event), event.name
	event.custom_meet_link = None
	event.custom_meet_data = None
	frappe.db.after_commit.add(lambda: _delete_dropped_zoom(name, calendar, meeting))


def _delete_dropped_zoom(event: str, calendar: str, meeting) -> None:
	"""After commit: delete the meeting unless the Event still holds it, which happens when
	a savepoint undid its delete or change (a rejection whose email failed)."""
	data = frappe.db.get_value(EVENT, event, "custom_meet_data") if event else None
	if data and json.loads(data).get("id") == meeting:
		return
	_delete_zoom(calendar, meeting)


def _delete_zoom(calendar: str, meeting) -> None:
	"""Delete a Zoom meeting. A failure is logged: the Event change still stands."""
	from frappe_appointment.helpers.zoom import delete_meeting

	try:
		delete_meeting(calendar, meeting)
	except Exception:
		frappe.log_error(f"Next Hire could not delete Zoom meeting {meeting}")


def has_zoom(event) -> bool:
	"""The Event has a Zoom meeting Next Hire made."""
	return bool(installed() and not is_booked(event) and event.get("custom_meet_data"))


def _zoom_id(event):
	return json.loads(event.custom_meet_data).get("id")


def _minutes(event) -> int:
	return int((get_datetime(event.ends_on) - get_datetime(event.starts_on)).total_seconds() // 60)
