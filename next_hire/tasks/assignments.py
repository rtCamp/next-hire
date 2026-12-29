"""Rejects candidates who missed their assignment deadline."""

import frappe
from frappe.utils import now_datetime

from next_hire.api.candidates import MAX_BULK_CANDIDATES, _rejection_template, reject
from next_hire.utils.constants import JOB_APPLICANT, REJECTION_REASON
from next_hire.utils.settings import closed_statuses, get_settings

# Candidates one run rejects; the next run takes the rest.
MAX_MISSED_ASSIGNMENTS = 500


def reject_missed_assignments() -> None:
	"""Reject candidates past their assignment deadline who sent no links, as `reject` does. Off
	while no reason is set."""
	settings = get_settings()
	reason = settings.get("assignment_missed_reason") or settings.get("default_rejection_reason")
	if not settings.assignment_stage or not reason or not frappe.db.exists(REJECTION_REASON, reason):
		return
	names = frappe.get_all(
		JOB_APPLICANT,
		filters=[
			["custom_nh_stage", "=", settings.assignment_stage],
			["status", "not in", closed_statuses()],
			# Frappe compares an empty date as 0001-01-01: without this, every candidate
			# without a deadline would count as late.
			["custom_nh_assignment_deadline", "is", "set"],
			["custom_nh_assignment_deadline", "<", now_datetime()],
			# A candidate who sent their work waits for HR, even when HR is late to move them.
			["custom_nh_assignment_link", "is", "not set"],
		],
		order_by="custom_nh_assignment_deadline asc",
		pluck="name",
		limit=MAX_MISSED_ASSIGNMENTS,
	)
	send_email = bool(_rejection_template(reason))
	for start in range(0, len(names), MAX_BULK_CANDIDATES):
		result = reject(names[start : start + MAX_BULK_CANDIDATES], reason, send_email=send_email)
		frappe.db.commit()
		for row in result["failed"]:
			frappe.log_error(
				title=f"Next Hire: missed assignment of {row['name']} not rejected", message=row["error"]
			)
