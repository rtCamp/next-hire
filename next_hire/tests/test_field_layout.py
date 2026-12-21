# Run on a test site (the tests create users and layouts):
#   bench --site <test-site> run-tests --module next_hire.tests.test_field_layout

import json

import frappe
from frappe.tests import IntegrationTestCase

from next_hire.api import candidate, field_layout
from next_hire.tests.test_list_layouts import make_user
from next_hire.utils.constants import CANDIDATE_FIELD_LAYOUT, COMMUNICATION, JOB_APPLICANT
from next_hire.utils.field_layout import DEFAULT_SECTIONS, editable_in, panel_sections

OWNER = "nh-field-layout-owner@example.com"
OTHER = "nh-field-layout-other@example.com"


def save(sections):
	return field_layout.save_field_layout(json.dumps(sections))


def any_applicant(test) -> str:
	name = frappe.db.get_value(JOB_APPLICANT, {}, "name")
	if not name:
		test.skipTest("No Job Applicant on this site")
	return name


class TestFieldLayout(IntegrationTestCase):
	def setUp(self):
		make_user(OWNER, "HR User")
		make_user(OTHER, "HR User")
		frappe.set_user(OWNER)

	def tearDown(self):
		frappe.set_user("Administrator")

	def test_a_user_without_a_layout_sees_the_default(self):
		layout = field_layout.get_field_layout()
		self.assertTrue(layout["is_default"])
		self.assertEqual(
			[section["label"] for section in layout["sections"]], ["Personal info", "Profile info"]
		)
		keys = {field["key"] for field in layout["fields"]}
		self.assertTrue({"assignee", "expected_salary", "creation", "country"} <= keys)
		self.assertNotIn("lower_range", keys)

	def test_a_layout_is_per_user_and_resets(self):
		layout = save([{"label": "<b>Basics</b>", "fields": ["country", "assignee"]}])
		self.assertFalse(layout["is_default"])
		self.assertEqual(layout["sections"], [{"label": "Basics", "fields": ["country", "assignee"]}])
		frappe.set_user(OTHER)
		self.assertTrue(field_layout.get_field_layout()["is_default"])
		frappe.set_user(OWNER)
		self.assertTrue(field_layout.reset_field_layout()["is_default"])
		self.assertFalse(frappe.db.exists(CANDIDATE_FIELD_LAYOUT, {"user": OWNER}))

	def test_a_bad_layout_is_refused(self):
		for sections in (
			[],
			[{"label": "", "fields": ["country"]}],
			[{"label": "A", "fields": ["not_a_field"]}],
			[{"label": "A", "fields": ["country"]}, {"label": "B", "fields": ["country"]}],
		):
			with self.assertRaises(frappe.ValidationError):
				save(sections)

	def test_a_user_cannot_set_another_users_layout(self):
		doc = frappe.new_doc(CANDIDATE_FIELD_LAYOUT)
		doc.user = OTHER
		doc.sections = json.dumps(DEFAULT_SECTIONS)
		with self.assertRaises(frappe.PermissionError):
			doc.insert()

	def test_the_panel_hides_what_the_user_may_not_see(self):
		name = any_applicant(self)
		frappe.set_user("Administrator")
		# The default sections: they hold the contact, salary and rejection fields.
		field_layout.reset_field_layout()

		def keys(**access):
			sections = panel_sections(name, **access)
			return {field["key"] for section in sections for field in section["fields"]}

		shown = keys(can_email=True, can_see_salary=True, can_write=True)
		self.assertTrue({"email_id", "expected_salary", "custom_nh_rejection_reason"} <= shown)
		self.assertNotIn("email_id", keys(can_email=False, can_see_salary=True, can_write=True))
		hidden = keys(can_email=True, can_see_salary=False, can_write=False)
		self.assertFalse({"expected_salary", "currency", "custom_nh_rejection_reason"} & hidden)

	def test_the_candidate_page_gets_the_users_layout(self):
		name = any_applicant(self)
		frappe.set_user("Administrator")
		save([{"label": "Mine", "fields": ["country", "assignee", "applicant_rating"]}])
		self.addCleanup(field_layout.reset_field_layout)
		profile = candidate.get_candidate(name)
		self.assertEqual([section["label"] for section in profile["layout"]], ["Mine"])
		fields = {field["key"]: field for field in profile["layout"][0]["fields"]}
		self.assertEqual(list(fields), ["country", "assignee", "applicant_rating"])
		self.assertEqual(fields["country"]["value"], frappe.db.get_value(JOB_APPLICANT, name, "country"))
		self.assertEqual(fields["country"]["options"], "Country")
		self.assertIsNone(fields["assignee"]["fieldtype"])
		self.assertIn("country", profile["editable"])
		# A rating is shown, not edited in the panel.
		self.assertNotIn("applicant_rating", profile["editable"])

	def test_only_fields_the_panel_can_edit_are_editable(self):
		sections = [
			{
				"label": "A",
				"fields": [
					{"key": "country", "fieldtype": "Link"},
					{"key": "assignee", "fieldtype": None},
					{"key": "applicant_rating", "fieldtype": "Rating"},
					{"key": "custom_x", "fieldtype": "Check"},
				],
			}
		]
		self.assertEqual(editable_in(sections), ["country", "custom_x"])


class TestCandidateEmails(IntegrationTestCase):
	def test_an_email_comes_as_sanitized_html(self):
		name = any_applicant(self)
		frappe.set_user("Administrator")
		email = frappe.get_doc(
			{
				"doctype": COMMUNICATION,
				"communication_type": "Communication",
				"communication_medium": "Email",
				"sent_or_received": "Received",
				"subject": "Next Hire email test",
				"sender": "nh-email-test@example.com",
				"content": "<p>Hi,</p><p>Line two<br>Line three</p><script>alert(1)</script>"
				'<img src="x" onerror="alert(1)">',
				"reference_doctype": JOB_APPLICANT,
				"reference_name": name,
			}
		).insert(ignore_permissions=True)
		row = next(item for item in candidate._emails(name, 50) if item["name"] == email.name)
		self.assertIn("<p>Hi,</p>", row["html"])
		self.assertIn("<br>", row["html"])
		self.assertNotIn("<script", row["html"])
		self.assertNotIn("onerror", row["html"])
		self.assertTrue(row["text"].startswith("Hi,"))
