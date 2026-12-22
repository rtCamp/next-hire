"""The Offers and Offer pages. An offer is read with read on Job Offer, or by one of its
approvers.
"""

from datetime import timedelta

import frappe
from frappe import _
from frappe.model.utils.mask import mask_field_value
from frappe.utils import cint, get_fullname, getdate, today

from next_hire.utils import (
	as_list,
	check_read,
	count,
	field_filters,
	like_pattern,
	list_count,
	number_format,
	page_size,
	paged,
	user_info,
)
from next_hire.utils import offer_approval as approval
from next_hire.utils.constants import (
	DOCSTATUS_CANCELLED,
	DOCSTATUS_SUBMITTED,
	EMPLOYEE,
	INTERVIEW,
	INTERVIEW_FEEDBACK,
	JOB_APPLICANT,
	JOB_OFFER,
	JOB_OFFER_ACCEPTED,
	JOB_OFFER_AWAITING,
	JOB_OFFER_CANCELLED,
	JOB_OFFER_COMPONENT,
	JOB_OFFER_DRAFT,
	JOB_OFFER_READY,
	JOB_OFFER_REJECTED,
	JOB_OPENING,
	OFFER_APPROVAL_APPROVED,
	OFFER_APPROVAL_SENT_BACK,
	OFFER_APPROVAL_WAITING,
	VERDICTS,
	VERSION,
)
from next_hire.utils.field_layout import SALARY_FIELDS
from next_hire.utils.settings import get_settings

OFFER_FIELDS = (
	"name",
	"amended_from",
	"job_applicant",
	"applicant_name",
	"applicant_email",
	"company",
	"status",
	"docstatus",
	"offer_date",
	"offer_valid_till",
	"designation",
	"department",
	"grade",
	"employment_type",
	"branch",
	"reports_to",
	"date_of_joining",
	"currency",
	"salary_structure",
	"base",
	"variable",
	"ctc",
	"gross",
	"probation_period_days",
	"notice_period_during_probation",
	"notice_number_of_days",
	"working_hours",
	"job_offer_term_template",
	"select_terms",
	"owner",
	"creation",
	"modified",
)
# People listed per step; a role with more shows "and N more".
MAX_STEP_PEOPLE = 3
MAX_INTERVIEWS = 50
MAX_ACTIVITY = 100
MAX_WAITING_SCAN = 1000

PERSON_APPROVED = "Approved"
PERSON_SENT_BACK = "Sent back"
PERSON_WAITING = "Waiting"
PERSON_NOT_ASKED = "Not asked"
PERSON_NOT_NEEDED = "Not needed"

# Left out of Activity's field changes: the approval fields (their events show instead),
# docstatus (the Submitted entry), amended_from (set by Revise, not edited) and the tables
# HRMS rebuilds on every save (their leave policy and pay changes show).
CHANGE_SKIPPED = (
	approval.STATUS_FIELD,
	approval.STEP_FIELD,
	approval.CHAIN_FIELD,
	approval.LOG_FIELD,
	"docstatus",
	"amended_from",
	"leave_allocations",
	"ctc_breakup",
)


HRMS_LETTER_FORMAT = "Job Offer Classic"

PAY_FIELDS = ("base", "variable", "ctc", "gross")

STATUS_CHOICES = [JOB_OFFER_READY, JOB_OFFER_AWAITING, JOB_OFFER_ACCEPTED, JOB_OFFER_REJECTED]

CLOSED = (JOB_OFFER_ACCEPTED, JOB_OFFER_REJECTED, JOB_OFFER_CANCELLED)

COLUMNS = {
	"draft": (
		[
			["docstatus", "=", 0],
			["status", "not in", (*CLOSED, JOB_OFFER_READY)],
			[approval.STATUS_FIELD, "!=", OFFER_APPROVAL_APPROVED],
		],
		None,
	),
	"ready": (
		[["docstatus", "<", DOCSTATUS_CANCELLED], ["status", "in", (JOB_OFFER_DRAFT, JOB_OFFER_READY)]],
		[["status", "=", JOB_OFFER_READY], [approval.STATUS_FIELD, "=", OFFER_APPROVAL_APPROVED]],
	),
	"awaiting": ([["docstatus", "=", DOCSTATUS_SUBMITTED], ["status", "=", JOB_OFFER_AWAITING]], None),
	"accepted": ([["docstatus", "<", DOCSTATUS_CANCELLED], ["status", "=", JOB_OFFER_ACCEPTED]], None),
	"rejected": ([["docstatus", "<", DOCSTATUS_CANCELLED], ["status", "=", JOB_OFFER_REJECTED]], None),
	"cancelled": ([], [["status", "=", JOB_OFFER_CANCELLED], ["docstatus", "=", DOCSTATUS_CANCELLED]]),
}

