"""Every whitelisted method of next_hire.api, found by introspection, refuses a Guest and a
user without a hiring role. A new method fails `test_a_user_without_a_hiring_role_is_refused`
until its arguments are known here (ARGS or OVERRIDES)."""

import importlib
import inspect
import pkgutil
from unittest.mock import patch

import frappe
from frappe.desk.form.utils import add_comment
from frappe.tests import IntegrationTestCase, set_user

import next_hire.api
from next_hire.tests.utils import (
	TEST_STAGES,
	make_applicant,
	make_designation,
	make_interview,
	make_interview_type,
	make_job,
	make_offer,
	make_skill,
	make_stage,
	make_user,
)
from next_hire.utils.constants import (
	INTERVIEW_PIPELINE_TEMPLATE,
	JOB_APPLICANT,
	JOB_OFFER,
	JOB_OPENING,
	LIST_LAYOUT,
	SKILL,
)

NO_ROLE_USER = "nh-access-nobody@example.com"
# Methods that may take Guest requests. Adding one must be a conscious choice.
ALLOW_GUEST = set()
# The user's own account, notifications, calendar connection and the people pickers: for every
# signed-in user.
EVERY_USER = {
	"account.get_profile",
	"account.save_profile",
	"exports.get_export",
	"integrations.connect_google_calendar",
	"integrations.disconnect_google_calendar",
	"integrations.get_google",
	"integrations.google_callback",
	"integrations.sync_google_calendar",
	"integrations.update_google_calendar",
	"notifications.get_notifications",
	"notifications.get_unread_count",
	"notifications.mark_read",
	"people.get_people_by_email",
	"people.search_users",
}
# They follow Job Opening read, which a site may give to every user (as a Guest read for
# its careers page): they are checked only for a user who cannot read Job Opening.
JOB_READS = {
	"jobs.get_candidate_totals",
	"jobs.get_job",
	"jobs.get_job_activity",
	"jobs.get_job_stages",
	"jobs.get_job_team",
	"jobs.get_job_timeline",
	"jobs.get_jobs",
	"jobs.get_jobs_count",
	"jobs.get_summary",
}

# Bulk actions report each refused row instead of raising; the home page shows the user's own
# ToDos and leaves out the numbers of doctypes they cannot read.
RETURNS_NOTHING = {
	"candidates.bulk_update",
	"home.get_summary",
	"home.get_tasks",
	"jobs.set_state",
	# An offer's approver may hold no hiring role: it lists only the user's own turns.
	"offers.get_waiting_offers",
}


def whitelisted_methods() -> dict:
	methods = {}
	for info in pkgutil.iter_modules(next_hire.api.__path__):
		module = importlib.import_module(f"next_hire.api.{info.name}")
		for attr, fn in vars(module).items():
			if inspect.isfunction(fn) and fn in frappe.whitelisted and fn.__module__ == module.__name__:
				methods[f"{info.name}.{attr}"] = fn
	return methods


def is_nothing(result) -> bool:
	"""Nothing returned: empty values only, or a bulk action that changed nothing."""
	if isinstance(result, dict):
		if "changed" in result:
			return not result["changed"]
		return all(is_nothing(value) for value in result.values())
	return not result


