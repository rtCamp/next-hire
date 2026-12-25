import frappe

from next_hire.utils.constants import JOB_OPENING, JOB_OPENING_OPEN
from next_hire.utils.job_approval import never_opened


def execute():
	"""Opened On of jobs that never opened. An earlier migrate filled every empty one with the
	posted date, Draft and Approved jobs too."""
	for job in frappe.get_all(
		JOB_OPENING,
		filters={"status": ["!=", JOB_OPENING_OPEN], "custom_nh_opened_on": ["is", "set"]},
		fields=["name"],
	):
		if never_opened(job):
			frappe.db.set_value(JOB_OPENING, job.name, "custom_nh_opened_on", None, update_modified=False)
