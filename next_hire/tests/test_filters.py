# Run on a test site:
#   bench --site <test-site> run-tests --module next_hire.tests.test_filters

import frappe
from frappe.tests import IntegrationTestCase

from next_hire.api import jobs
from next_hire.api.home import _task_title
from next_hire.utils import count, like_pattern, list_count, plain_text
from next_hire.utils.constants import JOB_OPENING


class TestFilterHelpers(IntegrationTestCase):
	def test_search_text_is_not_a_wildcard(self):
		self.assertEqual(like_pattern("100%"), "%100\\%%")
		self.assertEqual(like_pattern("a_b"), "%a\\_b%")
		self.assertEqual(like_pattern("c:\\x", inside=False), "c:\\\\x%")
		self.assertEqual(jobs._filters(None, " 100% ", None)[0], ["job_title", "like", "%100\\%%"])

	def test_plain_text_keeps_the_ampersand(self):
		self.assertEqual(plain_text('Tom & Jerry <b>x</b> "q"'), 'Tom & Jerry x "q"')
		self.assertEqual(plain_text("Tom & Jerry"), "Tom & Jerry")
		self.assertEqual(plain_text("<script>alert(1)</script>Hi"), "alert(1)Hi")
		self.assertIsNone(plain_text(None))
		self.assertEqual(plain_text(3), 3)

	def test_task_title_shows_the_text_as_typed(self):
		self.assertEqual(_task_title("Tom &amp; Jerry <b>x</b>"), "Tom & Jerry x")

	def test_not_equals_keeps_empty_fields(self):
		# The count (query builder) agrees with the rows (`frappe.get_list`), which keep
		# the jobs whose field is empty, as Desk does.
		for filters in (
			[["department", "!=", "No Such Department"]],
			[["department", "not in", ["No Such Department"]]],
			[["department", "not like", "%No Such%"]],
		):
			self.assertEqual(
				list_count(JOB_OPENING, filters, exact=True)["count"],
				count(JOB_OPENING, filters),
				filters,
			)
		self.assertEqual(
			list_count(JOB_OPENING, [["department", "!=", "No Such Department"]], exact=True)["count"],
			frappe.db.count(JOB_OPENING),
		)
