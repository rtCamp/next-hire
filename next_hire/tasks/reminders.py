"""Daily overdue-stage reminders and hourly feedback reminders."""

import frappe
from frappe import _
from frappe.utils import cint, now_datetime

from next_hire.utils import overdue_criterion
from next_hire.utils.constants import (
	COMMUNICATION,
	HR_SETTINGS,
	INTERVIEW,
	JOB_APPLICANT,
	JOB_OPENING,
	JOB_OPENING_OPEN,
	JOB_OPENING_STAGE,
)
from next_hire.utils.email import send_template
from next_hire.utils.feedback import due_reminders, reminder_context
from next_hire.utils.pipeline import email_context, split_emails
from next_hire.utils.settings import closed_statuses

# A failed send leaves no Communication behind that would hold back the next try for a day.
REMINDER_SAVEPOINT = "nh_feedback_reminder"


def send_overdue_reminders() -> None:
	"""Tell each stage's team about candidates past the stage's time limit, once per stage entry."""
	jobs = frappe.get_all(
		JOB_OPENING,
		filters={"status": JOB_OPENING_OPEN, "custom_nh_reminder_email_template": ["is", "set"]},
		fields=["name", "custom_nh_reminder_email_template as template"],
	)
	if not jobs:
		return
	templates = {job.name: job.template for job in jobs}
	limits, teams = {}, {}
	for row in frappe.get_all(
		JOB_OPENING_STAGE,
		fields=["parent", "stage", "time_limit", "team"],
		filters={"parent": ["in", list(templates)], "parenttype": JOB_OPENING, "time_limit": [">", 0]},
	):
		if team := split_emails(row.team):
			limits[(row.parent, row.stage)] = cint(row.time_limit)
			teams[(row.parent, row.stage)] = team
	if not limits:
		return

	applicant = frappe.qb.DocType(JOB_APPLICANT)
	overdue = (
		frappe.qb.from_(applicant)
		.select(
			applicant.name, applicant.job_title, applicant.custom_nh_stage, applicant.custom_nh_stage_since
		)
		.where(overdue_criterion(applicant, limits, now_datetime()))
		.where(applicant.status.notin(closed_statuses()))
		.run(as_dict=True)
	)
	if not overdue:
		return
	last_sent = {}
	for row in frappe.get_all(
		COMMUNICATION,
		filters={
			"reference_doctype": JOB_APPLICANT,
			"reference_name": ["in", [row.name for row in overdue]],
			"email_template": ["in", list(set(templates.values()))],
			# A reminder sent before the candidate's stage started does not count.
			"creation": [">=", min(row.custom_nh_stage_since for row in overdue)],
		},
		fields=["reference_name", "email_template", "creation"],
		order_by="creation asc",
	):
		last_sent[(row.reference_name, row.email_template)] = row.creation

	for row in overdue:
		template = templates[row.job_title]
		if (sent := last_sent.get((row.name, template))) and sent >= row.custom_nh_stage_since:
			continue
		frappe.db.savepoint(REMINDER_SAVEPOINT)
		try:
			doc = frappe.get_doc(JOB_APPLICANT, row.name)
			send_template(
				template,
				teams[(row.job_title, row.custom_nh_stage)],
				email_context(doc, None),
				JOB_APPLICANT,
				row.name,
				check_permission=False,
			)
		except Exception:
			frappe.db.rollback(save_point=REMINDER_SAVEPOINT)
			frappe.log_error(f"Next Hire: overdue reminder for {row.name}")


def send_feedback_reminders() -> None:
	"""Every hour: remind the interviewers who owe feedback on a Pending interview that
	ended at least REMIND_AFTER ago, held in the last REMIND_DAYS days. Each gets HR
	Settings' feedback reminder template at most once a day per interview, a Remind
	click included. Off unless HR Settings sends feedback reminders."""
	settings = frappe.db.get_value(
		HR_SETTINGS,
		None,
		["send_interview_feedback_reminder", "feedback_reminder_notification_template"],
		as_dict=True,
	)
	if not (settings and cint(settings.send_interview_feedback_reminder)):
		return
	template = settings.feedback_reminder_notification_template
	if not template:
		return
	for interview, emails in due_reminders(now_datetime()).items():
		frappe.db.savepoint(REMINDER_SAVEPOINT)
		try:
			doc = frappe.get_doc(INTERVIEW, interview)
			send_template(
				template, emails, reminder_context(doc), INTERVIEW, interview, check_permission=False
			)
		except Exception:
			frappe.db.rollback(save_point=REMINDER_SAVEPOINT)
			frappe.log_error(title=_("Feedback reminder failed for {0}").format(interview))
