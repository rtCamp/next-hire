"""The candidate's interview emails, with an .ics. They are not a guest on the Google event, so they
never see the panel's addresses. Logged on the Job Applicant.
"""

from datetime import UTC, datetime
from zoneinfo import ZoneInfo

import frappe
from frappe import _
from frappe.email.doctype.email_account.email_account import EmailAccount
from frappe.utils import (
	escape_html,
	format_date,
	get_datetime,
	get_system_timezone,
	now_datetime,
	parse_addr,
)

from next_hire.utils import clock_time, interview_rounds, round_of
from next_hire.utils.constants import (
	BOOKING_LINK_TEMPLATE,
	CANDIDATE_INTERVIEW_TEMPLATE,
	EMAIL_TEMPLATE,
	EVENT,
	JOB_APPLICANT,
	JOB_OPENING,
)
from next_hire.utils.email import default_sender, send_template
from next_hire.utils.settings import get_settings

SCHEDULED = "scheduled"
RESCHEDULED = "rescheduled"
NEW_LINK = "new_link"
CANCELLED = "cancelled"
# A slot the candidate booked replaced a time HR scheduled.
REPLACED = "replaced"

# Next Hire Settings fields of the candidate's emails (Email Templates). An empty one
# sends no email.
INTERVIEW_TEMPLATE_FIELD = "candidate_interview_template"
BOOKING_LINK_TEMPLATE_FIELD = "booking_link_template"

# Default templates. The subject is plain text, so it uses the unescaped `*_text` values. It holds
# 140 characters.
INTERVIEW_SUBJECT = (
	"Your {{ round_text }} interview {{ status_text }}"
	'{% if kind in ["scheduled", "rescheduled"] %}: {{ when_text }}{% endif %}'
)
INTERVIEW_BODY = """<p>Hi {{ name }},</p>
{% if kind == "replaced" %}
<p>You booked a new time for your {{ round }} interview{% if job %} for {{ job }}{% endif %}. The earlier time, {{ when }}, no longer applies.</p>
<p>Your booking confirmation has the new time. The attached file removes the earlier time from your calendar.</p>
{% elif kind == "cancelled" %}
<p>Your {{ round }} interview{% if job %} for {{ job }}{% endif %} on {{ when }} is cancelled. We will be in touch about the next step.</p>
{% else %}
<p>Your {{ round }} interview{% if job %} for {{ job }}{% endif %} {{ status }}.</p>
<p><strong>When:</strong> {{ when }}</p>
{% if link %}<p><strong>Join:</strong> <a href="{{ link }}">{{ link }}</a></p>{% endif %}
<p>The attached file adds it to your calendar.</p>
{% endif %}
{% if note %}<p>{{ note }}</p>{% endif %}
"""
BOOKING_LINK_SUBJECT = "Pick a time for your {{ round_text }} interview"
BOOKING_LINK_BODY = """<p>Hi {{ name }},</p>
<p>Please pick a time for your {{ round }} interview{% if job %} for {{ job }}{% endif %}.</p>
<p><a href="{{ link }}">{{ link }}</a></p>
"""
DEFAULT_TEMPLATES = {
	INTERVIEW_TEMPLATE_FIELD: (CANDIDATE_INTERVIEW_TEMPLATE, INTERVIEW_SUBJECT, INTERVIEW_BODY),
	BOOKING_LINK_TEMPLATE_FIELD: (BOOKING_LINK_TEMPLATE, BOOKING_LINK_SUBJECT, BOOKING_LINK_BODY),
}


def email_candidate(doc, kind: str, event=None, note: str | None = None, slot=None) -> str | None:
	"""Email the candidate about their interview, with an .ics. `slot` is the time when it is not
	the interview's own. None without an address."""
	candidate = _candidate(doc)
	if not candidate:
		return None
	applicant, round_, job = candidate
	link = meeting_link(event)
	slot = slot or (doc.scheduled_on, doc.from_time, doc.to_time)
	status = {
		SCHEDULED: _("is scheduled"),
		RESCHEDULED: _("has moved"),
		NEW_LINK: _("has a new meeting link"),
		CANCELLED: _("is cancelled"),
		REPLACED: _("has a new time"),
	}[kind]
	context = {
		"kind": kind,
		**_values(
			link=link,
			status=status,
			name=applicant.applicant_name,
			round=round_,
			job=job,
			when=when_text(*slot),
		),
		"note": escape_html(note.strip()) if (note or "").strip() else None,
	}
	ics = calendar_file(
		doc, round_, job, link, slot, cancelled=kind in (CANCELLED, REPLACED), attendee=applicant.email_id
	)
	return _send(
		INTERVIEW_TEMPLATE_FIELD,
		context,
		applicant.email_id,
		doc.job_applicant,
		attachments=[{"fname": "interview.ics", "fcontent": ics}],
	)


def email_replaced(doc, starts_on, ends_on) -> str | None:
	start, end = get_datetime(starts_on), get_datetime(ends_on or starts_on)
	return email_candidate(doc, REPLACED, slot=(start.date(), start.time(), end.time()))


def email_booking_link(doc, link: str) -> str | None:
	"""Email the candidate the round's booking link again. The caller checks permission."""
	if not is_web_link(link):
		frappe.throw(_("The booking link must start with http:// or https://"))
	candidate = _candidate(doc)
	if not candidate:
		return None
	applicant, round_, job = candidate
	context = _values(link=link, name=applicant.applicant_name, round=round_, job=job)
	return _send(BOOKING_LINK_TEMPLATE_FIELD, context, applicant.email_id, doc.job_applicant)


