import frappe

from next_hire.utils.constants import (
	HIRING_MANAGERS_FIELD,
	HR_STAFF_ROLES,
	INTERVIEW,
	INTERVIEW_DETAIL,
	JOB_APPLICANT,
	JOB_HIRING_MANAGER,
	JOB_OPENING,
)


def applicant_log_has_permission(doc, ptype: str = "read", user: str | None = None) -> bool:
	"""A Stage Log or Status Log is readable only with read on its Job Applicant."""
	if not doc.applicant:
		return True
	return bool(frappe.has_permission(JOB_APPLICANT, "read", doc=doc.applicant, user=user))


def interview_notes_has_permission(doc, ptype: str = "read", user: str | None = None) -> bool:
	"""HR staff see every transcript; anyone else only those of interviews they are on the
	panel of, or of jobs they are a hiring manager of. Stock HRMS lets the Interviewer role
	read every Interview, so the link alone limits nothing."""
	user = user or frappe.session.user
	if is_hr_staff(user):
		return True
	on_panel = frappe.db.exists(
		INTERVIEW_DETAIL, {"parent": doc.interview, "parenttype": INTERVIEW, "interviewer": user}
	)
	return bool(
		on_panel
		or (
			doc.job_opening
			and frappe.db.exists(
				JOB_HIRING_MANAGER,
				{
					"parent": doc.job_opening,
					"parenttype": JOB_OPENING,
					"parentfield": HIRING_MANAGERS_FIELD,
					"user": user,
				},
			)
		)
	)


def is_hr_staff(user: str) -> bool:
	return bool(set(HR_STAFF_ROLES) & set(frappe.get_roles(user)))
