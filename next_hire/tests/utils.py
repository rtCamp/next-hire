"""Shared test setup, so the suite runs on a bare ERPNext + HRMS site.

Each helper makes its own record, so a test never depends on the site's data. The test
transaction rolls the records back."""

import frappe
from frappe.utils import add_days, add_years, today

from next_hire.utils.constants import (
	COMPANY,
	DESIGNATION,
	EMPLOYEE,
	EMPLOYEE_ACTIVE,
	INTERVIEW,
	INTERVIEW_DETAIL,
	INTERVIEW_PENDING,
	INTERVIEW_STAGE,
	INTERVIEW_TYPE,
	JOB_APPLICANT,
	JOB_OFFER,
	JOB_OPENING,
	JOB_OPENING_OPEN,
	SKILL,
	USER,
)
from next_hire.utils.offer import offer_defaults

# The stages of a test job. The second is an interview stage.
TEST_STAGES = ("nh-test Applied", "nh-test Interview", "nh-test Offer")
TEST_DESIGNATION = "nh-test Designation"
TEST_INTERVIEW_TYPE = "nh-test Interview Type"
TEST_SKILL = "nh-test Skill"


def before_tests():
	"""Frappe runs only the tested app's before_tests, so HRMS's setup (company, holiday
	list, all roles) must be called from here. Only on a new site: HRMS's setup writes
	test records that a site with its own company does not need."""
	from hrms.tests.test_utils import before_tests as hrms_before_tests

	if not frappe.get_all(COMPANY, limit=1):
		hrms_before_tests()


def unique(prefix: str) -> str:
	return f"{prefix} {frappe.generate_hash(length=6)}"


def company() -> str:
	return frappe.defaults.get_global_default("company") or frappe.db.get_value(COMPANY, {}, "name")


def make_user(email: str, roles: list[str] | tuple[str, ...] = (), enabled: int = 1) -> str:
	"""A user with exactly `roles`."""
	if not frappe.db.exists(USER, email):
		frappe.get_doc(
			{"doctype": USER, "email": email, "first_name": email.split("@")[0], "send_welcome_email": 0}
		).insert(ignore_permissions=True)
	user = frappe.get_doc(USER, email)
	user.enabled = enabled
	user.flags.ignore_permissions = True
	user.set("roles", [])
	user.add_roles(*roles)
	return email


def make_skill(name: str = TEST_SKILL) -> str:
	if not frappe.db.exists(SKILL, name):
		frappe.get_doc({"doctype": SKILL, "skill_name": name}).insert(ignore_permissions=True)
	return name


def make_designation(name: str = TEST_DESIGNATION, skills: tuple[str, ...] = ()) -> str:
	if not frappe.db.exists(DESIGNATION, name):
		frappe.get_doc(
			{
				"doctype": DESIGNATION,
				"designation_name": name,
				"skills": [{"skill": make_skill(skill)} for skill in skills],
			}
		).insert(ignore_permissions=True)
	return name


def make_stage(name: str) -> str:
	if not frappe.db.exists(INTERVIEW_STAGE, name):
		frappe.get_doc({"doctype": INTERVIEW_STAGE, "stage_name": name}).insert(ignore_permissions=True)
	return name


def make_interview_type(name: str = TEST_INTERVIEW_TYPE) -> str:
	if not frappe.db.exists(INTERVIEW_TYPE, name):
		frappe.get_doc(
			{
				"doctype": INTERVIEW_TYPE,
				"interview_type_name": name,
				"expected_skill_set": [{"skill": make_skill()}],
			}
		).insert(ignore_permissions=True)
	return name


def make_job(**values) -> str:
	"""An open job of the default company with a designation and the test stages."""
	stages = [
		{"stage": make_stage(stage), "interview_type": make_interview_type() if idx == 1 else None}
		for idx, stage in enumerate(TEST_STAGES)
	]
	doc = frappe.get_doc(
		{
			"doctype": JOB_OPENING,
			"job_title": unique("nh-test Job"),
			"designation": make_designation(),
			"company": company(),
			"status": JOB_OPENING_OPEN,
			"custom_nh_stages": stages,
			**values,
		}
	)
	doc.insert(ignore_permissions=True)
	return doc.name


def make_applicant(job: str | None = None, **values) -> frappe._dict:
	"""An open applicant with a full name, on `job` (a new test job by default)."""
	doc = frappe.get_doc(
		{
			"doctype": JOB_APPLICANT,
			"applicant_name": "Test Candidate",
			"email_id": f"nh-test-{frappe.generate_hash(length=8)}@example.com",
			"job_title": job or make_job(),
			**values,
		}
	)
	doc.flags.send_stage_emails = False
	doc.insert(ignore_permissions=True)
	return doc


def make_interview(applicant: str | None = None, panel: list[str] | None = None, **values) -> str:
	"""A pending interview tomorrow, for `applicant` (a new one by default)."""
	doc = frappe.get_doc(
		{
			"doctype": INTERVIEW,
			"interview_type": make_interview_type(),
			"job_applicant": applicant or make_applicant().name,
			"scheduled_on": add_days(today(), 1),
			"from_time": "10:00:00",
			"to_time": "11:00:00",
			"status": INTERVIEW_PENDING,
			**values,
		}
	)
	for interviewer in panel or ["Administrator"]:
		doc.append("interview_details", {"doctype": INTERVIEW_DETAIL, "interviewer": interviewer})
	doc.insert(ignore_permissions=True)
	return doc.name


def make_employee(**values) -> str:
	doc = frappe.get_doc(
		{
			"doctype": EMPLOYEE,
			"first_name": unique("nh-test"),
			"gender": "Male",
			"date_of_birth": add_years(today(), -30),
			"date_of_joining": add_years(today(), -1),
			"status": EMPLOYEE_ACTIVE,
			"company": company(),
			**values,
		}
	)
	doc.insert(ignore_permissions=True)
	return doc.name


def make_offer(applicant: str | None = None) -> str:
	"""A draft Job Offer to `applicant` (a new one with a designation by default)."""
	applicant = applicant or make_applicant(designation=make_designation()).name
	doc = frappe.get_doc({"doctype": JOB_OFFER, **offer_defaults(applicant)})
	doc.insert(ignore_permissions=True)
	return doc.name
