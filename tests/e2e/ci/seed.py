"""Seed a fresh Next Hire site with the baseline the Playwright e2e suite assumes.

The suite was written against the shared QA site, which a team has set up over time. A new bench
has none of it. The tests create their own records (jobs, candidates, interviews, offers). This
script creates what they cannot make cheaply through the API: the company, the logins, the
Employee records and leave balances behind them, the mail account and the Settings values.

Run (idempotent), from the bench directory:

	PYTHONPATH=$GITHUB_WORKSPACE/tests/e2e/ci \
	E2E_PASSWORD=... E2E_ENV_OUT=/tmp/e2e.env \
	bench --site test_site execute "__import__('seed').run()"

Writes KEY=VALUE lines (the variables of tests/e2e/.env.example) to E2E_ENV_OUT.

What it sets up, and why:

- Setup wizard: company, India, INR, Asia/Kolkata, a calendar-year fiscal year. No wizard user,
  so no extra person with every role shows up in the pickers.
- System Settings: time zone Asia/Kolkata and Monday as first day of the week, as on the QA site.
- Logins: HR Manager, HR User and three Interviewers. Each has an Employee record and a leave
  allocation, because Home shows the time-off balances of the user's own Employee.
- Roles are set in a second step and read back: a site hook can replace the roles of a new user
  with a role profile. A seeded Interviewer must still read Interview, Job Applicant and
  Interview Feedback, or Next Hire refuses the whole app.
- Permissions: stock HRMS gives the Interviewer no access to Job Applicant. The QA site does, so
  the rows below copy what the QA site has for the doctypes Next Hire shows. The expected salary of
  a candidate is of permission level 1 (HR Manager reads it) and the status list has the QA site's
  Waiting For Response and Declined.
- Mail: one outgoing Email Account to Mailpit (localhost:1025, no login), the default outgoing
  one, and emails are not muted. The workflow flushes the Email Queue (see mail_flush.py).
- Settings: New window 1 working day, offer expiry 7 days, a job offer reminder template and the
  default Rejection Reason E2E Reason, whose Email Template is E2E Rejection (Next Hire Settings
  and Rejection Reason), the stock HRMS feedback reminder template with the
  hourly feedback reminder off, and the stock interview reminder on (HR Settings). The Recruitment
  Funnel gets a step for each stage after the first, as the QA site has steps and a new one has none.

- Masters: the fixed records the suite reads (helpers/masters.js): branch, department, skills and
  questions, the designation, interview types, stages, the pipeline template, rejection reasons,
  leave types and the E2E Employee. Made here as the Administrator, so a parallel first run never
  races to make them, and the Employee needs no extra login.

HR Recruiter and Interviewer with Salary Access are roles of the QA site only. A bare install has
neither, so the variables of those logins are not written and their tests skip.
"""

import os

import frappe
from frappe.custom.doctype.property_setter.property_setter import make_property_setter
from frappe.permissions import add_permission, update_permission_property
from frappe.utils import getdate, today
from frappe.utils.password import update_password

PASSWORD = os.environ.get("E2E_PASSWORD", "")
BASE_URL = "http://localhost:8000"
MAIL_CATCHER_URL = "http://localhost:8025"
TIME_ZONE = "Asia/Kolkata"
COMPANY = "Harbor Talent Pvt. Ltd."
ABBR = "HT"
# The QA site keeps these users signed in on a few devices. The default of 2 lets a second
# sign-in end the suite's session.
SESSIONS = 10

HOLIDAY_LIST = "E2E Holidays"
LEAVE_TYPE = "Paid Time off"
LEAVE_DAYS = 12

MAIL_ACCOUNT = "E2E Mailpit"
MAIL_ADDRESS = "hiring@example.com"
OFFER_REMINDER = "E2E Job Offer Reminder"
REJECTION = "E2E Rejection"
# Stock HRMS templates. HRMS creates them on install, they are made here only when missing.
INTERVIEW_REMINDER = "Interview Reminder"
FEEDBACK_REMINDER = "Interview Feedback Reminder"

# Roles that run hiring. A user with one is not a panel member (next_hire/constants.py).
HR_STAFF_ROLES = {"System Manager", "HR Manager", "HR User"}
HR_READS = ("Job Opening", "Job Applicant", "Interview", "Interview Feedback", "Job Offer")
PANEL_READS = ("Interview", "Job Applicant", "Interview Feedback")

