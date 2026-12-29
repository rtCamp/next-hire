import frappe
from frappe.client import set_value
from frappe.tests import IntegrationTestCase, set_user

from next_hire.api import candidate
from next_hire.tests.utils import make_applicant, make_interview, make_job, make_user
from next_hire.utils.constants import (
	HIRING_MANAGERS_FIELD,
	HR_MANAGER,
	INTERVIEW,
	INTERVIEW_CLEARED,
	INTERVIEW_REJECTED,
)

INTERVIEWER = "Interviewer"
MANAGER = "nh-decide-manager@example.com"
HR = "nh-decide-hr@example.com"
PANELIST = "nh-decide-panelist@example.com"


class TestInterviewDecision(IntegrationTestCase):
	def setUp(self):
		make_user(MANAGER, [INTERVIEWER])
		make_user(HR, [HR_MANAGER])
		make_user(PANELIST, [INTERVIEWER])
		job = make_job(**{HIRING_MANAGERS_FIELD: [{"user": MANAGER}]})
		self.applicant = make_applicant(job).name
		self.interview = make_interview(self.applicant, panel=[MANAGER, PANELIST], job_opening=job)

	def test_hiring_manager_may_decide(self):
		with set_user(MANAGER):
			set_value(INTERVIEW, self.interview, "status", INTERVIEW_CLEARED)
		self.assertEqual(frappe.db.get_value(INTERVIEW, self.interview, "status"), INTERVIEW_CLEARED)

	def test_hr_manager_may_decide(self):
		with set_user(HR):
			set_value(INTERVIEW, self.interview, "status", INTERVIEW_REJECTED)
		self.assertEqual(frappe.db.get_value(INTERVIEW, self.interview, "status"), INTERVIEW_REJECTED)

	def test_panelist_may_not_decide(self):
		with set_user(PANELIST), self.assertRaises(frappe.PermissionError):
			set_value(INTERVIEW, self.interview, "status", INTERVIEW_CLEARED)

	def test_panelist_may_save_other_changes(self):
		with set_user(PANELIST):
			set_value(INTERVIEW, self.interview, "status", "Under Review")
		self.assertEqual(frappe.db.get_value(INTERVIEW, self.interview, "status"), "Under Review")

	def test_page_offers_the_decision_to_the_same_users(self):
		for user, allowed in ((MANAGER, True), (PANELIST, False)):
			with set_user(user):
				rows = candidate._interviews(self.applicant)
			self.assertEqual(rows[0]["can_set_status"], allowed, user)

	def test_panelist_may_amend_a_decided_interview(self):
		frappe.db.set_value(INTERVIEW, self.interview, "status", INTERVIEW_CLEARED)
		frappe.get_doc(INTERVIEW, self.interview).submit()
		frappe.get_doc(INTERVIEW, self.interview).cancel()
		cancelled = frappe.get_doc(INTERVIEW, self.interview)
		amended = frappe.copy_doc(cancelled)
		amended.update({"amended_from": self.interview, "docstatus": 0})
		with set_user(PANELIST):
			amended.insert()
		# Frappe HR 16 keeps the decision on a cancelled interview, 17 sets it to Cancelled.
		self.assertEqual(amended.status, cancelled.status)
		amended.status = INTERVIEW_REJECTED
		with set_user(PANELIST), self.assertRaises(frappe.PermissionError):
			amended.save()
