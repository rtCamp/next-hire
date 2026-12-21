"""Job Offers made from the Candidate page: one active offer per candidate, job and
designation, and the values a new offer starts with.

HRMS already refuses a second active offer for the same email, whatever the job. Next
Hire checks the candidate's own job and designation first, so Create job offer can say
which offer exists before the form opens, in Desk and in the app (`validate`).
"""

import frappe
from erpnext.setup.doctype.terms_and_conditions.terms_and_conditions import get_terms_and_conditions
from frappe import _
from frappe.utils import get_link_to_form, today

from next_hire.utils.constants import (
	COMPANY,
	DOCSTATUS_SUBMITTED,
	HOLIDAY_LIST,
	JOB_APPLICANT,
	JOB_OFFER,
	JOB_OFFER_CANCELLED,
	JOB_OFFER_DRAFT,
	JOB_OFFER_REJECTED,
	JOB_OFFER_TERM,
	JOB_OFFER_TERM_TEMPLATE,
	JOB_OPENING,
	LEAVE_POLICY,
	TERMS_AND_CONDITIONS,
)
from next_hire.utils.settings import get_settings

# An offer in one of these states is over: the candidate can get another one.
CLOSED_OFFER_STATUSES = (JOB_OFFER_REJECTED, JOB_OFFER_CANCELLED)
OFFER_FIELDS = ["name", "status", "docstatus", "offer_date", "designation", "job_applicant"]


def existing_offer(
	applicant: str, designation: str | None = None, exclude: str | None = None
) -> frappe._dict | None:
	"""The candidate's open offer for their job opening and designation, or None.

	It looks at every application of the same email to the same job, so a candidate who
	applied twice does not get two offers. `designation` defaults to the candidate's.
	`exclude` leaves out the offer being saved. Read without permissions: only whether
	the offer exists, for the check."""
	fields = frappe.db.get_value(
		JOB_APPLICANT, applicant, ["email_id", "job_title", "designation"], as_dict=True
	)
	if not fields:
		return None
	designation = designation or fields.designation
	applicants = (
		frappe.get_all(
			JOB_APPLICANT,
			filters={"email_id": fields.email_id, "job_title": fields.job_title},
			pluck="name",
		)
		if fields.email_id and fields.job_title
		else [applicant]
	)
	filters = {
		"job_applicant": ["in", applicants],
		"designation": designation,
		"docstatus": ["!=", 2],
		"status": ["not in", CLOSED_OFFER_STATUSES],
	}
	if exclude:
		filters["name"] = ["!=", exclude]
	return frappe.db.get_value(JOB_OFFER, filters, OFFER_FIELDS, as_dict=True, order_by="creation desc")


def validate_job_offer(doc, method=None) -> None:
	"""Refuse a second open offer to the candidate for the same job and designation."""
	if not doc.job_applicant or doc.status in CLOSED_OFFER_STATUSES:
		return
	other = existing_offer(doc.job_applicant, doc.designation, exclude=doc.name)
	if other:
		frappe.throw(offer_exists_message(other, doc.job_applicant), title=_("Job Offer exists"))


def offer_exists_message(offer: frappe._dict, applicant: str) -> str:
	name, job = frappe.db.get_value(JOB_APPLICANT, applicant, ["applicant_name", "job_title"]) or (None, None)
	job_title = (job and frappe.db.get_value(JOB_OPENING, job, "job_title")) or job
	return _("Job Offer {0} already exists for {1} as {2} on {3}").format(
		get_link_to_form(JOB_OFFER, offer.name),
		frappe.bold(name or applicant),
		frappe.bold(offer.designation or _("no designation")),
		frappe.bold(job_title or _("no job")),
	)


