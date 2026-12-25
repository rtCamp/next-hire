import frappe
from frappe.tests import IntegrationTestCase
from frappe.utils import add_days, today

from next_hire.api import calendar, home
from next_hire.tests.utils import make_applicant, make_interview, make_job, make_user
from next_hire.utils.constants import INTERVIEW, JOB_OPENING

HR = "nh-scope-hr@example.com"
PANEL = "nh-scope-panel@example.com"
USER_PERMISSION = "User Permission"


class TestJobUserPermission(IntegrationTestCase):
	"""A user limited to job A by a User Permission on Job Opening sees no interview or job title
	of job B on Home or the Calendar."""

	def setUp(self):
		super().setUp()
		self.day = add_days(today(), -1)
		self.users = (make_user(HR, ["HR User"]), make_user(PANEL, ["Interviewer"]))
		self.allowed, self.other = make_job(), make_job()
		self.interviews = {job: self.interview(job) for job in (self.allowed, self.other)}
		self.other_title = frappe.db.get_value(JOB_OPENING, self.other, "job_title")
		for user in self.users:
			permission = frappe.get_doc(
				{"doctype": USER_PERMISSION, "user": user, "allow": JOB_OPENING, "for_value": self.allowed}
			).insert(ignore_permissions=True)
			self.addCleanup(frappe.delete_doc, USER_PERMISSION, permission.name, ignore_permissions=True)

	def tearDown(self):
		frappe.set_user("Administrator")
		super().tearDown()

	def interview(self, job: str) -> str:
		name = make_interview(make_applicant(job).name, panel=list(self.users))
		# An installed app may clear the date on insert.
		frappe.db.set_value(INTERVIEW, name, "scheduled_on", self.day)
		return name

	def test_home_and_calendar_show_only_the_allowed_job(self):
		calls = {
			"calendar.get_events": lambda: calendar.get_events(self.day, self.day)["events"],
			"home.get_interviews": lambda: home.get_interviews("day", self.day)["rows"],
			"home.get_evaluations": lambda: home.get_evaluations(limit=50)["rows"],
			"home.get_pending_feedback": lambda: home.get_pending_feedback(limit=50)["rows"],
		}
		for user in self.users:
			frappe.set_user(user)
			for key, call in calls.items():
				with self.subTest(user=user, method=key):
					rows = call()
					names = {row["name"] for row in rows}
					self.assertIn(self.interviews[self.allowed], names)
					self.assertNotIn(self.interviews[self.other], names)
					self.assertNotIn(self.other, {row["job_opening"] for row in rows})
					self.assertNotIn(self.other_title, {row["job_title"] for row in rows})

	def test_without_the_user_permission_both_jobs_are_shown(self):
		names = {row["name"] for row in calendar.get_events(self.day, self.day)["events"]}
		self.assertLessEqual(set(self.interviews.values()), names)