# The names do not contain each other, so a search for one name returns one row. The emails use
# example.com. `approver` is the env prefix of the person who approves this person's leave.
PEOPLE = (
	{
		"prefix": "HR_MANAGER",
		"email": "e2e-hr-manager@example.com",
		"first": "Maya",
		"last": "Whitfield",
		"gender": "Female",
		"roles": ("HR Manager", "Leave Approver", "Employee"),
		"approver": "HR_USER",
		"reads": HR_READS,
	},
	{
		"prefix": "HR_USER",
		"email": "e2e-hr-user@example.com",
		"first": "Owen",
		"last": "Carter",
		"gender": "Male",
		"roles": ("HR User", "Leave Approver", "Employee"),
		"approver": "HR_MANAGER",
		"reads": HR_READS,
	},
	{
		"prefix": "INTERVIEWER",
		"email": "e2e-interviewer@example.com",
		"first": "Nora",
		"last": "Bennett",
		"gender": "Female",
		"roles": ("Interviewer", "Employee"),
		"approver": "HR_MANAGER",
		"reads": PANEL_READS,
	},
	{
		"prefix": "INTERVIEWER2",
		"email": "e2e-interviewer-2@example.com",
		"first": "Felix",
		"last": "Hartmann",
		"gender": "Male",
		"roles": ("Interviewer", "Employee"),
		"approver": "HR_MANAGER",
		"reads": PANEL_READS,
	},
	{
		"prefix": "INTERVIEWER3",
		"email": "e2e-interviewer-3@example.com",
		"first": "Isla",
		"last": "Romero",
		"gender": "Female",
		"roles": ("Interviewer", "Employee"),
		"approver": "HR_MANAGER",
		"reads": PANEL_READS,
	},
)

# Custom DocPerm rows of the QA site, for the doctypes Next Hire shows. Each row only adds rights
# (doctype, role, rights). Frappe copies the stock rights into Custom DocPerm on the first row of a
# doctype, so nothing stock is lost.
PERMISSIONS = (
	# Stock gives the Interviewer none: the Candidates pages and the candidate link in Home need it.
	("Job Applicant", "Interviewer", ("read", "write")),
	# The QA site lets every user read a Job Opening and a Department (a Guest row, which a signed-in user
	# also holds). Home shows the job of an interview to an Interviewer, so the rows are the same here.
	("Job Opening", "Guest", ("read",)),
	("Department", "Guest", ("read",)),
	("Job Applicant", "HR User", ("delete",)),
	("Skill", "Interviewer", ("read", "write", "create", "select")),
	("Staffing Plan", "Interviewer", ("read", "write", "select")),
	("Designation", "HR User", ("delete",)),
	# Setup > Email Template: stock gives HR Manager no rights on it.
	("Email Template", "HR Manager", ("read", "write", "create", "delete")),
)

TEMPLATES = (
	(
		OFFER_REMINDER,
		"Reminder: your offer for {{ designation }}",
		"<p>Hello {{ applicant_name }},</p><p>This is a reminder about the offer we sent you on "
		"{{ offer_date }}. Please reply when you can.</p>",
	),
	(
		REJECTION,
		"Your application at {{ company or 'our company' }}",
		"<p>Hello {{ applicant_name }},</p><p>Thank you for your time. We will not take your "
		"application further.</p>",
	),
	# Used only when HRMS did not create them.
	(INTERVIEW_REMINDER, "Interview Reminder", "<p>Your interview is about to start.</p>"),
	(FEEDBACK_REMINDER, "Interview Feedback Reminder", "<p>Please submit your interview feedback.</p>"),
)


def run():
	if not PASSWORD:
		raise SystemExit("E2E_PASSWORD is empty. The seed gives every login this password.")
	frappe.set_user("Administrator")
	setup_wizard()
	site_settings()
	holiday_list()
	leave_type()
	email_templates()
	email_account()
	permissions()
	people = create_people()
	masters()
	hiring_settings()
	write_env(people)
	frappe.db.commit()
	frappe.clear_cache()


