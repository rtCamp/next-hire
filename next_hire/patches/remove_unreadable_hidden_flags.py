import frappe

from next_hire.utils import applicant_match
from next_hire.utils.constants import JOB_APPLICANT, JOB_OPENING, JOB_OPENING_CLOSED
from next_hire.utils.resume_check import has_words
from next_hire.utils.settings import closed_statuses


def execute():
	"""Hidden-text flags on bullets or dots, which say nothing to a model, and the match they halved.
	Only active candidates on a job that is not closed, as scoring with AI counts them."""
	rows = frappe.get_all(
		JOB_APPLICANT,
		filters={
			"custom_nh_resume_flags": ["like", '%"hidden"%'],
			"status": ["not in", closed_statuses()],
		},
		fields=["name", "job_title", "custom_nh_resume_flags"],
	)
	jobs = {row.job_title for row in rows if row.job_title}
	closed_jobs = set(
		frappe.get_all(
			JOB_OPENING,
			filters={"name": ["in", list(jobs) or [""]], "status": JOB_OPENING_CLOSED},
			pluck="name",
		)
	)
	for row in rows:
		if row.job_title in closed_jobs:
			continue
		flags = frappe.parse_json(row.custom_nh_resume_flags) or []
		kept = [flag for flag in flags if flag.get("kind") != "hidden" or has_words(flag.get("text") or "")]
		if len(kept) == len(flags):
			continue
		frappe.db.set_value(
			JOB_APPLICANT, row.name, "custom_nh_resume_flags", frappe.as_json(kept), update_modified=False
		)
		applicant_match.enqueue(row.name, parse=False)
