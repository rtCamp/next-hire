# Run every test in this file:
#   bench --site <test-site> run-tests --module next_hire.tests.test_assignment_links

import frappe
from frappe.tests import IntegrationTestCase

from next_hire.utils.pipeline import is_assignment_link, validate_assignment_links


class TestAssignmentLinks(IntegrationTestCase):
	def test_any_address_or_file_is_a_link(self):
		for link in (
			"https://github.com/candidate/work",
			"http://example.com",
			"/private/files/solution.zip",
			"mailto:candidate@example.com",
			"github.com/candidate/work",
		):
			self.assertTrue(is_assignment_link(link), link)

	def test_links_the_browser_runs_as_code_are_refused(self):
		for link in (
			"javascript:alert(1)",
			"JavaScript:alert(1)",
			# Browsers ignore spaces and control characters inside the scheme.
			" java\tscript:alert(1)",
			"java\x00script:alert(1)",
			"data:text/html,<script>alert(1)</script>",
			"vbscript:msgbox(1)",
		):
			self.assertFalse(is_assignment_link(link), repr(link))

	def test_blank_lines_and_spaces_are_dropped(self):
		doc = frappe._dict(custom_nh_assignment_link="  https://a.example \n\n https://b.example  \n")
		validate_assignment_links(doc)
		self.assertEqual(doc.custom_nh_assignment_link, "https://a.example\nhttps://b.example")

		empty = frappe._dict(custom_nh_assignment_link=" \n ")
		validate_assignment_links(empty)
		self.assertIsNone(empty.custom_nh_assignment_link)

	def test_the_refused_link_is_escaped_in_the_message(self):
		doc = frappe._dict(custom_nh_assignment_link="javascript:<img src=x onerror=alert(1)>")
		with self.assertRaises(frappe.ValidationError) as caught:
			validate_assignment_links(doc)
		message = str(caught.exception)
		self.assertNotIn("<img", message)
		self.assertIn("&lt;img", message)
