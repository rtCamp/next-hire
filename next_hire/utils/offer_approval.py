"""Offer approval (Next Hire Settings `offer_approval`): the chain of `offer_approvers`,
copied onto the offer when asked, approved step by step. Events are rows of the offer's
`custom_nh_approval_log`; the rows since the last request or restart are the round.
"""

import json
from collections import defaultdict
from datetime import date

import frappe
from frappe import _
from frappe.desk.doctype.notification_log.notification_log import enqueue_create_notification
from frappe.utils import add_days, cint, escape_html, flt, get_fullname, get_url, getdate, now_datetime, today
from frappe.utils.caching import request_cache

from next_hire.utils.constants import (
	APP_NAME,
	APPROVER_HIRING_MANAGERS,
	APPROVER_ROLE,
	APPROVER_USER,
	HAS_ROLE,
	HIRING_MANAGERS_FIELD,
	JOB_APPLICANT,
	JOB_HIRING_MANAGER,
	JOB_OFFER,
	JOB_OPENING,
	NOTIFICATION_ALERT,
	OFFER_APPROVAL_APPROVED,
	OFFER_APPROVAL_LOG,
	OFFER_APPROVAL_SENT_BACK,
	OFFER_APPROVAL_WAITING,
	SYSTEM_USER,
	USER,
)
from next_hire.utils.email import default_sender
from next_hire.utils.integrations.frappe_appointment import without_default_port
from next_hire.utils.notifications import page_path
from next_hire.utils.settings import WEEKEND, get_settings

ADMINISTRATOR = "Administrator"

STATUS_FIELD = "custom_nh_approval_status"
STEP_FIELD = "custom_nh_approval_step"
CHAIN_FIELD = "custom_nh_approval_chain"
LOG_FIELD = "custom_nh_approval_log"
LOG_KEYS = ("event", "step", "step_name", "user", "on", "note", "changes")

EVENT_REQUESTED = "Requested"
EVENT_APPROVED = "Approved"
EVENT_SENT_BACK = "Sent back"
EVENT_RESTARTED = "Restarted"
EVENT_WITHDRAWN = "Withdrawn"
ROUND_STARTS = (EVENT_REQUESTED, EVENT_RESTARTED)
# The step name of a Withdrawn row whose offer had been sent (cancelled, not discarded).
WITHDRAWN_SENT = "Sent"

# A change to one of these on a waiting or approved offer starts the approval again.
GUARDED_FIELDS = (
	"job_applicant",
	"company",
	"designation",
	"department",
	"date_of_joining",
	"currency",
	"salary_structure",
	"calculate_component_amount_from",
	"base",
	"variable",
	"ctc",
	"grade",
	"employment_type",
	"leave_policy",
)
GUARDED_TABLES = {"offer_terms": ("offer_term", "value")}


def enabled() -> bool:
	return bool(cint(get_settings().offer_approval))


def chain_settings() -> list[dict]:
	"""The Approval Chain of Next Hire Settings, in order."""
	return [
		{
			"step_name": row.step_name,
			"approver_type": row.approver_type,
			"role": row.role,
			"user": row.user,
		}
		for row in get_settings().offer_approvers or []
	]


def chain(doc) -> list[dict]:
	"""The offer's steps: the copy made when approval was asked, else the settings' chain."""
	value = doc.get(CHAIN_FIELD)
	if not value:
		return chain_settings()
	return value if isinstance(value, list) else json.loads(value)


def log_rows(doc) -> list:
	return list(doc.get(LOG_FIELD) or [])


def current_round(doc) -> list:
	"""The log rows since the latest request or restart, that one included."""
	rows = log_rows(doc)
	for index in range(len(rows) - 1, -1, -1):
		if rows[index].event in ROUND_STARTS:
			return rows[index:]
	return []


def asked_by(doc) -> str | None:
	"""Who asked for the current round (or changed the offer and so restarted it)."""
	rows = current_round(doc)
	return rows[0].user if rows else None