def setup_wizard():
	from frappe.desk.page.setup_wizard.setup_wizard import setup_complete

	if frappe.is_setup_complete():
		return
	year = getdate(today()).year
	setup_complete(
		{
			"currency": "INR",
			"company_name": COMPANY,
			"company_abbr": ABBR,
			"country": "India",
			"timezone": TIME_ZONE,
			"fy_start_date": f"{year}-01-01",
			"fy_end_date": f"{year}-12-31",
			# Exactly "English": other spellings reach a branch of the wizard that reads a key we do not send.
			"language": "English",
			"chart_of_accounts": "Standard",
		}
	)
	frappe.db.commit()
	if not frappe.is_setup_complete():
		raise RuntimeError("The setup wizard ran but the site is not marked as set up. Read the Error Log.")


def site_settings():
	system = frappe.get_doc("System Settings")
	system.time_zone = TIME_ZONE
	system.first_day_of_the_week = "Monday"
	system.save()

	# The wizard queues this for a worker. Do it here so the first request already has it.
	frappe.db.set_value("User", {"name": ("in", ("Administrator", "Guest"))}, "time_zone", TIME_ZONE)
	update_password("Administrator", PASSWORD)
	frappe.db.set_value("User", "Administrator", "simultaneous_sessions", SESSIONS)


def holiday_list():
	"""HRMS 16 finds an employee's holiday list from assignments only. Without a company assignment a
	Leave Application fails with "No Holiday List was found", and the tests make leave for Out of office."""
	if not frappe.db.exists("Holiday List", HOLIDAY_LIST):
		frappe.get_doc(
			{
				"doctype": "Holiday List",
				"holiday_list_name": HOLIDAY_LIST,
				"from_date": "2020-01-01",
				"to_date": "2035-12-31",
			}
		).insert()
	assigned = {"applicable_for": "Company", "assigned_to": COMPANY, "docstatus": 1}
	if not frappe.db.exists("Holiday List Assignment", assigned):
		frappe.get_doc(
			{
				"doctype": "Holiday List Assignment",
				"applicable_for": "Company",
				"assigned_to": COMPANY,
				"holiday_list": HOLIDAY_LIST,
				"from_date": "2020-01-01",
			}
		).insert().submit()


def leave_type():
	if not frappe.db.exists("Leave Type", LEAVE_TYPE):
		frappe.get_doc(
			{"doctype": "Leave Type", "leave_type_name": LEAVE_TYPE, "include_holiday": 0}
		).insert()


def email_templates():
	for name, subject, response in TEMPLATES:
		if not frappe.db.exists("Email Template", name):
			frappe.get_doc(
				{"doctype": "Email Template", "name": name, "subject": subject, "response": response}
			).insert()


def email_account():
	"""The one outgoing account, pointing at Mailpit. Saving it connects to the SMTP server, so Mailpit
	must be up. Saving it as default switches the default off on every other account."""
	if not frappe.db.exists("Email Account", MAIL_ACCOUNT):
		frappe.get_doc(
			{
				"doctype": "Email Account",
				"email_account_name": MAIL_ACCOUNT,
				"email_id": MAIL_ADDRESS,
				"enable_outgoing": 1,
				"default_outgoing": 1,
				"smtp_server": "localhost",
				"smtp_port": 1025,
				"use_tls": 0,
				"use_ssl_for_outgoing": 0,
				"no_smtp_authentication": 1,
			}
		).insert()
	from frappe.email.doctype.email_account.email_account import EmailAccount

	default = EmailAccount.find_default_outgoing()
	if not default or default.name != MAIL_ACCOUNT:
		raise RuntimeError(f"The default outgoing Email Account is not {MAIL_ACCOUNT}.")


# As on the QA site, the expected salary is of permission level 1, so only a role with a level 1 row
# reads it (HR Manager here; HR User has none, as there). Without this every role that reads a
# candidate would see the salary. The statuses are the QA site's: it adds Waiting For Response and
# Declined to the stock ones.
SALARY_FIELDS = ("currency", "lower_range", "upper_range")
APPLICANT_STATUSES = (
	"Open\nWaiting For Response\nReplied\nShortlisted\nRejected\nHold\nDeclined\nAccepted"
)