APPROVAL_FILTERS = {
	"not_asked": [[approval.STATUS_FIELD, "is", "not set"]],
	"waiting": [[approval.STATUS_FIELD, "=", OFFER_APPROVAL_WAITING]],
	"sent_back": [[approval.STATUS_FIELD, "=", OFFER_APPROVAL_SENT_BACK]],
	"approved": [[approval.STATUS_FIELD, "=", OFFER_APPROVAL_APPROVED]],
}

SORTS = {
	"last_updated": "modified",
	"offer_date": "offer_date",
	"joining": "date_of_joining",
	"ctc": "ctc",
	"candidate": "applicant_name",
}

ORDERS = ("asc", "desc")

LIST_FIELDS = [
	"name",
	"job_applicant",
	"applicant_name",
	"designation",
	"department",
	"status",
	"docstatus",
	"ctc",
	"currency",
	"offer_date",
	"date_of_joining",
	"owner",
	"modified",
	approval.STATUS_FIELD,
	approval.STEP_FIELD,
	approval.CHAIN_FIELD,
]

ACCEPTANCE_DAYS = 90

SKIPPED_FILTER_FIELDS = (approval.CHAIN_FIELD,)


def _get_offer(name: str):
	doc = frappe.get_doc(JOB_OFFER, name)
	if not (frappe.has_permission(JOB_OFFER, "read", doc=doc) or approval.is_approver(doc)):
		frappe.throw(_("You cannot see this job offer"), frappe.PermissionError)
	return doc


@frappe.whitelist(methods=["GET"])
def get_offer(name: str) -> dict:
	"""Everything the Offer page shows: the offer, its candidate and job, the approval
	chain with each step's people and decision, and the activity."""
	doc = _get_offer(name)
	masked = _masked_fields(JOB_OFFER)
	see_pay = can_see_pay()
	offer = {field: _value(doc.get(field), masked.get(field)) for field in OFFER_FIELDS}
	if not see_pay:
		offer.update(dict.fromkeys(PAY_FIELDS))
	offer["reports_to_name"] = (
		frappe.db.get_value(EMPLOYEE, doc.reports_to, "employee_name") if doc.reports_to else None
	)
	masked_rows = _masked_fields(JOB_OFFER_COMPONENT)
	offer["ctc_breakup"] = [
		{
			key: _value(row.get(key), masked_rows.get(key))
			for key in ("fixed_components", "per_cycle", "yearly", "is_summary")
		}
		for row in (doc.get("ctc_breakup") or [] if see_pay else [])
	]
	offer["number_format"] = number_format(doc.currency)
	offer["offer_terms"] = [
		{"offer_term": row.offer_term, "value": row.value} for row in doc.get("offer_terms") or []
	]
	can_write = bool(frappe.has_permission(JOB_OFFER, "write", doc=doc))
	enabled = approval.enabled()
	return {
		"offer": offer,
		"owner": user_info([doc.owner]).get(doc.owner),
		"can_see_pay": see_pay,
		"candidate": _candidate(doc),
		"job": _job(doc),
		"approval": _approval(doc) if enabled else None,
		"letter": {"print_format": letter_format(doc), "letter_head": doc.get("letter_head")},
		"can_email": bool(frappe.has_permission(JOB_OFFER, "email", doc=doc)),
		"can_edit": can_write and doc.docstatus == 0,
		"statuses": doc.meta.get_field("status").options.split("\n")
		if doc.docstatus == DOCSTATUS_SUBMITTED and can_write
		else [],
		# A withdrawn offer that had been sent (cancelled), not a discarded draft.
		"was_sent": doc.docstatus == DOCSTATUS_SUBMITTED
		or any(
			row.event == approval.EVENT_WITHDRAWN and row.step_name == approval.WITHDRAWN_SENT
			for row in approval.log_rows(doc)
		),
		"can_withdraw": _can_withdraw(doc),
		"can_revise": _can_revise(doc),
		"can_submit": doc.docstatus == 0
		and bool(frappe.has_permission(JOB_OFFER, "submit", doc=doc))
		and (not enabled or doc.get(approval.STATUS_FIELD) == OFFER_APPROVAL_APPROVED),
	}