def makers(doc) -> set[str]:
	"""The people who made the offer, asked for its approval or changed it: none of them
	approves it."""
	return {doc.owner} | {row.user for row in log_rows(doc) if row.event in ROUND_STARTS}


def job_of(doc) -> str | None:
	return frappe.db.get_value(JOB_APPLICANT, doc.job_applicant, "job_title") if doc.job_applicant else None


def step_approvers(doc, step: dict) -> list[str]:
	"""Everyone the step names, enabled desk users only."""
	kind = step.get("approver_type")
	if kind == APPROVER_HIRING_MANAGERS:
		job = job_of(doc)
		users = (
			frappe.get_all(
				JOB_HIRING_MANAGER,
				filters={"parent": job, "parenttype": JOB_OPENING, "parentfield": HIRING_MANAGERS_FIELD},
				pluck="user",
				order_by="idx asc",
			)
			if job
			else []
		)
	elif kind == APPROVER_ROLE:
		users = role_users(step.get("role"))
	elif kind == APPROVER_USER:
		users = [step.get("user")]
	else:
		users = []
	return _active(users)


@request_cache
def role_users(role: str | None) -> list[str]:
	if not role:
		return []
	user, has_role = frappe.qb.DocType(USER), frappe.qb.DocType(HAS_ROLE)
	return (
		frappe.qb.from_(user)
		.join(has_role)
		.on((has_role.parent == user.name) & (has_role.parenttype == USER))
		.select(user.name)
		.distinct()
		.where((has_role.role == role) & (user.enabled == 1) & (user.user_type == SYSTEM_USER))
		.orderby(user.full_name)
		.run(pluck=True)
	)


def _active(users: list[str]) -> list[str]:
	users = list(dict.fromkeys(user for user in users if user and user != ADMINISTRATOR))
	if not users:
		return []
	enabled_users = set(
		frappe.get_all(
			USER,
			filters={"name": ["in", users], "enabled": 1, "user_type": SYSTEM_USER},
			pluck="name",
		)
	)
	return [user for user in users if user in enabled_users]


def eligible(doc, step: int) -> list[str]:
	"""Who may approve `step` (from 1) now: its approvers, less the makers and whoever
	approved an earlier step of this round."""
	steps = chain(doc)
	if not 1 <= step <= len(steps):
		return []
	approved = {row.user for row in current_round(doc) if row.event == EVENT_APPROVED}
	excluded = makers(doc) | approved
	return [user for user in step_approvers(doc, steps[step - 1]) if user not in excluded]


def can_decide(doc, user: str | None = None) -> bool:
	user = user or frappe.session.user
	return (
		enabled()
		and doc.docstatus == 0
		and doc.get(STATUS_FIELD) == OFFER_APPROVAL_WAITING
		and user in eligible(doc, cint(doc.get(STEP_FIELD)))
	)


def with_logs(offers: list) -> list:
	"""The offers (rows of `frappe.get_all`) with their approval log rows, in one query, so
	`current_round`, `makers` and `my_turns` read them without loading each offer."""
	names = [offer.name for offer in offers]
	rows = (
		frappe.get_all(
			OFFER_APPROVAL_LOG,
			filters={"parent": ["in", names], "parenttype": JOB_OFFER, "parentfield": LOG_FIELD},
			fields=["parent", *LOG_KEYS],
			order_by="idx asc",
		)
		if names
		else []
	)
	by_offer = defaultdict(list)
	for row in rows:
		by_offer[row.parent].append(row)
	for offer in offers:
		offer[LOG_FIELD] = by_offer[offer.name]
	return offers


