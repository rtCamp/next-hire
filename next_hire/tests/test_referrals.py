# Run on a test site (the tests create applicants and referrals, rolled back after each):
#   bench --site <test-site> run-tests --module next_hire.tests.test_referrals

import frappe
from frappe.tests import IntegrationTestCase
from frappe.utils import today

from next_hire.utils.constants import (
	EMPLOYEE,
	EMPLOYEE_ACTIVE,
	EMPLOYEE_REFERRAL,
	EMPLOYEE_REFERRAL_SOURCE,
	JOB_APPLICANT,
	JOB_OPENING,
)


class TestReferralFromLink(IntegrationTestCase):
	def setUp(self):
		self.referrer = frappe.db.get_value(EMPLOYEE, {"status": EMPLOYEE_ACTIVE}, "name")
		self.job = frappe.db.get_value(JOB_OPENING, {"status": "Open", "designation": ["is", "set"]}, "name")
		if not self.referrer or not self.job:
			self.skipTest("Needs an active Employee and an open Job Opening with a designation")

	def apply(self, email: str, source: str = EMPLOYEE_REFERRAL_SOURCE):
		return frappe.get_doc(
			{
				"doctype": JOB_APPLICANT,
				"applicant_name": "Referral Test Person",
				"email_id": email,
				"job_title": self.job,
				"source": source,
				"source_name": self.referrer if source == EMPLOYEE_REFERRAL_SOURCE else None,
			}
		).insert(ignore_permissions=True)

	def test_referral_link_makes_a_draft_referral(self):
		applicant = self.apply("nh-referral-draft@example.com")
		referral = frappe.db.get_value(JOB_APPLICANT, applicant.name, "employee_referral")
		self.assertTrue(referral)
		row = frappe.db.get_value(
			EMPLOYEE_REFERRAL, referral, ["referrer", "email", "docstatus"], as_dict=True
		)
		self.assertEqual(row.referrer, self.referrer)
		self.assertEqual(row.email, "nh-referral-draft@example.com")
		# Anyone can name any employee in a link: HR confirms and submits it.
		self.assertEqual(row.docstatus, 0)

	def test_same_email_links_the_earlier_referral(self):
		# The earlier referral is made directly, not by a first application: a site may
		# refuse a second application with the same email.
		earlier = (
			frappe.get_doc(
				{
					"doctype": EMPLOYEE_REFERRAL,
					"first_name": "Referral",
					"last_name": "Again",
					"email": "nh-referral-again@example.com",
					"date": today(),
					"referrer": self.referrer,
					"for_designation": frappe.db.get_value(JOB_OPENING, self.job, "designation"),
				}
			)
			.insert(ignore_permissions=True)
			.name
		)
		applicant = self.apply("nh-referral-again@example.com")
		self.assertEqual(frappe.db.get_value(JOB_APPLICANT, applicant.name, "employee_referral"), earlier)
		self.assertEqual(frappe.db.count(EMPLOYEE_REFERRAL, {"email": "nh-referral-again@example.com"}), 1)

	def test_other_sources_make_no_referral(self):
		applicant = self.apply("nh-referral-none@example.com", source="Walk In")
		self.assertFalse(frappe.db.get_value(JOB_APPLICANT, applicant.name, "employee_referral"))