def _candidate(doc) -> dict | None:
	"""The Candidate card's facts. Interviews follow the user's own access."""
	if not doc.job_applicant:
		return None
	row = frappe.db.get_value(
		JOB_APPLICANT,
		doc.job_applicant,
		[
			"name",
			"applicant_name",
			"lower_range",
			"upper_range",
			"currency",
			"source",
			"source_name",
			"custom_nh_current_title",
			"custom_nh_current_company",
			"custom_nh_notice_period",
		],
		as_dict=True,
	)
	if not row:
		return None
	if not _can_read(JOB_APPLICANT, SALARY_FIELDS):
		row.update(dict.fromkeys(SALARY_FIELDS))
	referrer = frappe.db.get_value(EMPLOYEE, row.source_name, "employee_name") if row.source_name else None
	return {
		"name": row.name,
		"applicant_name": row.applicant_name,
		"lower_range": row.lower_range,
		"upper_range": row.upper_range,
		"currency": row.currency,
		"source": " · ".join(part for part in (row.source, referrer or row.source_name) if part) or None,
		"current": " · ".join(
			part for part in (row.custom_nh_current_title, row.custom_nh_current_company) if part
		)
		or None,
		"notice_period": cint(row.custom_nh_notice_period) or None,
		**_interview_summary(row.name),
		"can_open": bool(frappe.has_permission(JOB_APPLICANT, "read", doc=doc.job_applicant)),
	}


def _interview_summary(applicant: str) -> dict:
	"""The candidate's interviews the user can read, their average score out of 5 (the
	Candidate page's rule, `_feedback_rating`) and the verdict most of their panel gave."""
	from next_hire.api.candidate import _average_rating, _feedback

	summary = {"interviews": None, "average_rating": None, "verdict": None}
	if not frappe.has_permission(INTERVIEW, "read"):
		return summary
	names = frappe.get_list(
		INTERVIEW, filters={"job_applicant": applicant}, pluck="name", limit=MAX_INTERVIEWS
	)
	summary["interviews"] = len(names)
	if not names or not frappe.has_permission(INTERVIEW_FEEDBACK, "read"):
		return summary
	feedback = [item for items in _feedback(names).values() for item in items]
	summary["average_rating"] = _average_rating(feedback)
	verdicts = [item["recommendation"] for item in feedback if item["recommendation"]]
	if verdicts:
		# The most common verdict; a tie goes to the more careful one.
		summary["verdict"] = max(
			VERDICTS, key=lambda verdict: (verdicts.count(verdict), -VERDICTS.index(verdict))
		)
	return summary


def _can_read(doctype: str, fieldnames: tuple[str, ...]) -> bool:
	"""The user may read these fields by their permission level, as the Candidate page's
	salary. Approvers without the doctype's read see no pay range."""
	meta = frappe.get_meta(doctype)
	levels = meta.get_permlevel_access("read")
	return all((df := meta.get_field(field)) is None or df.permlevel in levels for field in fieldnames)


def _job(doc) -> dict | None:
	job = approval.job_of(doc)
	if not job:
		return None
	row = frappe.db.get_value(
		JOB_OPENING,
		job,
		["name", "job_title", "lower_range", "upper_range", "currency", "salary_per"],
		as_dict=True,
	)
	if row:
		if not _can_read(JOB_OPENING, SALARY_FIELDS):
			row.update(dict.fromkeys(SALARY_FIELDS))
		row["can_open"] = bool(frappe.has_permission(JOB_OPENING, "read", doc=job))
		row["number_format"] = number_format(row.currency)
	return row