def my_turns(offers: list) -> set[str]:
	"""The offers (from `with_logs`) the user may approve now, as `can_decide` decides, in
	three queries for all of them: the waiting lists stay fast however many offers wait."""
	user = frappe.session.user
	if user == ADMINISTRATOR or not enabled() or not offers:
		return set()
	if frappe.get_cached_value(USER, user, "user_type") != SYSTEM_USER:
		return set()
	roles = set(frappe.get_roles(user))
	applicants = sorted({offer.job_applicant for offer in offers if offer.job_applicant})
	job_of_applicant = (
		dict(
			frappe.get_all(
				JOB_APPLICANT,
				filters={"name": ["in", applicants]},
				fields=["name", "job_title"],
				as_list=True,
			)
		)
		if applicants
		else {}
	)
	my_jobs = set(
		frappe.get_all(
			JOB_HIRING_MANAGER,
			filters={"user": user, "parenttype": JOB_OPENING, "parentfield": HIRING_MANAGERS_FIELD},
			pluck="parent",
		)
	)
	mine = set()
	for offer in offers:
		if offer.docstatus != 0 or offer.get(STATUS_FIELD) != OFFER_APPROVAL_WAITING:
			continue
		steps = chain(offer)
		step = cint(offer.get(STEP_FIELD))
		if not 1 <= step <= len(steps):
			continue
		kind, current = steps[step - 1].get("approver_type"), steps[step - 1]
		named = (
			(kind == APPROVER_HIRING_MANAGERS and job_of_applicant.get(offer.job_applicant) in my_jobs)
			or (kind == APPROVER_ROLE and current.get("role") in roles)
			or (kind == APPROVER_USER and current.get("user") == user)
		)
		approved = {row.user for row in current_round(offer) if row.event == EVENT_APPROVED}
		if named and user not in makers(offer) | approved:
			mine.add(offer.name)
	return mine


def can_request(doc) -> bool:
	"""The offer may be asked for approval: a draft not waiting and not approved, or one
	waiting on a step nobody can approve any more (the approver left the job or the chain)."""
	if not enabled() or doc.docstatus != 0:
		return False
	status = doc.get(STATUS_FIELD)
	if status == OFFER_APPROVAL_WAITING:
		return not eligible(doc, cint(doc.get(STEP_FIELD)))
	return status != OFFER_APPROVAL_APPROVED


def is_approver(doc, user: str | None = None) -> bool:
	"""The user is named by a step of the offer's chain, or decided on it: they may read the
	offer to approve it."""
	user = user or frappe.session.user
	if any(row.user == user for row in log_rows(doc)):
		return True
	if not doc.get(STATUS_FIELD):
		return False
	return any(user in step_approvers(doc, step) for step in chain(doc))


def request(doc) -> None:
	"""Ask for approval: copy the chain, start at step 1 and tell its approvers. Refuses
	when a step has nobody who may approve it."""
	if not enabled():
		frappe.throw(_("Job offer approval is off in Settings > Offers"))
	_lock(doc)
	if not can_request(doc):
		frappe.throw(_("Only a draft offer that is not waiting for approval can be asked for approval"))
	steps = chain_settings()
	if not steps:
		frappe.throw(_("Set up the approval chain in Settings > Offers first"))
	doc.set(CHAIN_FIELD, json.dumps(steps))
	_log(doc, EVENT_REQUESTED, 1, steps)
	for index, step in enumerate(steps, start=1):
		if not eligible(doc, index):
			frappe.throw(_nobody_message(doc, step), title=_("Nobody can approve this offer"))
	doc.set(STATUS_FIELD, OFFER_APPROVAL_WAITING)
	doc.set(STEP_FIELD, 1)
	_save(doc)
	_tell(
		eligible(doc, 1),
		doc,
		_("{sender} asks you to approve the job offer to {candidate} ({designation})"),
	)


def _nobody_message(doc, step: dict) -> str:
	name = frappe.bold(step.get("step_name"))
	kind = step.get("approver_type")
	if kind == APPROVER_HIRING_MANAGERS:
		return _(
			"Step {0} needs a hiring manager of the job who did not make or ask for this offer. Add one on the job first."
		).format(name)
	if kind == APPROVER_ROLE:
		return _("Step {0} needs a user with the role {1} who did not make or ask for this offer.").format(
			name, frappe.bold(step.get("role"))
		)
	return _(
		"Step {0} is approved by {1}, who made or asked for this offer. Change the step in Settings > Offers."
	).format(name, frappe.bold(get_fullname(step.get("user"))))


