# Run every test in this file, on a test site:
#   bench --site <test-site> run-tests --module next_hire.tests.test_plain_text_names

import frappe
from frappe.tests import IntegrationTestCase

from next_hire.doc_events import job_opening
from next_hire.utils.constants import JOB_APPLICANT, JOB_OPENING
from next_hire.utils.pipeline import plain_text


class TestPlainTextNames(IntegrationTestCase):
	def test_tags_are_dropped_from_a_candidate_name(self):
		doc = frappe.new_doc(JOB_APPLICANT)
		doc.applicant_name = "<b>Rahul</b>  <i>Verma</i>"
		plain_text(doc, "applicant_name")
		self.assertEqual(doc.applicant_name, "Rahul Verma")

	def test_a_job_title_is_plain_before_it_is_named(self):
		doc = frappe.new_doc(JOB_OPENING)
		doc.job_title = "<strong>Frontend</strong> Engineer"
		job_opening.before_insert(doc)
		self.assertEqual(doc.job_title, "Frontend Engineer")

	def test_plain_text_is_left_alone(self):
		doc = frappe.new_doc(JOB_APPLICANT)
		doc.applicant_name = "Anna-Marie O'Neil"
		plain_text(doc, "applicant_name")
		self.assertEqual(doc.applicant_name, "Anna-Marie O'Neil")

	def test_only_tags_is_refused(self):
		doc = frappe.new_doc(JOB_APPLICANT)
		doc.applicant_name = "<b></b>"
		with self.assertRaises(frappe.ValidationError):
			plain_text(doc, "applicant_name")

	def test_hooks_run_on_every_save(self):
		hooks = frappe.get_hooks("doc_events")
		self.assertIn("next_hire.doc_events.job_opening.before_insert", hooks[JOB_OPENING]["before_insert"])
		self.assertIn("next_hire.doc_events.job_opening.validate", hooks[JOB_OPENING]["validate"])
		self.assertIn("next_hire.doc_events.job_applicant.validate", hooks[JOB_APPLICANT]["validate"])