def _approval(doc) -> dict:
	status = doc.get(approval.STATUS_FIELD) or None
	current = cint(doc.get(approval.STEP_FIELD))
	rows = approval.current_round(doc) if status else []
	steps = approval.chain(doc)
	decided = {
		row.step: row for row in rows if row.event in (approval.EVENT_APPROVED, approval.EVENT_SENT_BACK)
	}
	result = []
	for index, step in enumerate(steps, start=1):
		row = decided.get(index)
		if row:
			people = [row.user]
		elif status == OFFER_APPROVAL_WAITING and index == current:
			people = approval.eligible(doc, index)
		else:
			people = approval.step_approvers(doc, step)
		if row:
			state = PERSON_SENT_BACK if row.event == approval.EVENT_SENT_BACK else PERSON_APPROVED
		elif status == OFFER_APPROVAL_WAITING and index == current:
			state = PERSON_WAITING
		elif status == OFFER_APPROVAL_APPROVED:
			state = PERSON_APPROVED
		else:
			state = PERSON_NOT_ASKED
		info = user_info(people[:MAX_STEP_PEOPLE])
		result.append(
			{
				"index": index,
				"step_name": step.get("step_name"),
				"approver_type": step.get("approver_type"),
				"role": step.get("role"),
				"state": state,
				"people": [
					{**info[user], "state": state} for user in people[:MAX_STEP_PEOPLE] if user in info
				],
				"more": max(len(people) - MAX_STEP_PEOPLE, 0),
				"decided_by": row.user if row else None,
				"decided_on": row.on if row else None,
				"note": row.note if row else None,
				"nobody": state == PERSON_WAITING and not people,
			}
		)
	asked = rows[0] if rows else None
	return {
		"enabled": approval.enabled(),
		"status": status,
		"step": current,
		"steps": result,
		"asked_by": user_info([asked.user]).get(asked.user) if asked else None,
		"asked_on": asked.on if asked else None,
		"sent_back": status == OFFER_APPROVAL_SENT_BACK,
		"can_request": approval.can_request(doc) and bool(frappe.has_permission(JOB_OFFER, "write", doc=doc)),
		"can_decide": approval.can_decide(doc),
		"is_maker": frappe.session.user in approval.makers(doc),
	}


@frappe.whitelist(methods=["GET"])
def get_activity(name: str, limit: int = 50, kinds: str | list | None = None) -> dict:
	"""The offer's activity, in the Candidate page's shape."""
	from next_hire.api.candidate import _notes, email_items

	doc = _get_offer(name)
	limit = page_size(limit, MAX_ACTIVITY)
	kinds = set(frappe.parse_json(kinds) if isinstance(kinds, str) else kinds or [])
	items = [{"kind": "created", "on": doc.creation, "by": doc.owner}]
	items += [
		{
			"kind": "approval",
			"on": row.on,
			"by": row.user,
			"event": row.event,
			"step_name": row.step_name,
			"note": row.note,
			"changes": row.changes,
		}
		for row in approval.log_rows(doc)
	]
	if doc.docstatus == DOCSTATUS_SUBMITTED:
		items.append({"kind": "submitted", "on": doc.modified, "by": doc.modified_by})
	items += _change_items(doc, limit)
	if frappe.has_permission(JOB_OFFER, "read", doc=doc):
		items += _notes(doc.name, limit, JOB_OFFER)
	if frappe.has_permission(JOB_OFFER, "email", doc=doc):
		items += email_items([{"reference_doctype": JOB_OFFER, "reference_name": doc.name}], limit)
	if kinds:
		items = [item for item in items if item["kind"] in kinds]
	items.sort(key=lambda item: str(item["on"]), reverse=True)
	items = items[:limit]
	return {"items": items, "people": user_info(item["by"] for item in items)}


def _change_items(doc, limit: int) -> list[dict]:
	"""Each save of the offer, from Desk's Version history: who changed which fields from
	what to what, and how many rows of each table. Fields the user may not read (their
	permission level) are left out. The offer was checked (`_get_offer`); an approver
	reads the level 0 fields, as on the page."""
	meta = frappe.get_meta(JOB_OFFER)
	levels = {0, *meta.get_permlevel_access("read")}
	masked = _masked_fields(JOB_OFFER)
	see_pay = can_see_pay()
	items = []
	for version in frappe.get_all(
		VERSION,
		filters={"ref_doctype": JOB_OFFER, "docname": doc.name},
		fields=["owner", "creation", "data"],
		order_by="creation desc",
		limit=limit,
	):
		data = frappe.parse_json(version.data or "{}")
		fields = []
		for fieldname, old, new in data.get("changed") or []:
			df = meta.get_field(fieldname)
			if not df or df.hidden or fieldname in CHANGE_SKIPPED or df.permlevel not in levels:
				continue
			if fieldname in masked or (fieldname in PAY_FIELDS and not see_pay):
				continue
			old, new = _shown(df, old), _shown(df, new)
			if old != new:
				fields.append({"label": _(df.label), "from": old, "to": new})
		tables = {}
		for key in ("added", "removed"):
			for table, _row in data.get(key) or []:
				tables.setdefault(table, {"added": 0, "removed": 0, "changed": 0})[key] += 1
		for table, *_rest in data.get("row_changed") or []:
			tables.setdefault(table, {"added": 0, "removed": 0, "changed": 0})["changed"] += 1
		rows = [
			{"label": _(df.label), **counts}
			for table, counts in tables.items()
			if (df := meta.get_field(table)) and table not in CHANGE_SKIPPED and df.permlevel in levels
		]
		if fields or rows:
			items.append(
				{
					"kind": "change",
					"on": version.creation,
					"by": version.owner,
					"fields": fields,
					"rows": rows,
				}
			)
	return items