def approve(doc, note: str | None = None) -> None:
	"""Approve the current step: the next step's approvers are told, or after the last step
	the offer is Approved and whoever asked is told."""
	_lock(doc)
	_check_decide(doc)
	steps = chain(doc)
	step = cint(doc.get(STEP_FIELD))
	_log(doc, EVENT_APPROVED, step, steps, note)
	if step >= len(steps):
		doc.set(STATUS_FIELD, OFFER_APPROVAL_APPROVED)
		doc.set(STEP_FIELD, 0)
		_save(doc)
		_tell(
			[asked_by(doc)],
			doc,
			_("{sender} approved the job offer to {candidate}. It can be sent now"),
			note,
		)
		return
	doc.set(STEP_FIELD, step + 1)
	_save(doc)
	_tell(
		eligible(doc, step + 1),
		doc,
		_("{sender} approved the job offer to {candidate} ({designation}). It now needs your approval"),
		note,
	)


def send_back(doc, note: str | None) -> None:
	"""Send the offer back to whoever asked, with a note: they revise it and ask again."""
	note = (note or "").strip()
	if not note:
		frappe.throw(_("Say what to change before sending the offer back"))
	_lock(doc)
	_check_decide(doc)
	_log(doc, EVENT_SENT_BACK, cint(doc.get(STEP_FIELD)), chain(doc), note)
	doc.set(STATUS_FIELD, OFFER_APPROVAL_SENT_BACK)
	doc.set(STEP_FIELD, 0)
	_save(doc)
	_tell([asked_by(doc)], doc, _("{sender} sent back the job offer to {candidate}"), note)


def withdrawn(doc, note: str | None = None, sent: bool = False) -> None:
	"""Job Offer `on_cancel` (`sent`) and `on_discard`, from Next Hire or Desk: log the
	withdrawal and end a waiting approval; its approvers are told. A cancelled offer is
	always logged, marked as sent: a discarded draft leaves no other trace to tell them apart."""
	if not sent and not enabled() and not log_rows(doc):
		return
	is_waiting = doc.get(STATUS_FIELD) == OFFER_APPROVAL_WAITING
	waiting = eligible(doc, cint(doc.get(STEP_FIELD))) if is_waiting else []
	_log(doc, EVENT_WITHDRAWN, 0, [], note)
	if sent:
		doc.get(LOG_FIELD)[-1].step_name = WITHDRAWN_SENT
	if is_waiting:
		doc.set(STATUS_FIELD, None)
		doc.set(STEP_FIELD, 0)
	_save(doc, reload=False)
	_tell(
		waiting,
		doc,
		_("{sender} withdrew the job offer to {candidate}. It no longer needs your approval"),
		note,
	)


def deleted(doc) -> None:
	"""Job Offer `on_trash`: the approvers of a waiting step are told it is gone."""
	if not enabled() or doc.docstatus != 0 or doc.get(STATUS_FIELD) != OFFER_APPROVAL_WAITING:
		return
	_tell(
		eligible(doc, cint(doc.get(STEP_FIELD))),
		doc,
		_("{sender} deleted the job offer to {candidate}. It no longer needs your approval"),
		link=False,
	)


def notify_restart(doc) -> None:
	"""Job Offer `on_update`: an offer whose pay or terms changed waits on step 1 again, and
	its approvers are told."""
	changed = doc.flags.pop("nh_approval_restarted", None)
	if changed:
		_tell(
			eligible(doc, 1),
			doc,
			_("{sender} changed {fields} of the job offer to {candidate}. It needs your approval again"),
			fields=", ".join(changed),
		)


