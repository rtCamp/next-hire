"""Interview feedback: who may decide an interview, the evaluation score, the alert to the
candidate's owner once the whole panel is in, and the hourly reminder to panelists who have
not submitted.

HRMS's own daily reminder covers only Under Review interviews, and nothing sets that status by
itself, so Next Hire reminds the Pending ones.
"""

from datetime import timedelta
from urllib.parse import quote, urlencode

import frappe
from frappe import _
from frappe.utils import cint, escape_html, formatdate, get_url, getdate

from next_hire.utils import (
	feedback_reminders,
	first_assignee,
	interview_ended,
	interview_panels,
	interview_rounds,
	round_of,
	submitted_feedback,
)
from next_hire.utils.constants import (
	APP_ROUTE,
	COMMENT,
	COMMENT_INFO,
	HIRING_MANAGERS_FIELD,
	HR_MANAGER,
	INTERVIEW,
	INTERVIEW_CANCELLED,
	INTERVIEW_CLEARED,
	INTERVIEW_DETAIL,
	INTERVIEW_FEEDBACK,
	INTERVIEW_FEEDBACK_ANSWER,
	INTERVIEW_PENDING,
	INTERVIEW_REJECTED,
	JOB_APPLICANT,
	JOB_HIRING_MANAGER,
	JOB_OPENING,
	SYSTEM_MANAGER,
	USER,
	VERDICT_POINTS,
)
from next_hire.utils.email import default_sender
from next_hire.utils.integrations.frappe_appointment import without_default_port
from next_hire.utils.settings import get_settings

# Ratings and scores show as stars out of 5.
RATING_STARS = 5
# An interview with a decision needs no more feedback.
DECIDED = (INTERVIEW_CLEARED, INTERVIEW_REJECTED, INTERVIEW_CANCELLED)
# The first reminder waits this long after the interview ends, so it never lands while
# the panel is still writing; the hourly job picks the interview up on a later run.
REMIND_AFTER = timedelta(hours=1)
REMIND_DAYS = 5
# The start of the timeline note that records the sent feedback alert. Not translated:
# `_alert_sent` looks for it, whatever the language of the user who submitted.
ALERT_NOTE = "Feedback alert sent:"


def on_feedback_submit(doc) -> None:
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
	"""Once the whole panel is in, email the owner once. The row lock and `ALERT_NOTE` stop two last
	submits from sending twice. Read without permissions: it sends only to people on the
	interview."""
	doc = frappe.db.get_value(
		INTERVIEW_FEEDBACK,
		feedback,
		["interview", "docstatus"],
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
	done = {who for _interview, who in submitted_feedback([interview.name])}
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


def decider_scope(applicant: str, jobs: set[str]) -> tuple[bool, set[str]]:
	"""Who may decide the candidate's interviews (set Cleared or Rejected): whether the user
	may decide any of them (System Manager, HR Manager or the candidate's owner), and the
	jobs among `jobs` whose hiring managers include the user."""
	user = frappe.session.user
	owner = first_assignee(frappe.db.get_value(JOB_APPLICANT, applicant, "_assign"))
	if owner == user or {SYSTEM_MANAGER, HR_MANAGER} & set(frappe.get_roles(user)):
		return True, set()
	if not jobs:
		return False, set()
	managed = frappe.get_all(
		JOB_HIRING_MANAGER,
		filters={
			"parent": ["in", list(jobs)],
			"parenttype": JOB_OPENING,
			"parentfield": HIRING_MANAGERS_FIELD,
			"user": user,
		},
		pluck="parent",
	)
	return False, set(managed)


def validate_decision(doc) -> None:
	"""Only those `decider_scope` allows may set an interview to Cleared or Rejected.
	Administrator (and scheduled jobs) and code saving with `ignore_permissions` may too."""
	if (
		doc.status not in (INTERVIEW_CLEARED, INTERVIEW_REJECTED)
		or not doc.has_value_changed("status")
		or doc.flags.ignore_permissions
		or frappe.session.user == "Administrator"
		or (doc.amended_from and doc.status == frappe.db.get_value(INTERVIEW, doc.amended_from, "status"))
	):
		return
	anyone, managed = decider_scope(doc.job_applicant, {doc.job_opening} if doc.job_opening else set())
	if not anyone and doc.job_opening not in managed:
		frappe.throw(
			_(
				"Only the job's hiring managers, an HR Manager or the candidate's owner can mark an interview {0}"
			).format(_(doc.status)),
			frappe.PermissionError,
		)


def evaluation_score(answers: list[dict], recommendation: str | None) -> float | None:
	"""The score out of 5: the average points of all answers and the recommendation."""
	points = [VERDICT_POINTS[row["verdict"]] for row in answers if row.get("verdict") in VERDICT_POINTS]
	if recommendation in VERDICT_POINTS:
		points.append(VERDICT_POINTS[recommendation])
	return round(sum(points) / len(points), 1) if points else None


def feedback_answers(names: list[str]) -> dict[str, list[dict]]:
	"""The answers of each Interview Feedback, in form order. The caller has read the
	feedback with its permissions, so its answers may be read too."""
	if not names:
		return {}
	answers = {}
	for row in frappe.get_all(
		INTERVIEW_FEEDBACK_ANSWER,
		fields=["parent", "question", "skill", "verdict", "note"],
		filters={"parent": ["in", names], "parenttype": INTERVIEW_FEEDBACK},
		order_by="idx asc",
	):
		answers.setdefault(row.parent, []).append(
			{"question": row.question, "skill": row.skill, "verdict": row.verdict, "note": row.note or None}
		)
	return answers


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
	path = f"{APP_ROUTE}/candidates/{quote(applicant, safe='')}"
	if query:
		path += "?" + urlencode(query)
	return without_default_port(get_url(path))


def event_links(interview: str) -> str:
	"""An interview event's links to the candidate and the interview in Next Hire."""
	row = frappe.db.get_value(INTERVIEW, interview, ["job_applicant", "interview_type"], as_dict=True)
	if not (row and row.job_applicant):
		return ""
	name = frappe.db.get_value(JOB_APPLICANT, row.job_applicant, "applicant_name") or row.job_applicant
	interview_url = candidate_url(row.job_applicant, tab="interview", interview=interview)
	# <br>, not a newline: Desk's editor joins lines that only a newline splits.
	return "<br>".join(
		(
			_("Job Applicant: {0}").format(_anchor(candidate_url(row.job_applicant), name)),
			_("Interview: {0}").format(_anchor(interview_url, row.interview_type or interview)),
		)
	)


def _anchor(url: str, label: str) -> str:
	return f'<a href="{escape_html(url)}">{escape_html(label)}</a>'


def due_reminders(now) -> dict[str, list[str]]:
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
	sent = feedback_reminders(ended, sent_after=now - timedelta(days=1))
	due = {}
	for interview in ended:
		owing = [
			emails[user]
			for user in panels.get(interview, [])
			if (interview, user) not in submitted
			and emails.get(user)
			and not sent.get((interview, user), {}).get("recent")
		]
		if owing:
			due[interview] = owing
	return due


def _panel(interview: str) -> list[str]:
	"""Read without permissions: the job runs as the submitter."""
	users = frappe.get_all(
		INTERVIEW_DETAIL,
		filters={"parent": interview, "parenttype": INTERVIEW},
		pluck="interviewer",
		order_by="idx asc",
	)
	return list(dict.fromkeys(user for user in users if user))