def can_see_pay() -> bool:
	"""The user may see the offer's pay: the CTC field's permission level, and not masked
	by Role Permissions. Approvers read level 0, as on the page."""
	df = frappe.get_meta(JOB_OFFER).get_field("ctc")
	if not df:
		return False
	levels = {0, *frappe.get_meta(JOB_OFFER).get_permlevel_access("read")}
	return df.permlevel in levels and "ctc" not in _masked_fields(JOB_OFFER)


def _masked_fields(doctype: str) -> dict:
	"""The fields the user sees masked (Role Permissions' Mask), by name, as Desk masks them."""
	return {df.fieldname: df for df in frappe.get_meta(doctype).get_masked_fields()}


def _value(value, masked_df=None):
	return mask_field_value(masked_df, value) if masked_df else value


def _shown(df, value) -> str | None:
	"""A changed value as Desk's timeline shows it: Version keeps amounts and dates already
	formatted, so only a check box becomes Yes or No."""
	if value in (None, ""):
		return None
	if df.fieldtype == "Check" and str(value) in ("0", "1"):
		return _("Yes") if cint(value) else _("No")
	return str(value)


def letter_format(doc) -> str:
	"""The offer's own print format, else Settings > Offers, else HRMS's Job Offer Classic."""
	if doc.get("offer_letter_print_format"):
		return doc.offer_letter_print_format
	if setting := get_settings().offer_letter_print_format:
		return setting
	if frappe.db.exists("Print Format", HRMS_LETTER_FORMAT):
		return HRMS_LETTER_FORMAT
	return frappe.get_meta(JOB_OFFER).default_print_format or "Standard"


def _letter_offer(name: str):
	"""The offer, for its letter: the letter prints the pay, so it is only for those who
	may see it."""
	doc = _get_offer(name)
	if not can_see_pay():
		frappe.throw(_("You cannot see this offer's pay, so not its letter either"), frappe.PermissionError)
	return doc


def _render_letter(doc, as_pdf: bool = False):
	# The caller checked access (`_get_offer`): an approver needs no print permission.
	before = frappe.flags.ignore_print_permissions
	frappe.flags.ignore_print_permissions = True
	try:
		return frappe.get_print(
			JOB_OFFER,
			doc.name,
			letter_format(doc),
			doc=doc,
			as_pdf=as_pdf,
			letterhead=doc.get("letter_head"),
			no_letterhead=0 if doc.get("letter_head") else 1,
		)
	finally:
		frappe.flags.ignore_print_permissions = before


@frappe.whitelist(methods=["GET"])
def get_offer_letter(name: str) -> dict:
	"""The offer letter as HTML, for the preview: the offer in its print format."""
	doc = _letter_offer(name)
	try:
		html = _render_letter(doc)
	except frappe.PermissionError as error:
		# Print Settings can refuse a draft ("Allow Print for Draft" off).
		frappe.clear_last_message()
		return {
			"html": None,
			"error": str(error) or _("This offer cannot be printed yet"),
			"print_format": letter_format(doc),
		}
	return {
		"html": html,
		"error": None,
		"print_format": letter_format(doc),
		"letter_head": doc.get("letter_head"),
	}


@frappe.whitelist(methods=["GET"])
def download_offer_letter(name: str) -> None:
	"""The offer letter as a PDF download."""
	doc = _letter_offer(name)
	frappe.local.response.filename = f"Offer letter - {doc.applicant_name or doc.name}.pdf"
	frappe.local.response.filecontent = _render_letter(doc, as_pdf=True)
	frappe.local.response.type = "pdf"


@frappe.whitelist(methods=["POST"])
def set_offer_status(name: str, status: str) -> None:
	"""Set a sent offer's status by hand (the candidate's answer), as Desk's Status field."""
	if status not in STATUS_CHOICES:
		frappe.throw(_("Pick one of: {0}").format(", ".join(STATUS_CHOICES)))
	doc = frappe.get_doc(JOB_OFFER, name)
	doc.check_permission("write")
	if doc.docstatus != DOCSTATUS_SUBMITTED:
		frappe.throw(_("Only a submitted offer's status can be changed"))
	doc.status = status
	doc.save()