def _lock(doc) -> None:
	"""Lock the offer and reload it: a change or another decision made since it was
	loaded is what this decision is checked against."""
	frappe.db.get_value(JOB_OFFER, doc.name, "name", for_update=True)
	doc.reload()


def _check_decide(doc) -> None:
	if not can_decide(doc):
		frappe.throw(
			_(
				"This offer is not waiting for your approval. Nobody approves an offer they made or asked for."
			),
			frappe.PermissionError,
		)


def _log(doc, event: str, step: int, steps: list[dict], note=None, changes=None) -> None:
	row = doc.append(
		LOG_FIELD,
		{
			"event": event,
			"step": step,
			"step_name": steps[step - 1].get("step_name") if 1 <= step <= len(steps) else None,
			"user": frappe.session.user,
			"on": now_datetime(),
			"note": (note or "").strip() or None,
			"changes": changes,
		},
	)
	doc.flags.setdefault("nh_new_log_rows", []).append(row)


def _save(doc, reload: bool = True) -> None:
	"""Write only the approval fields and new log rows: an approver may lack Job Offer
	permission, which HRMS's validate checks."""
	for row in doc.flags.pop("nh_new_log_rows", []):
		row.name = row.name or frappe.generate_hash(length=10)
		row.db_insert()
	frappe.db.set_value(
		JOB_OFFER,
		doc.name,
		{field: doc.get(field) for field in (STATUS_FIELD, STEP_FIELD, CHAIN_FIELD)},
	)
	if reload:
		doc.reload()
	doc.notify_update()


def validate_offer(doc, method=None) -> None:
	"""Job Offer `validate`: the approval fields change only through the actions above. A
	change to a guarded field of a waiting or approved offer starts the approval again."""
	before = doc.get_doc_before_save()
	_keep_approval_fields(doc, before)
	# A submit sets docstatus 1 before validate: a change saved with it is checked too.
	if not before or before.docstatus != 0 or not enabled():
		return
	if doc.get(STATUS_FIELD) not in (OFFER_APPROVAL_WAITING, OFFER_APPROVAL_APPROVED):
		return
	changed = _guarded_changes(doc, before)
	if not changed:
		return
	_log(doc, EVENT_RESTARTED, 1, chain(doc), changes=", ".join(changed))
	doc.flags.pop("nh_new_log_rows", None)
	doc.set(STATUS_FIELD, OFFER_APPROVAL_WAITING)
	doc.set(STEP_FIELD, 1)
	doc.flags.nh_approval_restarted = changed


def _keep_approval_fields(doc, before) -> None:
	for field in (STATUS_FIELD, STEP_FIELD, CHAIN_FIELD):
		value = before.get(field) if before else None
		if (doc.get(field) or None) != (value or None):
			doc.set(field, value)
	old = [{key: row.get(key) for key in LOG_KEYS} for row in (before.get(LOG_FIELD) if before else [])]
	new = [{key: row.get(key) for key in LOG_KEYS} for row in doc.get(LOG_FIELD) or []]
	if _rows_key(old) != _rows_key(new):
		doc.set(LOG_FIELD, old)


def _rows_key(rows: list[dict]) -> list[tuple]:
	return [tuple(str(row.get(key) or "") for key in LOG_KEYS) for row in rows]


def _guarded_changes(doc, before) -> list[str]:
	meta = frappe.get_meta(JOB_OFFER)
	changed = [
		_(meta.get_label(field))
		for field in GUARDED_FIELDS
		if meta.has_field(field) and _differs(doc.get(field), before.get(field))
	]
	for table, keys in GUARDED_TABLES.items():
		if not meta.has_field(table):
			continue
		rows = lambda d: [tuple(str(row.get(key) or "") for key in keys) for row in d.get(table) or []]  # noqa: E731
		if rows(doc) != rows(before):
			changed.append(_(meta.get_label(table)))
	return changed


