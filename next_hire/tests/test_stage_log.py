# Run on a test site (the tests create a user, a user permission and an applicant):
#   bench --site <test-site> run-tests --module next_hire.tests.test_stage_log

import frappe
from frappe.permissions import add_user_permission
from frappe.tests import IntegrationTestCase, set_user

from next_hire.tests.test_boot import make_user
from next_hire.utils.constants import JOB_APPLICANT, JOB_OPENING, STAGE_LOG


class TestStageLogAccess(IntegrationTestCase):
	def test_logs_follow_the_applicant(self):
		applicants = frappe.get_all(STAGE_LOG, pluck="applicant", distinct=True, limit=2)
		if len(applicants) < 2:
			self.skipTest("Needs Stage Logs of two applicants")
		allowed, hidden = applicants
		user = make_user("nh-stage-log-recruiter@example.com", ["HR User"])
		add_user_permission(JOB_APPLICANT, allowed, user, ignore_permissions=True)
		hidden_log = frappe.get_all(STAGE_LOG, filters={"applicant": hidden}, pluck="name", limit=1)[0]

		with set_user(user):
			seen = set(frappe.get_list(STAGE_LOG, pluck="applicant", limit=0))
			self.assertEqual(seen, {allowed})
			self.assertFalse(frappe.has_permission(STAGE_LOG, "read", doc=hidden_log))

	def test_logs_go_with_the_applicant(self):
		# Stock HRMS does not require a Job Opening, but an installed app may make it mandatory.
		job = frappe.db.get_value(JOB_OPENING, {"status": "Open"}, "name")
		if not job:
			self.skipTest("No open Job Opening on this site")
		applicant = frappe.get_doc(
			{
				"doctype": JOB_APPLICANT,
				"applicant_name": "Stage Log Delete Test",
				"email_id": "nh-stage-log-delete@example.com",
				"job_title": job,
			}
		).insert(ignore_permissions=True)
		frappe.get_doc({"doctype": STAGE_LOG, "applicant": applicant.name}).insert(ignore_permissions=True)

		frappe.delete_doc(JOB_APPLICANT, applicant.name, ignore_permissions=True)

		self.assertFalse(frappe.db.exists(STAGE_LOG, {"applicant": applicant.name}))
