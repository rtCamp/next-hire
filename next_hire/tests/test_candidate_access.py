from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase

from next_hire.api import candidate, candidates
from next_hire.tests.utils import make_applicant


class TestCandidateAccess(IntegrationTestCase):
	def setUp(self):
		self.applicant = make_applicant(cover_letter="Hello").name

	def test_search_matches_email_only_with_the_email_permission(self):
		with patch("frappe.has_permission", return_value=False):
			filters = candidates._search_filters("ann@example.com")
		self.assertEqual([row[0] for row in filters], ["applicant_name"])
		self.assertEqual(
			[row[0] for row in candidates._search_filters("ann")], ["applicant_name", "email_id"]
		)

	def test_profile_leaves_out_fields_the_user_cannot_read(self):
		with patch("next_hire.api.candidate.unreadable_fields", return_value={"cover_letter"}):
			profile = candidate.get_candidate(self.applicant)
		self.assertIsNone(profile["cover_letter"])
		self.assertEqual(candidate.get_candidate(self.applicant)["cover_letter"], "Hello")

	def test_activity_reads_only_the_kinds_asked_for(self):
		with patch("next_hire.api.candidate._emails") as emails:
			items = candidate.get_activity(self.applicant, kinds='["note"]')["items"]
		emails.assert_not_called()
		self.assertTrue(all(item["kind"] == "note" for item in items))

	def test_unpadded_times_are_compared_as_times(self):
		# 9:00 is before 10:00, so the refusal is for the past date, not for the times.
		with self.assertRaisesRegex(frappe.ValidationError, "has not passed"):
			candidates.bulk_schedule([self.applicant], "nh-any-stage", "2020-01-01", "9:00", "10:00")