def _can_withdraw(doc) -> bool:
	return (
		doc.docstatus < DOCSTATUS_CANCELLED
		and doc.status not in (JOB_OFFER_ACCEPTED, JOB_OFFER_CANCELLED)
		and bool(frappe.has_permission(JOB_OFFER, "cancel", doc=doc))
	)


def _can_revise(doc) -> bool:
	return (
		doc.docstatus > 0
		and doc.status != JOB_OFFER_ACCEPTED
		and not frappe.db.exists(JOB_OFFER, {"amended_from": doc.name})
		and bool(frappe.has_permission(JOB_OFFER, "create"))
		and (
			doc.docstatus == DOCSTATUS_CANCELLED or bool(frappe.has_permission(JOB_OFFER, "cancel", doc=doc))
		)
	)


@frappe.whitelist(methods=["POST"])
def withdraw_offer(name: str, reason: str | None = None) -> dict:
	"""Withdraw an offer the candidate has not accepted: a draft is discarded, a sent offer
	cancelled. `emailed` tells the page to offer an email to the candidate."""
	doc = frappe.get_doc(JOB_OFFER, name)
	if not _can_withdraw(doc):
		frappe.throw(_("This offer cannot be withdrawn"), frappe.PermissionError)
	emailed = doc.docstatus == DOCSTATUS_SUBMITTED and doc.status == JOB_OFFER_AWAITING
	doc.flags.nh_withdraw_reason = reason
	if doc.docstatus == DOCSTATUS_SUBMITTED:
		doc.cancel()
	else:
		doc.discard()
	return {"emailed": emailed}


@frappe.whitelist(methods=["POST"])
def revise_offer(name: str) -> str:
	"""A new draft of the offer (Desk's Amend), the old one cancelled if it was sent. The
	draft needs approval again. Returns its name."""
	doc = frappe.get_doc(JOB_OFFER, name)
	if not _can_revise(doc):
		frappe.throw(_("This offer cannot be revised"), frappe.PermissionError)
	if doc.docstatus == DOCSTATUS_SUBMITTED:
		doc.flags.nh_revising = True
		doc.cancel()
	revision = frappe.copy_doc(doc)
	# copy_doc keeps the cancelled original's docstatus.
	revision.docstatus = 0
	revision.amended_from = doc.name
	revision.status = JOB_OFFER_DRAFT
	revision.insert()
	return revision.name


@frappe.whitelist(methods=["POST"])
def request_approval(name: str) -> None:
	doc = frappe.get_doc(JOB_OFFER, name)
	doc.check_permission("write")
	approval.request(doc)


@frappe.whitelist(methods=["POST"])
def approve(name: str, note: str | None = None) -> None:
	approval.approve(_get_offer(name), note)


@frappe.whitelist(methods=["POST"])
def send_back(name: str, note: str | None = None) -> None:
	approval.send_back(_get_offer(name), note)


@frappe.whitelist(methods=["POST"])
def submit_offer(name: str) -> None:
	"""Submit the offer as Desk's Submit does. With approval on, only an approved offer."""
	frappe.get_doc(JOB_OFFER, name).submit()


@frappe.whitelist(methods=["GET"])
def get_waiting_offers(limit: int = 5) -> dict:
	"""The offers waiting for the user's approval, oldest request first. Read without
	permissions: an approver may lack Job Offer read, and only their own turns are listed."""
	if not approval.enabled():
		return {"total": 0, "rows": []}
	offers = approval.with_logs(
		frappe.get_all(
			JOB_OFFER,
			filters={"docstatus": 0, approval.STATUS_FIELD: OFFER_APPROVAL_WAITING},
			fields=[
				"name",
				"owner",
				"job_applicant",
				"applicant_name",
				"designation",
				"docstatus",
				"modified",
				approval.STATUS_FIELD,
				approval.STEP_FIELD,
				approval.CHAIN_FIELD,
			],
			order_by="modified asc",
			limit=MAX_WAITING_SCAN,
		)
	)
	turns = approval.my_turns(offers)
	mine = []
	for offer in offers:
		if offer.name not in turns:
			continue
		asked = approval.current_round(offer)
		step = approval.chain(offer)[cint(offer.get(approval.STEP_FIELD)) - 1]
		mine.append(
			{
				"name": offer.name,
				"applicant_name": offer.applicant_name,
				"designation": offer.designation,
				"step_name": step.get("step_name"),
				"asked_by": get_fullname(asked[0].user) if asked else None,
				"since": asked[-1].on if asked else offer.modified,
			}
		)
	mine.sort(key=lambda row: str(row["since"]))
	return {"total": len(mine), "rows": mine[: page_size(limit, 20)]}