class TestApiAccess(IntegrationTestCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		cls.methods = whitelisted_methods()

	def setUp(self):
		super().setUp()
		job = make_job()
		applicant = make_applicant(job, designation=make_designation())
		interview = make_interview(applicant.name)
		self.user = make_user(NO_ROLE_USER, ["Employee"])
		self.args = {
			"answers": [],
			"applicant": applicant.name,
			"applicants": [applicant.name],
			"candidate_fields": [],
			"columns": [],
			"communication": "x",
			"content": "x",
			"decision": "Approved",
			"designation": make_designation(),
			"doctype": SKILL,
			"emails": [applicant.email_id],
			"enabled": 0,
			"export_id": "x",
			"field": "status",
			"fields": ["name"],
			"file_url": "/files/nh-test.csv",
			"filters": {"job": job},
			"from_date": "2026-12-01",
			"from_time": "10:00",
			"interview": interview,
			"interview_type": make_interview_type(),
			"interviewer": "Administrator",
			"interviewers": ["Administrator"],
			"job": job,
			"job_fields": [],
			"list_name": "candidates",
			"message": "x",
			"model": "x",
			"name": applicant.name,
			"names": [applicant.name],
			"page": "Candidates",
			"page_len": 10,
			"params": {},
			"provider": "Anthropic",
			"pull": True,
			"push": True,
			"query": {},
			"questions": [],
			"reason": "x",
			"recommendation": "Yes",
			"rows": [{"email": "nh-access-new@example.com"}],
			"scheduled_on": "2027-01-04",
			"searchfield": "name",
			"sections": [],
			"skill": make_skill(),
			"skills": [make_skill()],
			"stage": TEST_STAGES[1],
			"start": 0,
			"state": "open",
			"status": "Pending",
			"steps": [],
			"template": "x",
			"title": "x",
			"to_date": "2026-12-31",
			"to_time": "11:00",
			"txt": "",
			"users": ["Administrator"],
			"value": "Hold",
			"values": {"first_name": "Nobody"},
			"weight": 1,
		}
		offer = make_offer(applicant.name)
		self.overrides = {
			"candidate.delete_note": {"name": self.note(applicant.name)},
			"candidate.update_note": {"name": self.note(applicant.name)},
			"home.nudge_offer": {"name": offer},
			"jobs.get_pipeline_template": {"name": self.pipeline_template()},
			"jobs.set_state": {"names": [job], "state": "closed"},
			"layouts.delete_layout": {"name": self.layout()},
			"records.amend_record": {"doctype": JOB_OFFER, "name": offer},
			"records.cancel_record": {"doctype": JOB_OFFER, "name": offer},
			"records.save_record": {"values": {"skill_name": "nh-access-skill"}},
			"records.submit_record": {"doctype": JOB_OFFER, "name": offer},
			"settings.save_settings": {"settings": {"fresh_days": 3}},
		}
		for key in self.methods:
			if key.startswith("jobs.") and "name" in self.required(key):
				self.overrides.setdefault(key, {"name": job})
			if key.startswith("offers.") and "name" in self.required(key):
				self.overrides.setdefault(key, {"name": offer})

	def test_no_method_allows_guests(self):
		guest_methods = {key for key, fn in self.methods.items() if fn in frappe.guest_methods}
		self.assertEqual(guest_methods, ALLOW_GUEST)

	def test_a_user_without_a_hiring_role_is_refused(self):
		reads_jobs = frappe.has_permission(JOB_OPENING, "read", user=self.user)
		for key, fn in self.methods.items():
			if key in EVERY_USER or (key in JOB_READS and reads_jobs):
				continue
			with self.subTest(method=key):
				refused, result = self.call(fn, self.kwargs(key))
				if key in RETURNS_NOTHING:
					self.assertTrue(refused or is_nothing(result), f"{key} returned {result!r}")
				else:
					self.assertTrue(refused, f"{key} returned {result!r}")

	def required(self, key: str) -> list[str]:
		parameters = inspect.signature(self.methods[key]).parameters.values()
		return [p.name for p in parameters if p.default is inspect.Parameter.empty]

	def kwargs(self, key: str) -> dict:
		return {**{name: self.args[name] for name in self.required(key)}, **self.overrides.get(key, {})}

	def call(self, fn, kwargs: dict) -> tuple[bool, object]:
		frappe.db.savepoint("nh_access")
		try:
			with set_user(self.user), patch("frappe.sendmail"), patch("frappe.enqueue"):
				return False, fn(**kwargs)
		except frappe.PermissionError:
			return True, None
		finally:
			frappe.db.rollback(save_point="nh_access")
			frappe.clear_messages()

	def note(self, applicant: str) -> str:
		return add_comment(JOB_APPLICANT, applicant, "<p>Note</p>", "Administrator", "Administrator").name

	def pipeline_template(self) -> str:
		return (
			frappe.get_doc(
				{
					"doctype": INTERVIEW_PIPELINE_TEMPLATE,
					"template_name": f"nh-access {frappe.generate_hash(length=6)}",
					"stages": [{"stage": make_stage(TEST_STAGES[0])}],
				}
			)
			.insert(ignore_permissions=True)
			.name
		)

	def layout(self) -> str:
		return (
			frappe.get_doc({"doctype": LIST_LAYOUT, "title": "HR's layout", "page": "Candidates"})
			.insert(ignore_permissions=True)
			.name
		)
