# Run on a test site:
#   bench --site <test-site> run-tests --module next_hire.tests.test_email

from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase
from frappe.utils import now_datetime

from next_hire.utils import email
from next_hire.utils.constants import EMAIL_ACCOUNT, EMAIL_TEMPLATE, JOB_APPLICANT, NEXT_HIRE_SETTINGS

ACCOUNT = "nh-test-outgoing"
ADDRESS = "nh-test-outgoing@example.com"
TEMPLATE = "nh-test-sender-template"


class TestEmail(IntegrationTestCase):
	def setUp(self):
		if not frappe.db.exists(EMAIL_ACCOUNT, ACCOUNT):
			frappe.get_doc(
				{
					"doctype": EMAIL_ACCOUNT,
					"email_account_name": ACCOUNT,
					"email_id": ADDRESS,
					"enable_outgoing": 1,
					"enable_incoming": 0,
					"no_smtp_authentication": 1,
					"smtp_server": "localhost",
				}
			).insert(ignore_permissions=True)
		if not frappe.db.exists(EMAIL_TEMPLATE, TEMPLATE):
			frappe.get_doc(
				{"doctype": EMAIL_TEMPLATE, "name": TEMPLATE, "subject": "Hello", "response": "Hello"}
			).insert(ignore_permissions=True)
		# Written without its doc events: other apps' hooks need a job these tests do
		# not care about. The test transaction rolls the row back.
		self.applicant = frappe.new_doc(JOB_APPLICANT)
		self.applicant.update(
			{
				"name": f"nh-test-{frappe.generate_hash(length=8)}",
				"applicant_name": "NH Test Sender",
				"email_id": "nh-test-sender@example.com",
				"status": "Open",
			}
		)
		self.applicant.creation = self.applicant.modified = now_datetime()
		self.applicant.owner = self.applicant.modified_by = frappe.session.user
		self.applicant.db_insert()

	def tearDown(self):
		frappe.db.set_single_value(NEXT_HIRE_SETTINGS, "email_account", None)
		frappe.clear_document_cache(NEXT_HIRE_SETTINGS, NEXT_HIRE_SETTINGS)

	def set_account(self, name):
		frappe.db.set_single_value(NEXT_HIRE_SETTINGS, "email_account", name)
		frappe.clear_document_cache(NEXT_HIRE_SETTINGS, NEXT_HIRE_SETTINGS)

	def test_default_sender_is_the_settings_account(self):
		self.set_account(None)
		self.assertIsNone(email.default_sender())
		self.set_account(ACCOUNT)
		self.assertEqual(email.default_sender(), f"{ACCOUNT} <{ADDRESS}>")

	def test_settings_refuse_an_account_that_cannot_send(self):
		frappe.db.set_value(EMAIL_ACCOUNT, ACCOUNT, "enable_outgoing", 0)
		try:
			settings = frappe.get_doc(NEXT_HIRE_SETTINGS)
			settings.email_account = ACCOUNT
			with self.assertRaises(frappe.ValidationError):
				settings.save()
			self.assertIsNone(email.default_sender())
		finally:
			frappe.db.set_value(EMAIL_ACCOUNT, ACCOUNT, "enable_outgoing", 1)

	def test_send_template_falls_back_to_the_settings_account(self):
		self.set_account(ACCOUNT)
		with patch("next_hire.utils.email.frappe.sendmail") as sendmail:
			email.send_template(
				TEMPLATE,
				[self.applicant.email_id],
				{},
				JOB_APPLICANT,
				self.applicant.name,
				check_permission=False,
			)
		self.assertEqual(sendmail.call_args.kwargs["sender"], f"{ACCOUNT} <{ADDRESS}>")

	def test_the_template_sender_wins(self):
		self.set_account(ACCOUNT)
		options = {"sender": "Team <team@example.com>"}
		with (
			patch("next_hire.utils.email.template_options", return_value=options),
			patch("next_hire.utils.email.frappe.sendmail") as sendmail,
		):
			email.send_template(
				TEMPLATE,
				[self.applicant.email_id],
				{},
				JOB_APPLICANT,
				self.applicant.name,
				check_permission=False,
			)
		self.assertEqual(sendmail.call_args.kwargs["sender"], "Team <team@example.com>")

	def test_preferred_sender_order(self):
		accounts = email.outgoing_accounts()
		self.assertIn(ACCOUNT, [account["name"] for account in accounts])
		self.set_account(ACCOUNT)
		self.assertEqual(email.preferred_sender(accounts), f"{ACCOUNT} <{ADDRESS}>")
		self.set_account(None)
		# Without the setting, the user's own account, else the site's default, else none.
		with patch("next_hire.utils.email.frappe.db.get_value", return_value=ADDRESS):
			self.assertEqual(email.preferred_sender(accounts), f"{ACCOUNT} <{ADDRESS}>")
		self.assertNotEqual(email.preferred_sender([]), f"{ACCOUNT} <{ADDRESS}>")

	def test_render_email_template_for_the_candidate(self):
		from next_hire.api import candidate

		frappe.db.set_value(EMAIL_TEMPLATE, TEMPLATE, "response", "Dear {{ applicant_name }}")
		rendered = candidate.render_email_template(self.applicant.name, TEMPLATE)
		self.assertEqual(rendered["subject"], "Hello")
		self.assertIn("Dear NH Test Sender", rendered["message"])

	def test_search_email_addresses_puts_the_candidate_first(self):
		from next_hire.api import candidate

		rows = candidate.search_email_addresses(self.applicant.name, "")
		self.assertEqual(rows[0]["email"], "nh-test-sender@example.com")
		self.assertEqual(rows[0]["label"], "NH Test Sender")
		self.assertEqual(len(rows), len({row["email"] for row in rows}))
		rows = candidate.search_email_addresses(self.applicant.name, "no-such-person-xyz")
		self.assertEqual(rows, [])
