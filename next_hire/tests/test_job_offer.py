from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase

from next_hire.tests.utils import make_applicant, make_job
from next_hire.utils import offer
from next_hire.utils.constants import JOB_OFFER, JOB_OFFER_AWAITING, JOB_OPENING, TERMS_AND_CONDITIONS


class TestJobOffer(IntegrationTestCase):
	"""An installed app may refuse a second open application with the same email, so each test uses
	its own."""

	def setUp(self):
		super().setUp()
		self.job = frappe.get_doc(JOB_OPENING, make_job())
		self.applicant = make_applicant(self.job.name, designation=self.job.designation)
		self.email = self.applicant.email_id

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

	def test_disabled_terms_of_the_last_offer_are_not_reused(self):
		terms = frappe.get_doc(
			{"doctype": TERMS_AND_CONDITIONS, "title": "nh-test-old-terms", "hr": 1, "disabled": 1}
		).insert(ignore_permissions=True, ignore_if_duplicate=True)
		last = frappe._dict(
			name=None, job_offer_term_template=None, select_terms=terms.name, letter_head=None
		)
		with patch("next_hire.utils.offer._last_offer", return_value=last):
			defaults = offer.offer_defaults(self.applicant.name)
		# The site's only enabled HR terms, if it has exactly one.
		self.assertEqual(
			defaults["select_terms"], offer._only(TERMS_AND_CONDITIONS, {"hr": 1, "disabled": 0})
		)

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
