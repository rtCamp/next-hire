"""Daily job approval reminders. Each sends nothing while its switch is off."""

import frappe
from frappe import _
from frappe.utils import add_months, cint, getdate, today

from next_hire.utils.constants import JOB_OPENING, JOB_OPENING_DRAFT, JOB_OPENING_OPEN
from next_hire.utils.job_approval import (
	ADMINISTRATOR,
	EVENT_REMINDED,
	EVENT_STILL_NEEDED,
	_add_row,
	_holidays,
	_is_working_day,
	_notify,
	_rows_by_job,
	_state,
	_working_days,
	approvers,
	enabled,
)
from next_hire.utils.settings import get_settings


def send_approval_reminders() -> None:
	"""Approvers hear about each job still waiting for approval (not sent back) once it has
	waited `job_approval_reminder_days` working days, and again every working day after."""
	settings = get_settings()
	if not enabled() or not cint(settings.job_approval_reminder):
		return
	after = max(cint(settings.job_approval_reminder_days), 1)
	current = getdate(today())
	users = approvers()
	jobs = frappe.get_all(
		JOB_OPENING,
		filters={"status": JOB_OPENING_DRAFT},
		fields=["name", "job_title", "company", "owner", "creation"],
	)
	rows = _rows_by_job([job.name for job in jobs])
	for job in jobs:
		state = _state(job, rows.get(job.name, []))
		if state.decision:
			# Sent back: whoever asked acts next, not the approvers.
			continue
		holidays = _holidays(job.company)
		if not _is_working_day(current, holidays):
			continue
		since = getdate(state.asked_on or job.creation)
		waited = _working_days(since, current, holidays)
		if waited >= after:
			_notify(
				users,
				job,
				_("The job {job} still needs your approval"),
				sender=ADMINISTRATOR,
			)


def send_review_reminders() -> None:
	"""Approvers are asked whether each open job is still needed every `job_review_months`
	months, counted from its opening, the last reminder or the last confirmation. The job
	stays open whatever the answer: only a person closes it."""
	settings = get_settings()
	if not cint(settings.job_review_reminder):
		return
	months = max(cint(settings.job_review_months), 1)
	current = getdate(today())
	users = approvers()
	jobs = frappe.get_all(
		JOB_OPENING,
		filters={"status": JOB_OPENING_OPEN},
		fields=["name", "job_title", "posted_on", "creation", "custom_nh_opened_on"],
	)
	rows = _rows_by_job([job.name for job in jobs], (EVENT_REMINDED, EVENT_STILL_NEEDED))
	for job in jobs:
		state = _state(job, rows.get(job.name, []))
		since = max(
			getdate(day)
			for day in (
				job.custom_nh_opened_on or job.posted_on or job.creation,
				state.reminded_on,
				state.confirmed_on,
			)
			if day
		)
		if current < getdate(add_months(since, months)):
			continue
		_add_row(job.name, EVENT_REMINDED)
		_notify(
			users,
			job,
			_("Please confirm whether the job {job} is still needed"),
			sender=ADMINISTRATOR,
		)