def applicant_fields():
	for field in SALARY_FIELDS:
		make_property_setter("Job Applicant", field, "permlevel", 1, "Int")
	make_property_setter("Job Applicant", "status", "options", APPLICANT_STATUSES, "Text")
	if not frappe.db.exists(
		"Custom DocPerm", {"parent": "Job Applicant", "role": "HR Manager", "permlevel": 1}
	):
		add_permission("Job Applicant", "HR Manager", 1)
	for right in ("read", "write"):
		update_permission_property("Job Applicant", "HR Manager", 1, right, 1)


def permissions():
	applicant_fields()
	for doctype, role, rights in PERMISSIONS:
		if not frappe.db.exists(
			"Custom DocPerm", {"parent": doctype, "role": role, "permlevel": 0, "if_owner": 0}
		):
			add_permission(doctype, role, 0)
		for right in rights:
			update_permission_property(doctype, role, 0, right, 1)
	frappe.clear_cache()


# The fixed records the suite reads (helpers/masters.js MASTER). A name is the record's name, as the
# suite looks them up by name. The E2E Employee needs the Administrator, which this script runs as.
MASTER_BRANCH = "E2E Branch"
MASTER_DEPARTMENT = "E2E Department"
MASTER_SKILLS = ("E2E Skill", "E2E Skill B")
MASTER_QUESTIONS = (("E2E Question A", "E2E Skill"), ("E2E Question B", "E2E Skill B"))
MASTER_DESIGNATION = "E2E Designation"
MASTER_INTERVIEW_TYPES = ("E2E Interview Type", "E2E Interview Type 2")
MASTER_STAGES = ("E2E Applied", "E2E Screening", "E2E Interview", "E2E Offer")
MASTER_PIPELINE = "E2E Pipeline"
MASTER_REJECTION = "E2E Reason"
MASTER_TALENT_POOL = "E2E Talent Pool Reason"
MASTER_LWP_LEAVE = "E2E Leave"
MASTER_PAID_LEAVE = "E2E Paid Leave"
MASTER_EMPLOYEE = "E2E Employee"


def insert_if_missing(doctype, name, values):
	if not frappe.db.exists(doctype, name):
		frappe.get_doc({"doctype": doctype, **values}).insert(ignore_permissions=True)


def masters():
	"""Each group links to the one before it, so each is made after the group it points to."""
	insert_if_missing("Branch", MASTER_BRANCH, {"branch": MASTER_BRANCH})
	if not frappe.db.exists("Department", {"department_name": MASTER_DEPARTMENT, "company": COMPANY}):
		frappe.get_doc(
			{"doctype": "Department", "department_name": MASTER_DEPARTMENT, "company": COMPANY}
		).insert(ignore_permissions=True)
	insert_if_missing("Rejection Reason", MASTER_REJECTION, {"reason": MASTER_REJECTION})
	insert_if_missing(
		"Rejection Reason", MASTER_TALENT_POOL, {"reason": MASTER_TALENT_POOL, "talent_pool": 1}
	)
	# Without pay, counting holidays: no balance needed, any day allowed.
	insert_if_missing(
		"Leave Type",
		MASTER_LWP_LEAVE,
		{"leave_type_name": MASTER_LWP_LEAVE, "is_lwp": 1, "include_holiday": 1},
	)
	insert_if_missing(
		"Leave Type", MASTER_PAID_LEAVE, {"leave_type_name": MASTER_PAID_LEAVE, "include_holiday": 1}
	)
	for skill in MASTER_SKILLS:
		insert_if_missing("Skill", skill, {"skill_name": skill})
	for stage in MASTER_STAGES:
		insert_if_missing("Interview Stage", stage, {"stage_name": stage})
	for question, skill in MASTER_QUESTIONS:
		insert_if_missing("Interview Question", question, {"question": question, "skill": skill})
	# No designation on the interview types: HRMS refuses an Interview whose type is for another one.
	insert_if_missing(
		"Designation",
		MASTER_DESIGNATION,
		{"designation_name": MASTER_DESIGNATION, "skills": [{"skill": MASTER_SKILLS[0]}]},
	)
	form = {
		"expected_skill_set": [{"skill": skill} for skill in MASTER_SKILLS],
		"custom_nh_questions": [{"question": question} for question, _ in MASTER_QUESTIONS],
	}
	for name in MASTER_INTERVIEW_TYPES:
		insert_if_missing("Interview Type", name, {"interview_type_name": name, **form})
	screening, interview = MASTER_INTERVIEW_TYPES
	applied, screen, meet, offer = MASTER_STAGES
	insert_if_missing(
		"Interview Pipeline Template",
		MASTER_PIPELINE,
		{
			"template_name": MASTER_PIPELINE,
			"stages": [
				{"stage": applied},
				{"stage": screen, "interview_type": screening, "time_limit": 3},
				{"stage": meet, "interview_type": interview, "time_limit": 5},
				{"stage": offer},
			],
		},
	)
	if not frappe.db.exists("Employee", {"employee_name": MASTER_EMPLOYEE}):
		first, last = MASTER_EMPLOYEE.split(" ", 1)
		frappe.get_doc(
			{
				"doctype": "Employee",
				"first_name": first,
				"last_name": last,
				"gender": frappe.db.get_value("Gender", {}, "name"),
				"date_of_birth": "1990-01-01",
				"date_of_joining": "2024-01-01",
				"status": "Active",
				"company": COMPANY,
				"branch": MASTER_BRANCH,
			}
		).insert(ignore_permissions=True)


