"""Cancel an interview, from the Calendar or when its candidate is rejected, undo a cancel, and email the panel what Google does not"""

import frappe
from frappe import _
from frappe.utils import escape_html, now_datetime

from next_hire.utils import interview_ended
from next_hire.utils.constants import (
	INTERVIEW,
	INTERVIEW_CANCELLED,
	INTERVIEW_UNDECIDED,
	JOB_APPLICANT,
	JOB_APPLICANT_REJECTED,
	USER,
)
from next_hire.utils.email import can_send_email, default_sender
from next_hire.utils.feedback import candidate_url
from next_hire.utils.integrations.calendar_push import delete_event
from next_hire.utils.integrations.invite_replies import interview_event
from next_hire.utils.interview_email import is_web_link, when_text


def cancel(doc, reason: str) -> None:
	"""Set the interview Cancelled through a save, so its permission check and other apps'
	hooks run, as for any change HR makes on the Calendar. The panel is emailed unless Google
	cancelled its invite, which emails them already."""
	doc.status = INTERVIEW_CANCELLED
	doc.save()
	in_google = _close(doc, reason)
	if not in_google and doc.scheduled_on and not interview_ended(doc, now_datetime()) and can_send_email():
		_email_panel(doc, _("Interview cancelled: {0}"), _("The {0} interview with {1} on {2} is cancelled."))


def email_restored(doc) -> None:
	"""Tell the panel an interview whose cancel was undone is back on, as the cancel told them."""
	if doc.scheduled_on and not interview_ended(doc, now_datetime()) and can_send_email():
		_email_panel(doc, _("Interview back on: {0}"), _("The {0} interview with {1} on {2} is back on."))


def email_scheduled(doc, link: str | None, users: list[str] | None = None) -> None:
	"""Tell the panel, or only `users` (members just added), about an interview Google sends no invite for."""
	if can_send_email():
		_email_panel(
			doc,
			_("Interview scheduled: {0}"),
			_("You are on the panel of the {0} interview with {1} on {2}."),
			users=users,
			link=link,
		)


def email_moved(doc, users: list[str], before: str, link: str | None, note: str | None = None) -> None:
	"""Tell `users` on the panel the interview moved from `before`, when Google sends no update."""
	if can_send_email():
		_email_panel(
			doc,
			_("Interview rescheduled: {0}"),
			# `before` holds no braces: the panel email formats the message again.
			_("The {0} interview with {1} has moved to {2}.") + " " + _("It was on {0}.").format(before),
			users=users,
			link=link,
			note=note,
		)


def email_new_link(doc, users: list[str], link: str | None, note: str | None = None) -> None:
	"""Tell `users` on the panel the interview's meeting link changed, when Google sends no update."""
	if can_send_email():
		_email_panel(
			doc,
			_("New meeting link: {0}"),
			_("The {0} interview with {1} on {2} has a new meeting link."),
			users=users,
			link=link,
			note=note,
		)


def cancel_on_rejection(doc) -> None:
	"""Job Applicant `on_update`: when the status becomes Rejected, cancel the candidate's
	open interviews. It runs for whoever rejects (Desk, the board or the Reject dialog),
	so it does not need write on Interview: the rejection is the permitted change.

	Only the status is written (`db_set`): a save would run the Interview's own checks
	and other apps' save hooks, and one of them failing (a designation changed since the
	interview was made) must not stop the rejection."""
	if doc.status != JOB_APPLICANT_REJECTED or not doc.has_value_changed("status"):
		return
	names = frappe.get_all(
		INTERVIEW,
		filters={"job_applicant": doc.name, "docstatus": 0, "status": ["in", INTERVIEW_UNDECIDED]},
		pluck="name",
	)
	if not names:
		return
	reason = doc.get("custom_nh_rejection_reason")
	reason = _("Candidate rejected ({0})").format(reason) if reason else _("Candidate rejected")
	now = now_datetime()
	can_email = can_send_email()
	for name in names:
		interview = frappe.get_doc(INTERVIEW, name)
		interview.db_set("status", INTERVIEW_CANCELLED)
		in_google = _close(interview, reason)
		if can_email and not in_google and interview.scheduled_on and not interview_ended(interview, now):
			_email_panel(
				interview,
				_("Interview cancelled: {0}"),
				_(
					"The {0} interview with {1} on {2} is cancelled. The candidate is no longer in the hiring process."
				),
				doc.applicant_name,
			)


def _close(doc, reason: str) -> bool:
	"""Note the reason and delete the calendar Event. True when Google cancelled its invite."""
	doc.add_comment("Info", _("Cancelled. Reason: {0}").format(reason))
	name = interview_event(doc.name)
	return bool(name and delete_event(name))


def _email_panel(
	doc,
	subject: str,
	message: str,
	applicant_name: str | None = None,
	users: list[str] | None = None,
	link: str | None = None,
	note: str | None = None,
) -> None:
	"""Email the panel, or `users`, `message` formatted with the interview type, the candidate and
	the time, then how to join, `note` and a link to the candidate's interviews. A cancel's reason
	stays on the interview."""
	users = users or [row.interviewer for row in doc.interview_details if row.interviewer]
	recipients = [
		email
		for email in frappe.get_all(
			USER, filters={"name": ["in", users or [""]], "enabled": 1}, pluck="email"
		)
		if email
	]
	if not recipients:
		return
	name = applicant_name or frappe.db.get_value(JOB_APPLICANT, doc.job_applicant, "applicant_name")
	name = name or doc.job_applicant
	when = when_text(doc.scheduled_on, doc.from_time, doc.to_time)
	message = message.format(escape_html(doc.interview_type), escape_html(name), when)
	if is_web_link(link):
		link = escape_html(link.strip())
		message += "<br><br>" + _("Join: {0}").format(f'<a href="{link}">{link}</a>')
	if (note or "").strip():
		message += "<br><br>" + escape_html(note.strip())
	url = escape_html(candidate_url(doc.job_applicant, tab="interview"))
	message += f'<br><br><a href="{url}">{_("Open in Next Hire")}</a>'
	frappe.sendmail(
		recipients=recipients,
		sender=default_sender(),
		subject=subject.format(doc.interview_type),
		message=message,
		reference_doctype=INTERVIEW,
		reference_name=doc.name,
	)