def offer_defaults(applicant: str) -> dict:
	"""What a new Job Offer to the candidate starts with: the candidate, their designation,
	the job's company and today, as a draft; then what the last
	submitted offer of that company and designation used (else of the company): its
	term template and rows, terms and conditions, letter head and print heading. Without
	one, the company's letter head and the only template or HR terms the site has."""
	fields = frappe.db.get_value(
		JOB_APPLICANT, applicant, ["applicant_name", "email_id", "designation", "job_title"], as_dict=True
	)
	company = frappe.db.get_value(JOB_OPENING, fields.job_title, "company") if fields.job_title else None
	company = company or frappe.defaults.get_user_default("Company")
	offer = {
		"job_applicant": applicant,
		"applicant_name": fields.applicant_name,
		"applicant_email": fields.email_id,
		"designation": fields.designation,
		"company": company,
		"offer_date": today(),
		"status": JOB_OFFER_DRAFT,
	}
	letter = get_settings().offer_letter_print_format
	if letter:
		offer["offer_letter_print_format"] = letter
	# Desk's form leaves a field empty for a user who cannot read its doctype. The holiday
	# list is the company's own, else the newest; the leave policy the newest submitted one.
	if frappe.has_permission(HOLIDAY_LIST, "read"):
		own = company and frappe.db.get_value(COMPANY, company, "default_holiday_list")
		if holiday_list := own or _latest(HOLIDAY_LIST, {}):
			offer["holiday_list"] = holiday_list
	if frappe.has_permission(LEAVE_POLICY, "read"):
		if leave_policy := _latest(LEAVE_POLICY, {"docstatus": DOCSTATUS_SUBMITTED}):
			offer["leave_policy"] = leave_policy
	return {**offer, **_offer_paperwork(offer)}


def _latest(doctype: str, filters: dict) -> str | None:
	latest = frappe.get_list(doctype, filters=filters, pluck="name", order_by="creation desc", limit=1)
	return latest[0] if latest else None


def _offer_paperwork(offer: dict) -> dict:
	"""The term template, terms and conditions, letter head and print heading of the
	last submitted offer for the company and designation, else of the company, else
	the site's only ones. The template's rows fill the offer terms; without a template,
	the last offer's term names with empty values, so no other candidate's figures
	are copied. Only what the user may read is taken: the last offer through
	`get_list`, the template and the terms behind their read permission. The terms
	text is rendered against the new offer, as picking the terms in Desk does."""
	company, designation = offer["company"], offer["designation"]
	last = _last_offer(company, designation) or _last_offer(company)
	template = select_terms = None
	if frappe.has_permission(JOB_OFFER_TERM_TEMPLATE, "read"):
		template = (last and last.job_offer_term_template) or _only(JOB_OFFER_TERM_TEMPLATE)
	if frappe.has_permission(TERMS_AND_CONDITIONS, "read"):
		select_terms = (last and last.select_terms) or _only(TERMS_AND_CONDITIONS, {"hr": 1, "disabled": 0})
	letter_head = (last and last.letter_head) or (
		company and frappe.db.get_value(COMPANY, company, "default_letter_head")
	)
	return {
		"job_offer_term_template": template,
		"offer_terms": _term_rows(template, last),
		"select_terms": select_terms,
		"terms": get_terms_and_conditions(select_terms, offer) if select_terms else None,
		"letter_head": letter_head or None,
		"select_print_heading": (last and last.get("select_print_heading")) or None,
	}


def _last_offer(company: str | None, designation: str | None = None) -> frappe._dict | None:
	"""The last submitted offer the user may read, with its paperwork fields."""
	if not company or not frappe.has_permission(JOB_OFFER, "read"):
		return None
	filters = {"docstatus": 1, "company": company}
	if designation:
		filters["designation"] = designation
	fields = ["name", "job_offer_term_template", "select_terms", "letter_head"]
	if frappe.get_meta(JOB_OFFER).has_field("select_print_heading"):
		fields.append("select_print_heading")
	rows = frappe.get_list(
		JOB_OFFER,
		filters=filters,
		fields=fields,
		order_by="offer_date desc, creation desc",
		limit=1,
	)
	return rows[0] if rows else None


def _only(doctype: str, filters: dict | None = None) -> str | None:
	"""The one record of the doctype, when the site has exactly one."""
	names = frappe.get_all(doctype, filters=filters, pluck="name", limit=2)
	return names[0] if len(names) == 1 else None


def _term_rows(template: str | None, last: frappe._dict | None) -> list[dict]:
	if template:
		return frappe.get_all(
			JOB_OFFER_TERM,
			filters={"parent": template, "parenttype": JOB_OFFER_TERM_TEMPLATE},
			fields=["offer_term", "value"],
			order_by="idx asc",
		)
	if last:
		terms = frappe.get_all(
			JOB_OFFER_TERM,
			filters={"parent": last.name, "parenttype": JOB_OFFER},
			pluck="offer_term",
			order_by="idx asc",
		)
		return [{"offer_term": term, "value": None} for term in terms]
	return []
