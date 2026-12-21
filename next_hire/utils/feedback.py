"""Interview feedback emails: the alert to the candidate's owner and the reminder to the panel.

Feedback alert (Next Hire Settings' Feedback Alerts): when the last interviewer of the
panel submits feedback, the candidate's owner (their first assignee, else the job's
hiring managers) gets one email with each interviewer's recommendation, asking them to
decide the interview (Cleared or Rejected). It links to the candidate in Next Hire. It is a plain email, not an in-app notification:
Next Hire has no notifications yet.

Feedback reminder (HR Settings' Send Interview Feedback Reminder): every hour, the
interviewers of a Pending interview that ended at least REMIND_AFTER ago, and who have
not submitted, get HR Settings' feedback reminder template, at most once a day each.
HRMS's own daily reminder covers only Under Review interviews, and nothing sets that
status by itself, so Next Hire reminds the Pending ones and leaves Under Review to HRMS.
The template gets the candidate, the job and two links (`reminder_context`), and each
reminder is a Communication on the interview, which the Candidate page lists.
"""

from datetime import timedelta
from urllib.parse import quote, urlencode

import frappe
from frappe import _
from frappe.utils import cint, escape_html, formatdate, get_url, getdate, now_datetime

from next_hire.utils import (
	first_assignee,
	interview_ended,
	interview_panels,
	interview_rounds,
	reminded_recently,
	round_of,
	submitted_feedback,
)
from next_hire.utils.constants import (
	APP_ROUTE,
	COMMENT,
	COMMENT_INFO,
	HIRING_MANAGERS_FIELD,
	HR_SETTINGS,
	INTERVIEW,
	INTERVIEW_CANCELLED,
	INTERVIEW_CLEARED,
	INTERVIEW_DETAIL,
	INTERVIEW_FEEDBACK,
	INTERVIEW_PENDING,
	INTERVIEW_REJECTED,
	JOB_APPLICANT,
	JOB_HIRING_MANAGER,
	JOB_OPENING,
	USER,
)
from next_hire.utils.email import default_sender, send_template
from next_hire.utils.integrations.frappe_appointment import without_default_port
from next_hire.utils.settings import get_settings

# An interview with a decision needs no more feedback.
DECIDED = (INTERVIEW_CLEARED, INTERVIEW_REJECTED, INTERVIEW_CANCELLED)
# The first reminder waits this long after the interview ends, so it never lands while
# the panel is still writing; the hourly job picks the interview up on a later run.
REMIND_AFTER = timedelta(hours=1)
# Interviews held more than this many days ago get no more reminders.
REMIND_DAYS = 5
# The start of the timeline note that records the sent feedback alert. Not translated:
# `_alert_sent` looks for it, whatever the language of the user who submitted.
ALERT_NOTE = "Feedback alert sent:"


def on_feedback_submit(doc, method=None) -> None:
	"""Send the alerts after the submit commits, in the background. An edited feedback
	(cancelled and amended) sends nothing again."""
	if doc.amended_from or not cint(get_settings().get("feedback_alerts")):
		return
	frappe.enqueue(
		send_feedback_alerts,
		queue="short",
		feedback=doc.name,
		enqueue_after_commit=True,
		now=frappe.flags.in_test,
	)


def send_feedback_alerts(feedback: str) -> None:
	"""Once the whole panel is in, ask the candidate's owner to decide the interview: one
	email per interview. Runs as the submitter, but reads the panel and the owner without
	permission checks (`get_all`, `get_value`): it sends only to the people on them.

	The jobs of one interview run one at a time (the Interview row is locked until the
	job commits), and the sent alert is recorded on the interview (`ALERT_NOTE`). So when
	the last two panelists submit at once, the second job finds the note and sends
	nothing, whichever order the feedback was drafted in."""
	doc = frappe.db.get_value(
		INTERVIEW_FEEDBACK,
		feedback,
		["name", "interview", "interviewer", "custom_nh_recommendation", "result", "docstatus"],
		as_dict=True,
	)
	if not doc or doc.docstatus != 1:
		return
	interview = frappe.db.get_value(
		INTERVIEW,
		doc.interview,
		["name", "job_applicant", "job_opening", "interview_type", "status"],
		as_dict=True,
		for_update=True,
	)
	if not interview or interview.status in DECIDED:
		return

	panel = _panel(interview.name)
	done = {who for name, who in submitted_feedback([interview.name]) if name == interview.name}
	if not panel or any(user not in done for user in panel) or _alert_sent(interview.name):
		return
	owners = _notify_owners(interview)
	if owners:
		_record_alert(interview.name, owners)


def _alert_sent(interview: str) -> bool:
	return bool(
		frappe.db.exists(
			COMMENT,
			{
				"reference_doctype": INTERVIEW,
				"reference_name": interview,
				"comment_type": COMMENT_INFO,
				"content": ["like", f"{ALERT_NOTE}%"],
			},
		)
	)


def _record_alert(interview: str, owners: list[str]) -> None:
	"""Note on the interview's timeline that the alert went out, and to whom."""
	frappe.get_doc(
		{
			"doctype": COMMENT,
			"comment_type": COMMENT_INFO,
			"reference_doctype": INTERVIEW,
			"reference_name": interview,
			"content": f"{ALERT_NOTE} {', '.join(owners)}",
		}
	).insert(ignore_permissions=True)


