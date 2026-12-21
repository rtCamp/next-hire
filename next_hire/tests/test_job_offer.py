# Run on a test site:
#   bench --site <test-site> run-tests --module next_hire.tests.test_job_offer

import frappe
from frappe.tests import IntegrationTestCase

from next_hire.utils import offer
from next_hire.utils.constants import JOB_APPLICANT, JOB_OFFER, JOB_OFFER_AWAITING, JOB_OPENING


class TestJobOffer(IntegrationTestCase):
	"""One open offer per candidate, job and designation. Every change rolls back with the
	test. Each test gets its own email: a site app (careers) refuses a second application
	with the email of an open one."""

	def setUp(self):
		job = frappe.db.get_value(JOB_OPENING, {"docstatus": 0, "designation": ["is", "set"]}, "name")
		if not job:
			self.skipTest("No Job Opening with a designation on this site")
		self.job = frappe.get_doc(JOB_OPENING, job)
		self.email = f"nh-offer-{frappe.generate_hash(length=8)}@example.com"
		self.applicant = frappe.get_doc(
			{
				"doctype": JOB_APPLICANT,
				"applicant_name": "NH Offer Test",
				"email_id": self.email,
				"job_title": self.job.name,
				"designation": self.job.designation,
			}
		).insert(ignore_permissions=True)

	def _offer(self):
		return frappe.get_doc(
			{"doctype": JOB_OFFER, **offer.offer_defaults(self.applicant.name), "company": self.job.company}
		)

	def test_defaults_start_with_the_candidate(self):
		defaults = offer.offer_defaults(self.applicant.name)
		self.assertEqual(defaults["job_applicant"], self.applicant.name)
		self.assertEqual(defaults["applicant_email"], self.email)
		self.assertEqual(defaults["designation"], self.job.designation)
		self.assertEqual(defaults["status"], JOB_OFFER_AWAITING)
		for field in ("job_offer_term_template", "offer_terms", "select_terms", "terms", "letter_head"):
			self.assertIn(field, defaults)
		self.assertIsInstance(defaults["offer_terms"], list)
		self.assertIsNone(offer.existing_offer(self.applicant.name))

	def test_second_open_offer_is_refused(self):
		first = self._offer().insert(ignore_permissions=True)
		found = offer.existing_offer(self.applicant.name)
		self.assertEqual(found.name, first.name)
		with self.assertRaises(frappe.ValidationError):
			self._offer().insert(ignore_permissions=True)
		# Saving the same offer again is fine: it does not count against itself.
		first.save(ignore_permissions=True)

	def test_validate_hook_names_the_offer(self):
		first = self._offer().insert(ignore_permissions=True)
		with self.assertRaises(frappe.ValidationError) as caught:
			offer.validate_job_offer(self._offer())
		self.assertIn(first.name, str(caught.exception))
		# A closed offer is not checked: the candidate can get a new one after it.
		closed = self._offer()
		closed.status = "Rejected"
		offer.validate_job_offer(closed)

	def test_cancelled_offer_does_not_block(self):
		first = self._offer()
		first.status = "Cancelled"
		first.insert(ignore_permissions=True)
		self.assertIsNone(offer.existing_offer(self.applicant.name))
