"""Migrate hook: keeps every site's custom fields, settings defaults and links in step."""

import frappe
from frappe.utils import getdate

from next_hire.install import (
	make_custom_fields,
	make_indexes,
	make_permissions,
	make_property_setters,
	store_settings_defaults,
)
from next_hire.utils.constants import JOB_OPENING, JOB_OPENING_CLOSED, JOB_OPENING_OPEN, VERSION
from next_hire.utils.integrations.frappe_appointment import link_existing_bookings
from next_hire.utils.job_approval import never_opened


def after_migrate():
	make_custom_fields()
	make_property_setters()
	make_permissions()
	make_indexes()
	store_settings_defaults()
	link_existing_bookings()
	fill_opened_on()


def fill_opened_on():
	"""Opened On for open and closed jobs that have none: the last time their status became
	Open (from the Version rows Track Changes keeps), else their posted date, else their
	created date. Runs after each migrate and only fills empty ones. Draft and Approved jobs
	get theirs when they open; a job closed before it opened keeps none."""
	jobs = frappe.get_all(
		JOB_OPENING,
		filters={
			"custom_nh_opened_on": ["is", "not set"],
			"status": ["in", [JOB_OPENING_OPEN, JOB_OPENING_CLOSED]],
		},
		fields=["name", "posted_on", "creation"],
	)
	jobs = [job for job in jobs if not never_opened(job)]
	if not jobs:
		return
	reopened = {}
	for row in frappe.get_all(
		VERSION,
		filters={
			"ref_doctype": JOB_OPENING,
			"docname": ["in", [job.name for job in jobs]],
			"data": ["like", '%"status"%'],
		},
		fields=["docname", "data", "creation"],
		order_by="creation asc",
	):
		changes = (frappe.parse_json(row.data) or {}).get("changed") or []
		if any(change[0] == "status" and change[2] == JOB_OPENING_OPEN for change in changes):
			reopened[row.docname] = row.creation
	for job in jobs:
		opened = reopened.get(job.name) or job.posted_on or job.creation
		frappe.db.set_value(
			JOB_OPENING, job.name, "custom_nh_opened_on", getdate(opened), update_modified=False
		)