def _notify_owners(interview) -> list[str]:
	"""Email the candidate's owners to decide the interview. Returns who got it."""
	applicant = frappe.db.get_value(
		JOB_APPLICANT, interview.job_applicant, ["name", "applicant_name", "_assign"], as_dict=True
	)
	if not applicant:
		return []
	owners = _owners(applicant._assign, interview.job_opening)
	if not owners:
		return []
	name = applicant.applicant_name or applicant.name
	round_name = round_of(interview, interview_rounds([interview])) or _("Interview")
	subject = _("All feedback is in for {0} ({1}). Mark the interview Cleared or Rejected.").format(
		name, round_name
	)
	verdicts = "".join(
		f"<li>{escape_html(who)}: {escape_html(verdict)}</li>" for who, verdict in _verdicts(interview.name)
	)
	link = candidate_url(applicant.name, tab="interview")
	frappe.sendmail(
		recipients=owners,
		sender=default_sender(),
		subject=subject,
		message=(
			f"<p>{escape_html(subject)}</p><ul>{verdicts}</ul>"
			f'<p><a href="{escape_html(link)}">{_("Open {0} in Next Hire").format(escape_html(name))}</a></p>'
		),
		reference_doctype=INTERVIEW,
		reference_name=interview.name,
		now=frappe.flags.in_test,
	)
	return owners


def _verdicts(interview: str) -> list[tuple[str, str]]:
	"""Each interviewer's name and recommendation, in the order they submitted."""
	rows = frappe.get_all(
		INTERVIEW_FEEDBACK,
		filters={"interview": interview, "docstatus": 1},
		fields=["interviewer", "custom_nh_recommendation", "result"],
		order_by="creation asc",
	)
	names = dict(
		frappe.get_all(
			USER,
			filters={"name": ["in", [row.interviewer for row in rows]]},
			fields=["name", "full_name"],
			as_list=True,
		)
	)
	return [
		(names.get(row.interviewer) or row.interviewer, row.custom_nh_recommendation or row.result or "")
		for row in rows
	]


def _owners(assign: str | None, job: str | None) -> list[str]:
	"""The candidate's owner, else the hiring managers of their job: enabled users."""
	owner = first_assignee(assign)
	if owner:
		users = [owner]
	elif job:
		users = frappe.get_all(
			JOB_HIRING_MANAGER,
			filters={"parent": job, "parenttype": JOB_OPENING, "parentfield": HIRING_MANAGERS_FIELD},
			pluck="user",
		)
	else:
		users = []
	if not users:
		return []
	return frappe.get_all(USER, filters={"name": ["in", users], "enabled": 1}, pluck="email")


def reminder_context(doc) -> dict:
	"""What an interview reminder template can use: the Interview's fields, and
	`applicant_name`, `job_title`, `interview_date`, `candidate_url` (the candidate in
	Next Hire) and `feedback_url` (the Evaluate form of this interview)."""
	applicant_name = (
		frappe.db.get_value(JOB_APPLICANT, doc.job_applicant, "applicant_name") if doc.job_applicant else None
	)
	return {
		**doc.as_dict(),
		"applicant_name": applicant_name or doc.job_applicant,
		"job_title": frappe.db.get_value(JOB_OPENING, doc.job_opening, "job_title")
		if doc.job_opening
		else None,
		"interview_date": formatdate(doc.scheduled_on) if doc.scheduled_on else None,
		"candidate_url": candidate_url(doc.job_applicant) if doc.job_applicant else None,
		"feedback_url": candidate_url(doc.job_applicant, tab="evaluation", evaluate=doc.name)
		if doc.job_applicant
		else None,
	}


def candidate_url(applicant: str, **query) -> str:
	"""The full link to the candidate's page in Next Hire, with `query` (`tab=...`)."""
	path = f"{APP_ROUTE}/candidates/{quote(applicant, safe='')}"
	if query:
		path += "?" + urlencode(query)
	return without_default_port(get_url(path))


def due_reminders(now, template: str) -> dict[str, list[str]]:
	"""The emails to remind about each interview: the panel members of a Pending,
	unsubmitted interview that ended at least REMIND_AFTER before `now`, without
	feedback and not reminded about it in the last day."""
	today = getdate(now)
	rows = frappe.get_all(
		INTERVIEW,
		fields=["name", "scheduled_on", "to_time"],
		filters=[
			["docstatus", "=", 0],
			["status", "=", INTERVIEW_PENDING],
			["scheduled_on", "between", [today - timedelta(days=REMIND_DAYS), today]],
		],
	)
	ended = [row.name for row in rows if interview_ended(row, now - REMIND_AFTER)]
	if not ended:
		return {}
	panels = interview_panels(ended)
	submitted = submitted_feedback(ended)
	users = {user for panel in panels.values() for user in panel}
	emails = dict(
		frappe.get_all(
			USER, filters={"name": ["in", list(users)], "enabled": 1}, fields=["name", "email"], as_list=True
		)
	)
	due = {}
	for interview in ended:
		owing = [
			emails.get(user)
			for user in panels.get(interview, [])
			if (interview, user) not in submitted and emails.get(user)
		]
		owing = [email for email in owing if not reminded_recently(INTERVIEW, interview, email, template)]
		if owing:
			due[interview] = owing
	return due


def _panel(interview: str) -> list[str]:
	"""The interviewers of the interview, in the order of the panel table."""
	users = frappe.get_all(
		INTERVIEW_DETAIL,
		filters={"parent": interview, "parenttype": INTERVIEW},
		pluck="interviewer",
		order_by="idx asc",
	)
	return list(dict.fromkeys(user for user in users if user))