def create_people():
	# Nothing the seed does should email anyone: the queue is flushed to Mailpit all day.
	muted, frappe.flags.mute_emails = frappe.flags.mute_emails, True
	try:
		for person in PEOPLE:
			ensure_user(person)
		by_prefix = {person["prefix"]: person for person in PEOPLE}
		for person in PEOPLE:
			person["employee"] = ensure_employee(person, by_prefix[person["approver"]]["email"])
			ensure_allocation(person["employee"])
		# Last, because saving the Employee saves its User again, and a hook can change the roles.
		for person in PEOPLE:
			set_roles(person)
			check_access(person)
	finally:
		frappe.flags.mute_emails = muted
	return PEOPLE


def ensure_user(person):
	email = person["email"]
	if frappe.db.exists("User", email):
		update_password(email, PASSWORD)
		return
	user = frappe.get_doc(
		{
			"doctype": "User",
			"email": email,
			"first_name": person["first"],
			"last_name": person["last"],
			"enabled": 1,
			"user_type": "System User",
			"send_welcome_email": 0,
			"new_password": PASSWORD,
			"time_zone": TIME_ZONE,
			"simultaneous_sessions": SESSIONS,
			"roles": [{"role": role} for role in person["roles"]],
		}
	)
	user.flags.no_welcome_mail = True
	user.insert(ignore_permissions=True)


def ensure_employee(person, approver):
	existing = frappe.db.get_value("Employee", {"user_id": person["email"]})
	if existing:
		return existing
	year = getdate(today()).year
	employee = frappe.get_doc(
		{
			"doctype": "Employee",
			"first_name": person["first"],
			"last_name": person["last"],
			"gender": person["gender"],
			"date_of_birth": "1990-01-01",
			"date_of_joining": f"{year - 2}-01-01",
			"company": COMPANY,
			"status": "Active",
			"user_id": person["email"],
			"leave_approver": approver,
			# As on the QA site: the user's own Employee and the Company are the only ones they can open.
			"create_user_permission": 1,
		}
	)
	employee.insert(ignore_permissions=True)
	return employee.name


def ensure_allocation(employee):
	"""A balance that covers today, so the time-off card has a row for every login."""
	current = {
		"employee": employee,
		"leave_type": LEAVE_TYPE,
		"docstatus": 1,
		"from_date": ["<=", today()],
		"to_date": [">=", today()],
	}
	if frappe.db.exists("Leave Allocation", current):
		return
	year = getdate(today()).year
	allocation = frappe.get_doc(
		{
			"doctype": "Leave Allocation",
			"employee": employee,
			"company": COMPANY,
			"leave_type": LEAVE_TYPE,
			"from_date": f"{year}-01-01",
			"to_date": f"{year}-12-31",
			"new_leaves_allocated": LEAVE_DAYS,
			"total_leaves_allocated": LEAVE_DAYS,
		}
	)
	allocation.insert(ignore_permissions=True)
	allocation.submit()