def _candidate(doc) -> tuple | None:
	applicant = frappe.db.get_value(
		JOB_APPLICANT, doc.job_applicant, ["applicant_name", "email_id"], as_dict=True
	)
	if not applicant or not applicant.email_id:
		return None
	round_ = round_of(doc, interview_rounds([doc])) or doc.interview_type
	job = frappe.db.get_value(JOB_OPENING, doc.job_opening, "job_title") if doc.job_opening else None
	return applicant, round_, job


def template_of(field: str) -> str | None:
	"""The Email Template set in Next Hire Settings `field`, when it exists."""
	template = get_settings().get(field)
	return template if template and frappe.db.exists(EMAIL_TEMPLATE, template) else None


def _send(field: str, context: dict, email: str, applicant: str, attachments=None) -> str | None:
	"""Send the Email Template set in Next Hire Settings `field`, logged on the Job
	Applicant. Without one, nothing is sent. The caller checked the action."""
	template = template_of(field)
	if not template:
		return None
	return send_template(
		template,
		[email],
		context,
		JOB_APPLICANT,
		applicant,
		check_permission=False,
		attachments=attachments,
	)


def _values(link: str | None = None, **values) -> dict:
	"""The template's values: HTML-escaped for the body (Frappe's Jinja does not escape,
	and the candidate's name comes from the public apply form), and unescaped as
	`<key>_text` for the plain-text subject. A link that is not http(s) is left out,
	so it can never run as code in the email."""
	out = {}
	for key, value in values.items():
		out[key] = escape_html(value) if value else value
		out[f"{key}_text"] = " ".join(str(value).split()) if value else value
	out["link"] = escape_html(link) if is_web_link(link) else None
	return out


def default_template(field: str) -> dict:
	"""The Email Template install and the patch make for a Next Hire Settings field."""
	name, subject, body = DEFAULT_TEMPLATES[field]
	return {"name": name, "subject": subject, "use_html": 1, "response_html": body}


def is_web_link(link: str | None) -> bool:
	return bool(link) and link.strip().lower().startswith(("http://", "https://"))


def meeting_link(event) -> str | None:
	"""How to join the interview: the Event's Google Meet, its Zoom, else the pasted link."""
	if not event:
		return None
	values = (
		frappe.db.get_value(EVENT, event.name, ["google_meet_link", "location"], as_dict=True)
		or frappe._dict()
	)
	zoom = event.get("custom_meet_link")
	location = values.location or ""
	return values.google_meet_link or zoom or (location if is_web_link(location) else None)


def calendar_file(
	doc,
	round_: str,
	job: str | None,
	link: str | None,
	slot,
	cancelled: bool = False,
	attendee: str | None = None,
) -> str:
	"""An .ics file with the interview alone: its time (`slot`: day, from, to) in UTC,
	its title and how to join. The same UID each time, so a calendar app replaces the
	old time with the new one. A cancel is METHOD:CANCEL with the ORGANIZER and the
	`attendee` RFC 5546 asks for, so Gmail and Outlook remove the event."""
	day, from_time, to_time = slot
	start = _utc(day, from_time)
	end = _utc(day, to_time)
	summary = _("{0} interview").format(round_) + (f" · {job}" if job else "")
	lines = [
		"BEGIN:VCALENDAR",
		"VERSION:2.0",
		"PRODID:-//Next Hire//Interview//EN",
		f"METHOD:{'CANCEL' if cancelled else 'PUBLISH'}",
		"BEGIN:VEVENT",
		f"UID:{doc.name}@{frappe.local.site}",
		# Newer copies win in calendar apps.
		f"SEQUENCE:{int(now_datetime().timestamp())}",
		f"DTSTAMP:{_stamp(datetime.now(UTC))}",
		f"DTSTART:{_stamp(start)}",
		f"DTEND:{_stamp(end)}",
		f"SUMMARY:{_escape(summary)}",
		f"STATUS:{'CANCELLED' if cancelled else 'CONFIRMED'}",
	]
	if cancelled:
		if organizer := _organizer():
			lines.append(f"ORGANIZER:mailto:{organizer}")
		if attendee:
			lines.append(f"ATTENDEE:mailto:{attendee}")
	if link:
		lines += [f"LOCATION:{_escape(link)}", f"URL:{_escape(link)}"]
	lines += ["END:VEVENT", "END:VCALENDAR"]
	return "\r\n".join(lines) + "\r\n"


def _organizer() -> str | None:
	"""The address the candidate's email goes out from."""
	if sender := default_sender():
		return parse_addr(sender)[1]
	account = EmailAccount.find_default_outgoing()
	return account.email_id if account else None


def when_text(day, from_time=None, to_time=None) -> str:
	"""'Mon, 30 Nov 2026, 10:00 to 11:00 (Asia/Kolkata)', or the day alone without times."""
	date = format_date(day, "EEE, d MMM yyyy")
	if not (from_time and to_time):
		return date
	return _("{0}, {1} to {2} ({3})").format(
		date, clock_time(from_time), clock_time(to_time), get_system_timezone()
	)


def _utc(day, time) -> datetime:
	local = get_datetime(f"{day} {time}").replace(tzinfo=ZoneInfo(get_system_timezone()))
	return local.astimezone(UTC)


def _stamp(value: datetime) -> str:
	return value.strftime("%Y%m%dT%H%M%SZ")


def _escape(text: str) -> str:
	return text.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n")
