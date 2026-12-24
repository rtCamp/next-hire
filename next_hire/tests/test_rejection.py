from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase

from next_hire.api import candidates
from next_hire.tests.utils import make_applicant
from next_hire.utils.constants import (
	EMAIL_TEMPLATE,
	JOB_APPLICANT_REJECTED,
	NEXT_HIRE_SETTINGS,
	REJECTION_REASON,
)


class TestRejection(IntegrationTestCase):
	def test_reject_needs_a_reason(self):
		with self.assertRaises(frappe.ValidationError):
			candidates.reject(["nh-any"], "")
		with self.assertRaises(frappe.ValidationError):
			candidates.reject(["nh-any"], "nh-no-such-reason")

	def test_bulk_edit_cannot_reject(self):
		with self.assertRaises(frappe.ValidationError):
			candidates.bulk_update(["nh-any"], "status", JOB_APPLICANT_REJECTED)

	def test_reason_email_falls_back_to_the_default(self):
		own = frappe.get_doc(
			{"doctype": EMAIL_TEMPLATE, "name": "nh-test-own", "subject": "Own", "response": "Own"}
		).insert(ignore_permissions=True, ignore_if_duplicate=True)
		default = frappe.get_doc(
			{
				"doctype": EMAIL_TEMPLATE,
				"name": "nh-test-default",
				"subject": "Default",
				"response": "Default",
			}
		).insert(ignore_permissions=True, ignore_if_duplicate=True)
		with_email = frappe.get_doc(
			{"doctype": REJECTION_REASON, "reason": "nh-test-with-email", "email_template": own.name}
		).insert(ignore_permissions=True, ignore_if_duplicate=True)
		without = frappe.get_doc({"doctype": REJECTION_REASON, "reason": "nh-test-without"}).insert(
			ignore_permissions=True, ignore_if_duplicate=True
		)
		fallback = frappe.get_doc(
			{"doctype": REJECTION_REASON, "reason": "nh-test-default", "email_template": default.name}
		).insert(ignore_permissions=True, ignore_if_duplicate=True)
		before = frappe.db.get_single_value(NEXT_HIRE_SETTINGS, "default_rejection_reason")
		try:
			frappe.db.set_single_value(NEXT_HIRE_SETTINGS, "default_rejection_reason", fallback.name)
			frappe.clear_document_cache(NEXT_HIRE_SETTINGS, NEXT_HIRE_SETTINGS)
			self.assertEqual(candidates._rejection_template(with_email.name), own.name)
			self.assertEqual(candidates._rejection_template(without.name), default.name)
		finally:
			frappe.db.set_single_value(NEXT_HIRE_SETTINGS, "default_rejection_reason", before)
			frappe.clear_document_cache(NEXT_HIRE_SETTINGS, NEXT_HIRE_SETTINGS)


class TestRejectFlow(IntegrationTestCase):
	def setUp(self):
		self.applicant = make_applicant().name
		template = frappe.get_doc(
			{"doctype": EMAIL_TEMPLATE, "name": "nh-test-reject", "subject": "Update", "response": "Hi"}
		).insert(ignore_permissions=True, ignore_if_duplicate=True)
		self.reason = (
			frappe.get_doc(
				{"doctype": REJECTION_REASON, "reason": "nh-test-reason", "email_template": template.name}
			)
			.insert(ignore_permissions=True, ignore_if_duplicate=True)
			.name
		)

	def test_a_failed_email_undoes_the_rejection(self):
		with patch("next_hire.api.candidates.send_template", side_effect=frappe.ValidationError("mail down")):
			result = candidates.reject([self.applicant], self.reason, 1)
		self.assertEqual(result["changed"], [])
		self.assertEqual([row["name"] for row in result["failed"]], [self.applicant])
		self.assertEqual(frappe.db.get_value("Job Applicant", self.applicant, "status"), "Open")
		self.assertFalse(frappe.db.get_value("Job Applicant", self.applicant, "custom_nh_rejection_reason"))

	def test_rejects_and_skips_the_already_rejected(self):
		with patch("next_hire.api.candidates.send_template") as send:
			first = candidates.reject([self.applicant], self.reason, 1)
			second = candidates.reject([self.applicant], self.reason, 1)
		self.assertEqual(first["changed"], [self.applicant])
		self.assertEqual(first["emailed"], 1)
		self.assertEqual(second["skipped"], [self.applicant])
		self.assertEqual(send.call_count, 1)
		self.assertEqual(
			frappe.db.get_value("Job Applicant", self.applicant, "custom_nh_rejection_reason"), self.reason
		)

	def test_preview_is_for_its_reason(self):
		options = candidates.get_rejection_options(self.applicant, self.reason)
		self.assertTrue(options["can_email"])
		self.assertEqual(options["email"]["reason"], self.reason)

	def test_no_email_account_refuses_before_the_rejection(self):
		with (
			patch("next_hire.api.candidates.can_send_email", return_value=False),
			patch("next_hire.api.candidates.send_template") as send,
		):
			result = candidates.reject([self.applicant], self.reason, 1)
		send.assert_not_called()
		self.assertEqual([row["name"] for row in result["failed"]], [self.applicant])
		self.assertEqual(frappe.db.get_value("Job Applicant", self.applicant, "status"), "Open")

	def test_preview_leaves_out_fields_the_user_cannot_read(self):
		template = frappe.get_doc(
			{
				"doctype": EMAIL_TEMPLATE,
				"name": "nh-test-reject-name",
				"subject": "Update",
				"response": "Hi {{ applicant_name }}",
			}
		).insert(ignore_permissions=True, ignore_if_duplicate=True)
		reason = frappe.get_doc(
			{"doctype": REJECTION_REASON, "reason": "nh-test-reason-name", "email_template": template.name}
		).insert(ignore_permissions=True, ignore_if_duplicate=True)
		with patch("next_hire.utils.field_layout.unreadable_fields", return_value={"applicant_name"}):
			options = candidates.get_rejection_options(self.applicant, reason.name)
		self.assertNotIn("Test Candidate", options["email"]["message"])

	def test_a_failed_bulk_move_undoes_its_writes(self):
		def save(doc, *args, **kwargs):
			frappe.db.set_value("Job Applicant", doc.name, "custom_nh_current_title", "Half done")
			raise frappe.ValidationError("A hook failed")

		with patch("frappe.model.document.Document.save", save):
			result = candidates.bulk_update([self.applicant], "custom_nh_stage", "nh-any-stage")
		self.assertEqual([row["name"] for row in result["failed"]], [self.applicant])
		self.assertFalse(frappe.db.get_value("Job Applicant", self.applicant, "custom_nh_current_title"))
