import json
from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase, set_user

from next_hire.api import candidate, candidates
from next_hire.tests.utils import make_applicant, make_job, make_user, unique
from next_hire.utils.constants import JOB_APPLICANT, JOB_OPENING

HR = "nh-candidates-hr@example.com"
USER_PERMISSION = "User Permission"


class TestCandidateUserPermissions(IntegrationTestCase):
	"""An HR user limited to one job by a User Permission on Job Opening sees only its candidates."""

	def setUp(self):
		self.user = make_user(HR, ["HR User"])
		self.name = unique("nh-up")
		self.mine = make_applicant(make_job(), applicant_name=self.name).name
		self.other = make_applicant(make_job(), applicant_name=self.name).name
		permission = frappe.get_doc(
			{
				"doctype": USER_PERMISSION,
				"user": self.user,
				"allow": JOB_OPENING,
				"for_value": frappe.db.get_value(JOB_APPLICANT, self.mine, "job_title"),
			}
		).insert(ignore_permissions=True)
		self.addCleanup(frappe.delete_doc, USER_PERMISSION, permission.name, ignore_permissions=True)
		frappe.set_user(self.user)

	def tearDown(self):
		frappe.set_user("Administrator")
		super().tearDown()

	def test_the_list_and_count_have_only_the_allowed_job(self):
		page = candidates.get_candidates(search=self.name, all_jobs=True)
		self.assertEqual([row["name"] for row in page["rows"]], [self.mine])
		count = candidates.get_candidates_count(search=self.name, all_jobs=True, exact=True)
		self.assertEqual(count["count"], 1)

	def test_the_list_of_another_job_is_empty(self):
		other_job = frappe.db.get_value(JOB_APPLICANT, self.other, "job_title")
		self.assertEqual(candidates.get_candidates(job=other_job)["rows"], [])

	def test_the_profile_and_activity_of_another_job_s_candidate_are_refused(self):
		self.assertEqual(candidate.get_candidate(self.mine)["name"], self.mine)
		for call in (candidate.get_candidate, candidate.get_activity):
			with self.subTest(call=call.__name__), self.assertRaises(frappe.PermissionError):
				call(self.other)

	def test_without_the_user_permission_both_are_listed(self):
		with set_user("Administrator"):
			rows = candidates.get_candidates(search=self.name, all_jobs=True)["rows"]
		self.assertEqual({row["name"] for row in rows}, {self.mine, self.other})


class TestTopMatches(IntegrationTestCase):
	def setUp(self):
		self.job = make_job()
		self.applicants = [make_applicant(self.job).name for _index in range(2)]
		details = json.dumps([{"provider": "skills", "matched": ["Python"], "missing": ["Go"]}])
		for score, name in zip((40, 80), self.applicants, strict=True):
			frappe.db.set_value(
				JOB_APPLICANT, name, {"custom_nh_match_score": score, "custom_nh_match_details": details}
			)
		frappe.set_user(make_user(HR, ["HR User"]))

	def tearDown(self):
		frappe.set_user("Administrator")
		super().tearDown()

	def test_the_best_scores_come_first(self):
		with patch("next_hire.utils.ai.ai_settings", return_value=frappe._dict(model="nh-test")):
			result = candidates.get_top_matches(self.job)
		self.assertEqual([row["name"] for row in result["rows"]], list(reversed(self.applicants)))
		self.assertEqual(result["rows"][0]["skills_total"], 2)

	def test_nothing_shows_while_ai_scoring_is_off(self):
		with patch("next_hire.utils.ai.ai_settings", return_value=None):
			result = candidates.get_top_matches(self.job)
		self.assertEqual((result["enabled"], result["rows"]), (False, []))


class TestActivityText(IntegrationTestCase):
	def test_feedback_keeps_its_line_breaks(self):
		comment = "Strong   Vue.\n\n\n\n- Good tests\n- Clear &amp; calm"
		self.assertEqual(
			candidate._text(comment, keep_lines=True), "Strong Vue.\n\n- Good tests\n- Clear & calm"
		)
		self.assertEqual(candidate._text(comment), "Strong Vue. - Good tests - Clear & calm")
