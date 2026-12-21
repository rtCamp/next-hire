# Run on a test site:
#   bench --site <test-site> run-tests --module next_hire.tests.test_hiring_team

from unittest.mock import MagicMock, patch

import frappe
from frappe.tests import IntegrationTestCase

from next_hire.api import jobs
from next_hire.utils.constants import JOB_OPENING_STAGE, USER


class TestHiringTeam(IntegrationTestCase):
	def test_stage_team_emails_are_matched_to_their_users(self):
		"""Stage teams hold email addresses; each is shown as its User, whose ID need not be the
		email. A hiring manager on a stage team is listed once; an address with no User stays."""
		meta = MagicMock()
		meta.get_field.return_value = frappe._dict(permlevel=0)
		meta.get_permlevel_access.return_value = [0]
		team = "manager@example.com, panel@example.com, outsider@example.com"
		users = [
			frappe._dict(name="u-manager", email="manager@example.com"),
			frappe._dict(name="u-panel", email="panel@example.com"),
		]

		def get_all(doctype, **kwargs):
			if doctype == JOB_OPENING_STAGE:
				return [frappe._dict(parent="JOB-1", team=team)]
			if doctype == USER:
				return users
			return []

		def user_info(ids):
			return {user: {"user": user, "full_name": user.upper(), "image": None} for user in ids}

		managers = {"JOB-1": [{"user": "u-manager", "full_name": "Manager", "image": None}]}
		with (
			patch.object(jobs.frappe, "get_meta", return_value=meta),
			patch.object(jobs.frappe, "get_all", side_effect=get_all),
			patch.object(jobs, "user_info", side_effect=user_info),
		):
			teams = jobs._hiring_teams([frappe._dict(name="JOB-1")], managers)

		self.assertEqual(
			[(member["user"], member["full_name"], member["role"]) for member in teams["JOB-1"]],
			[
				("u-manager", "Manager", "manager"),
				("u-panel", "U-PANEL", "panel"),
				("outsider@example.com", "outsider@example.com", "panel"),
			],
		)
