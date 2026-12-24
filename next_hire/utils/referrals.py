"""Referrals: the careers links a referral needs, and a draft HRMS Employee Referral for a referred
applicant. It stays a draft because anyone can put any employee in the link; HR confirms and
submits it.
"""

import frappe
from frappe.utils import today

from next_hire.utils.constants import (
	EMPLOYEE,
	EMPLOYEE_ACTIVE,
	EMPLOYEE_REFERRAL,
	EMPLOYEE_REFERRAL_SOURCE,
	JOB_APPLICANT,
	JOB_OPENING,
)
from next_hire.utils.settings import careers_job_url, get_settings


def careers_links(job: str, route: str | None) -> dict:
	"""The job's post on the careers site of Next Hire Settings (`url`, None when no site is
	set), and what a referral link needs: the query parameter and the user's own Employee,
	the default referrer."""
	url = careers_job_url(job, route)
	return {
		"url": url,
		"referral_parameter": (get_settings().referral_parameter or None) if url else None,
		"employee": frappe.db.get_value(
			EMPLOYEE, {"user_id": frappe.session.user, "status": EMPLOYEE_ACTIVE}, "name"
		),
	}


def create_referral(doc) -> None:
	"""Job Applicant after_insert. Never stops the application: a referral that cannot
	be made (an inactive referrer, no designation) is logged and skipped."""
	if doc.source != EMPLOYEE_REFERRAL_SOURCE or not doc.source_name or doc.employee_referral:
		return
	if not doc.email_id:
		return
	frappe.db.savepoint("next_hire_referral")
	try:
		referral = _existing(doc.email_id) or _new_referral(doc)
	except Exception:
		frappe.db.rollback(save_point="next_hire_referral")
		frappe.log_error(f"Next Hire: Employee Referral for {doc.name}")
		return
	if referral:
		frappe.db.set_value(JOB_APPLICANT, doc.name, "employee_referral", referral, update_modified=False)
		doc.employee_referral = referral


def _existing(email: str) -> str | None:
	"""HRMS allows one referral per email: an earlier one is linked again."""
	return frappe.db.get_value(EMPLOYEE_REFERRAL, {"email": email, "docstatus": ["!=", 2]})


def _new_referral(doc) -> str | None:
	designation = doc.designation or frappe.db.get_value(JOB_OPENING, doc.job_title, "designation")
	if not designation:
		return None
	first, _space, last = (doc.applicant_name or doc.email_id).strip().partition(" ")
	referral = frappe.get_doc(
		{
			"doctype": EMPLOYEE_REFERRAL,
			"first_name": first,
			# HRMS needs a last name; a one-word name repeats it.
			"last_name": last or first,
			"email": doc.email_id,
			"contact_no": doc.phone_number,
			"date": today(),
			"referrer": doc.source_name,
			"for_designation": designation,
			"department": frappe.db.get_value(JOB_OPENING, doc.job_title, "department"),
			"current_job_title": doc.get("custom_nh_current_title"),
			"current_employer": doc.get("custom_nh_current_company"),
			"resume": doc.resume_attachment,
			"resume_link": doc.resume_link,
		}
	)
	# The candidate may apply as Guest, who cannot create a referral; the draft only
	# records what the application already says, and HR submits it.
	referral.insert(ignore_permissions=True)
	return referral.name
