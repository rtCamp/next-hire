"""Daily overdue-stage reminders and hourly feedback reminders."""

from collections import defaultdict
from datetime import timedelta

import frappe
from frappe import _
from frappe.utils import cint, now_datetime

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
from next_hire.utils.pipeline import email_context, stage_team
from next_hire.utils.settings import closed_statuses

# A failed send leaves no Communication behind that would hold back the next try for a day.
REMINDER_SAVEPOINT = "nh_feedback_reminder"


def send_overdue_reminders() -> None:
	"""Once a day, tell each stage's team about candidates who passed the stage's time limit.

	Each candidate is reminded about once per stage: a candidate who already has this
	reminder since entering the stage is skipped, so a team is not mailed every day for
	the same overdue candidate. Only open jobs with a reminder template, and only
	candidates still in the process (not Accepted or Rejected).
	"""
	jobs = frappe.get_all(
		JOB_OPENING,
		filters={"status": JOB_OPENING_OPEN, "custom_nh_reminder_email_template": ["is", "set"]},
		fields=["name", "custom_nh_reminder_email_template as template"],
	)
	if not jobs:
		return
	templates = {job.name: job.template for job in jobs}
	limits = defaultdict(dict)
	for row in frappe.get_all(
		JOB_OPENING_STAGE,
		fields=["parent", "stage", "time_limit"],
		filters={"parent": ["in", list(templates)], "parenttype": JOB_OPENING, "time_limit": [">", 0]},
	):
		limits[row.parent][row.stage] = cint(row.time_limit)

	now = now_datetime()
	for job, stages in limits.items():
		for stage, days in stages.items():
			team = stage_team(job, stage)
			if not team:
				continue
			for name, since in frappe.get_all(
				JOB_APPLICANT,
				filters={
					"job_title": job,
					"custom_nh_stage": stage,
					"custom_nh_stage_since": ["<", now - timedelta(days=days)],
					"status": ["not in", closed_statuses()],
				},
				fields=["name", "custom_nh_stage_since"],
				as_list=True,
			):
				if frappe.db.exists(
					COMMUNICATION,
					{
						"reference_doctype": JOB_APPLICANT,
						"reference_name": name,
						"email_template": templates[job],
						"creation": [">=", since],
					},
				):
					continue
				doc = frappe.get_doc(JOB_APPLICANT, name)
				try:
					send_template(
						templates[job],
						team,
						email_context(doc, None),
						JOB_APPLICANT,
						name,
						check_permission=False,
					)
				except Exception:
					frappe.log_error(f"Next Hire: overdue reminder for {name}")


def send_feedback_reminders() -> None:
	"""Every hour: remind the interviewers who owe feedback on a Pending interview that
	ended at least REMIND_AFTER ago, held in the last REMIND_DAYS days. Each gets HR
	Settings' feedback reminder template at most once a day per interview, a Remind
	click included (`reminded_recently`). Off unless HR Settings sends feedback reminders."""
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
	for interview, emails in due_reminders(now_datetime(), template).items():
		frappe.db.savepoint(REMINDER_SAVEPOINT)
		try:
			doc = frappe.get_doc(INTERVIEW, interview)
			send_template(
				template, emails, reminder_context(doc), INTERVIEW, interview, check_permission=False
			)
		except Exception:
			frappe.db.rollback(save_point=REMINDER_SAVEPOINT)
			frappe.log_error(title=_("Feedback reminder failed for {0}").format(interview))