def _list_filters(
	column: str | None = None,
	search: str | None = None,
	department: str | list | None = None,
	designation: str | list | None = None,
	approval_status: str | None = None,
	conditions: str | list | None = None,
) -> tuple[list, list | None]:
	if column and column not in COLUMNS:
		frappe.throw(_("Unknown offer column: {0}").format(column))
	if approval_status and approval_status not in APPROVAL_FILTERS:
		frappe.throw(_("Unknown approval status: {0}").format(approval_status))
	filters, or_filters = COLUMNS[column] if column else ([], None)
	filters = list(filters)
	if search and search.strip():
		filters.append(["applicant_name", "like", like_pattern(search.strip())])
	if departments := as_list(department):
		filters.append(["department", "in", departments])
	if designations := as_list(designation):
		filters.append(["designation", "in", designations])
	if approval_status:
		filters += APPROVAL_FILTERS[approval_status]
	rows = frappe.parse_json(conditions) if isinstance(conditions, str) else conditions
	return filters + field_filters(JOB_OFFER, rows, SKIPPED_FILTER_FIELDS), or_filters


@frappe.whitelist(methods=["GET"])
def get_offers(
	column: str | None = None,
	search: str | None = None,
	department: str | list | None = None,
	designation: str | list | None = None,
	approval_status: str | None = None,
	conditions: str | list | None = None,
	sort: str = "last_updated",
	order: str = "desc",
	limit: int = 20,
	offset: int = 0,
) -> dict:
	"""One page of offers, for the list and for one column of the board."""
	check_read(JOB_OFFER)
	return offer_page(
		column,
		search,
		department,
		designation,
		approval_status,
		conditions,
		sort,
		order,
		offset,
		page_size(limit),
	)


def offer_page(
	column: str | None = None,
	search: str | None = None,
	department: str | list | None = None,
	designation: str | list | None = None,
	approval_status: str | None = None,
	conditions: str | list | None = None,
	sort: str = "last_updated",
	order: str = "desc",
	offset: int = 0,
	limit: int = 20,
) -> dict:
	"""One page of the list, as `get_offers` and Export read it."""
	if sort not in SORTS or order not in ORDERS:
		frappe.throw(_("Unknown sort"))
	if sort == "ctc" and not can_see_pay():
		sort = "last_updated"
	filters, or_filters = _list_filters(column, search, department, designation, approval_status, conditions)
	rows = frappe.get_list(
		JOB_OFFER,
		fields=LIST_FIELDS,
		filters=filters,
		or_filters=or_filters,
		order_by=f"{SORTS[sort]} {order}, name {order}",
		limit_start=max(cint(offset), 0),
		limit_page_length=limit + 1,
	)
	page = paged(rows, limit)
	return {**page, "rows": _list_rows(page["rows"])}


@frappe.whitelist(methods=["GET"])
def get_offers_count(
	column: str | None = None,
	search: str | None = None,
	department: str | list | None = None,
	designation: str | list | None = None,
	approval_status: str | None = None,
	conditions: str | list | None = None,
	exact: bool = False,
) -> dict:
	"""The number of offers `get_offers` lists with the same filters. See `list_count`."""
	check_read(JOB_OFFER)
	filters, or_filters = _list_filters(column, search, department, designation, approval_status, conditions)
	return list_count(JOB_OFFER, filters, or_filters, exact=exact)


@frappe.whitelist(methods=["GET"])
def get_offers_summary(
	search: str | None = None,
	department: str | list | None = None,
	designation: str | list | None = None,
	approval_status: str | None = None,
	conditions: str | list | None = None,
) -> dict:
	"""Per-column counts with the page's filters, and the tiles."""
	check_read(JOB_OFFER)
	columns = {}
	for column in COLUMNS:
		filters, or_filters = _list_filters(
			column, search, department, designation, approval_status, conditions
		)
		columns[column] = count(JOB_OFFER, filters, or_filters)
	since = getdate(today()) - timedelta(days=ACCEPTANCE_DAYS - 1)
	answered = [["docstatus", "<", DOCSTATUS_CANCELLED], ["offer_date", ">=", since]]
	accepted = count(JOB_OFFER, [*answered, ["status", "=", JOB_OFFER_ACCEPTED]])
	rejected = count(JOB_OFFER, [*answered, ["status", "=", JOB_OFFER_REJECTED]])
	return {
		"columns": columns,
		"approval_enabled": approval.enabled(),
		"waiting_approval": count(JOB_OFFER, [["docstatus", "=", 0], *APPROVAL_FILTERS["waiting"]]),
		"waiting_for_me": get_waiting_offers(1)["total"],
		"ready": count(JOB_OFFER, *COLUMNS["ready"]),
		"accepted": accepted,
		"answered": accepted + rejected,
		"acceptance_days": ACCEPTANCE_DAYS,
	}


