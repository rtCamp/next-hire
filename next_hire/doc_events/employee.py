import frappe

from next_hire.utils.constants import JOB_APPLICANT
from next_hire.utils.pipeline import log_status_change


def before_insert(doc, method=None):
	if doc.get("job_applicant"):
		doc.flags.applicant_status = frappe.db.get_value(JOB_APPLICANT, doc.job_applicant, "status")


def after_insert(doc, method=None):
	# HRMS sets the hired applicant to Accepted with `db.set_value`, which skips the Job Applicant hooks.
	before = doc.flags.applicant_status
	if not before:
		return
	after = frappe.db.get_value(JOB_APPLICANT, doc.job_applicant, "status")
	if after and after != before:
		log_status_change(doc.job_applicant, before, after)