def _differs(new, old) -> bool:
	if isinstance(new, int | float) or isinstance(old, int | float):
		return flt(new, 2) != flt(old, 2)
	return str(new or "") != str(old or "")


def check_submit(doc, method=None) -> None:
	"""Job Offer `before_submit`: with approval on, only an approved offer is submitted."""
	if enabled() and doc.get(STATUS_FIELD) != OFFER_APPROVAL_APPROVED:
		frappe.throw(
			_("Job Offer {0} needs approval before it is sent. Ask for approval first.").format(
				frappe.bold(doc.name)
			),
			title=_("Not approved"),
		)


def offer_url(name: str) -> str:
	return without_default_port(get_url(page_path(JOB_OFFER, name)))


def _tell(
	users: list[str | None],
	doc,
	subject: str,
	note: str | None = None,
	sender: str | None = None,
	link: bool = True,
	**values,
) -> None:
	"""An in-app notification and an email about the offer. `subject` names {sender},
	{candidate} and {designation}, and any `values`."""
	sender = sender or frappe.session.user
	users = [user for user in dict.fromkeys(users) if user and user != sender]
	if not users:
		return
	url = offer_url(doc.name) if link else None
	words = {
		"sender": get_fullname(sender),
		"candidate": doc.applicant_name or doc.job_applicant or doc.name,
		"designation": doc.designation or "",
		**values,
	}
	enqueue_create_notification(
		users,
		{
			"type": NOTIFICATION_ALERT,
			"app": APP_NAME,
			"link": url,
			"document_type": JOB_OFFER if url else None,
			"document_name": doc.name if url else None,
			"subject": subject.format(
				**{key: frappe.bold(escape_html(str(value))) for key, value in words.items()}
			),
			"email_content": escape_html(note) if note else "",
			"from_user": sender,
		},
	)
	emails = frappe.get_all(USER, filters={"name": ["in", users]}, pluck="email")
	text = subject.format(**words)
	quote = f"<blockquote>{escape_html(note)}</blockquote>" if note else ""
	frappe.sendmail(
		recipients=[email for email in emails if email],
		sender=default_sender(),
		subject=text,
		message=(
			f"<p>{escape_html(text)}</p>{quote}"
			+ (
				f'<p><a href="{escape_html(url)}">{escape_html(_("Open the offer in Next Hire"))}</a></p>'
				if url
				else ""
			)
		),
		reference_doctype=JOB_OFFER if url else None,
		reference_name=doc.name if url else None,
		now=frappe.flags.in_test,
	)


def _remind(name: str, current: date, after: int) -> None:
	doc = frappe.get_doc(JOB_OFFER, name)
	rows = log_rows(doc)
	if not rows:
		return
	holidays = _holidays(doc.company)
	if not _is_working_day(current, holidays):
		return
	if _working_days(getdate(rows[-1].on), current, holidays) < after:
		return
	_tell(
		eligible(doc, cint(doc.get(STEP_FIELD))),
		doc,
		_("The job offer to {candidate} ({designation}) still needs your approval"),
		sender=ADMINISTRATOR,
	)


@request_cache
def _holidays(company: str | None) -> set[date]:
	"""The dates of the company's default Holiday List, weekly offs included."""
	holiday_list = company and frappe.db.get_value("Company", company, "default_holiday_list")
	if not holiday_list:
		return set()
	return {
		getdate(day)
		for day in frappe.get_all(
			"Holiday", filters={"parent": holiday_list, "parenttype": "Holiday List"}, pluck="holiday_date"
		)
	}


def _is_working_day(day: date, holidays: set[date]) -> bool:
	return day.weekday() not in WEEKEND and day not in holidays


def _working_days(since: date, until: date, holidays: set[date]) -> int:
	"""Working days after `since`, up to and including `until`."""
	days, day = 0, getdate(add_days(since, 1))
	while day <= until:
		days += _is_working_day(day, holidays)
		day = getdate(add_days(day, 1))
	return days