def _list_rows(rows: list) -> list[dict]:
	"""Each offer with its column, its job's pay range, its owner and, for an offer waiting
	for approval, the waiting step and whether the user may approve it."""
	jobs = _jobs_of(row.job_applicant for row in rows)
	owners = user_info(row.owner for row in rows)
	enabled = approval.enabled()
	waiting_rows = [row for row in rows if row.get(approval.STATUS_FIELD) == OFFER_APPROVAL_WAITING]
	turns = approval.my_turns(approval.with_logs(waiting_rows)) if enabled else set()
	see_pay = can_see_pay()
	result = []
	for row in rows:
		job = jobs.get(row.job_applicant) or {}
		column = _column_of(row)
		if not enabled:
			row[approval.STATUS_FIELD] = None
		waiting = row.get(approval.STATUS_FIELD) == OFFER_APPROVAL_WAITING and row.docstatus == 0
		steps = approval.chain(row) if waiting else []
		step = cint(row.get(approval.STEP_FIELD))
		result.append(
			{
				"name": row.name,
				"job_applicant": row.job_applicant,
				"applicant_name": row.applicant_name,
				"designation": row.designation,
				"department": row.department,
				"status": row.status,
				"docstatus": row.docstatus,
				"column": column,
				"approval_status": row.get(approval.STATUS_FIELD) or None,
				"waiting_step": steps[step - 1].get("step_name") if 1 <= step <= len(steps) else None,
				"my_turn": waiting and row.name in turns,
				"ctc": row.ctc if see_pay else None,
				"currency": row.currency,
				"number_format": number_format(row.currency),
				"offer_date": row.offer_date,
				"date_of_joining": row.date_of_joining,
				"modified": row.modified,
				"owner": owners.get(row.owner) or {"user": row.owner, "full_name": row.owner, "image": None},
				"job": job.get("job_title"),
				"pay_range": job.get("range") if see_pay else None,
			}
		)
	return result


def _column_of(row) -> str:
	if row.docstatus == DOCSTATUS_CANCELLED or row.status == JOB_OFFER_CANCELLED:
		return "cancelled"
	if row.status == JOB_OFFER_ACCEPTED:
		return "accepted"
	if row.status == JOB_OFFER_REJECTED:
		return "rejected"
	if row.docstatus == DOCSTATUS_SUBMITTED:
		return "awaiting" if row.status == JOB_OFFER_AWAITING else "ready"
	approved = row.get(approval.STATUS_FIELD) == OFFER_APPROVAL_APPROVED
	return "ready" if approved or row.status == JOB_OFFER_READY else "draft"


def _jobs_of(applicants) -> dict[str, dict]:
	"""The job of each applicant, with its pay range: what the offer is judged against.
	Read without permissions: the title and pay range of the offer's own job only."""
	applicants = sorted({name for name in applicants if name})
	if not applicants:
		return {}
	job_of = dict(
		frappe.get_all(
			JOB_APPLICANT, filters={"name": ["in", applicants]}, fields=["name", "job_title"], as_list=True
		)
	)
	jobs = {
		job.name: job
		for job in frappe.get_all(
			JOB_OPENING,
			filters={"name": ["in", sorted({job for job in job_of.values() if job})]},
			fields=["name", "job_title", "lower_range", "upper_range", "currency", "salary_per"],
		)
	}
	result = {}
	see_pay = _can_read(JOB_OPENING, SALARY_FIELDS)
	for applicant, name in job_of.items():
		job = jobs.get(name)
		if not job:
			continue
		amounts = [value for value in (job.lower_range, job.upper_range) if value and see_pay]
		result[applicant] = {
			"job_title": job.job_title,
			"range": {
				"lower": job.lower_range or None,
				"upper": job.upper_range or None,
				"currency": job.currency,
				"per": job.salary_per,
				"number_format": number_format(job.currency),
			}
			if amounts
			else None,
		}
	return result