def set_roles(person):
	"""Set the roles in their own step, then read them back. A role profile that a site hook applies on
	insert or on a later save would replace them. The profile is cleared on purpose."""
	email = person["email"]
	user = frappe.get_doc("User", email)
	user.set("role_profiles", [])
	user.role_profile_name = None
	user.set("roles", [])
	user.append_roles(*person["roles"])
	user.simultaneous_sessions = SESSIONS
	user.save(ignore_permissions=True)

	granted = set(frappe.get_all("Has Role", filters={"parent": email, "parenttype": "User"}, pluck="role"))
	wanted = set(person["roles"])
	if wanted - granted:
		raise RuntimeError(
			f"{email} is missing the roles {sorted(wanted - granted)}. It has {sorted(granted)}."
		)
	# A panel member has no HR role: Home then shows only their own interviews.
	if not wanted & HR_STAFF_ROLES and granted & HR_STAFF_ROLES:
		raise RuntimeError(f"{email} must not have an HR role, but has {sorted(granted & HR_STAFF_ROLES)}.")
	if granted - wanted:
		print(f"WARN: {email} has more roles than the seed gave it: {sorted(granted - wanted)}")


def check_access(person):
	"""Next Hire refuses the whole app (403) to a user who can read neither Job Applicant nor Interview.
	Read each list as the user, the way the app does."""
	from next_hire.www.next_hire import has_app_access

	email = person["email"]
	failed = []
	frappe.set_user(email)
	try:
		allowed = has_app_access()
		for doctype in person["reads"]:
			try:
				frappe.get_list(doctype, limit_page_length=1)
			except frappe.PermissionError:
				failed.append(doctype)
	finally:
		frappe.set_user("Administrator")
	if not allowed or failed:
		raise RuntimeError(f"{email}: app access {allowed}, cannot read {failed}.")

	# The time-off card reads the balance the same way.
	from hrms.hr.doctype.leave_application.leave_application import get_leave_details

	balance = get_leave_details(person["employee"], today()).get("leave_allocation") or {}
	if LEAVE_TYPE not in balance:
		raise RuntimeError(f"{email} has no {LEAVE_TYPE} balance today. It has {sorted(balance)}.")


def hiring_settings():
	# The rejection email is the Email Template of the default Rejection Reason, the reason the Reject
	# dialog starts with. A reason without a template of its own falls back to this one's.
	frappe.db.set_value("Rejection Reason", MASTER_REJECTION, "email_template", REJECTION)
	hiring = frappe.get_doc("Next Hire Settings")
	hiring.fresh_days = 1
	hiring.offer_expiry_days = 7
	hiring.offer_reminder_template = OFFER_REMINDER
	hiring.default_rejection_reason = MASTER_REJECTION
	hiring.save()

	# The Recruitment Funnel starts empty on a new site, so the Dashboard funnel shows nothing. The QA site has
	# steps, so the suite gets one per stage after the first (a candidate starts in the first, which is Applied).
	funnel = frappe.get_doc("Recruitment Funnel")
	if not funnel.steps:
		for step, stage in zip(("Screened", "Interviewed", "Offered"), MASTER_STAGES[1:], strict=True):
			funnel.append("steps", {"step_name": step, "stages": stage})
		funnel.save()

	# The hourly feedback reminder is off, as on the QA site: it would email a panel member the minute a
	# test interview ends and make a later Remind click fail with "already reminded today".
	frappe.db.set_single_value(
		"HR Settings",
		{
			"send_interview_reminder": 1,
			"interview_reminder_template": INTERVIEW_REMINDER,
			"send_interview_feedback_reminder": 0,
			"feedback_reminder_notification_template": FEEDBACK_REMINDER,
		},
	)


def write_env(people):
	lines = [f"BASE_URL={BASE_URL}"]
	for person in people:
		name = frappe.db.get_value("User", person["email"], "full_name")
		prefix = person["prefix"]
		lines += [f"{prefix}_EMAIL={person['email']}", f"{prefix}_PASS={PASSWORD}", f"{prefix}_NAME={name}"]
	lines += [
		"ADMIN_EMAIL=Administrator",
		f"ADMIN_PASS={PASSWORD}",
		"ADMIN_NAME=Administrator",
		"E2E_THROWAWAY_SITE=1",
		f"MAIL_CATCHER_URL={MAIL_CATCHER_URL}",
		f"E2E_TIMEZONE={TIME_ZONE}",
	]
	with open(os.environ["E2E_ENV_OUT"], "w") as file:
		file.write("\n".join(lines) + "\n")
