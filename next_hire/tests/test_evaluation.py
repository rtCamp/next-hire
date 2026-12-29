from unittest.mock import patch

import frappe
from frappe.model.base_document import get_controller
from frappe.tests import IntegrationTestCase
from frappe.utils import add_days, today

from next_hire.api import evaluation
from next_hire.tests.utils import (
	TEST_SKILL,
	make_interview,
	make_interview_type,
	make_skill,
	make_user,
	unique,
)
from next_hire.utils.constants import INTERVIEW, INTERVIEW_FEEDBACK, INTERVIEW_QUESTION


class TestEvaluationForm(IntegrationTestCase):
	def setUp(self):
		self.skill = make_skill(unique("nh-test-skill"))
		self.other = make_skill(unique("nh-test-other"))
		self.interview_type = make_interview_type(unique("nh-test-type"))

	def question(self, text: str) -> str:
		return (
			frappe.get_doc({"doctype": INTERVIEW_QUESTION, "question": unique(text), "skill": self.skill})
			.insert(ignore_permissions=True)
			.name
		)

	def test_a_library_question_keeps_its_skill(self):
		question = self.question("Explain caching")
		with self.assertRaises(frappe.ValidationError):
			evaluation.save_form(
				self.interview_type, [self.other], [{"question": question, "skill": self.other}]
			)

	def test_the_most_used_question_comes_first_even_when_old(self):
		used = self.question("Old question")
		for _index in range(evaluation.MAX_QUESTIONS * 2):
			self.question("New question")
		evaluation.save_form(self.interview_type, [self.skill], [{"question": used, "skill": self.skill}])
		self.assertEqual(evaluation.get_questions(self.skill)[0], {"question": used, "used_in": 1})

	def test_a_search_counts_how_often_a_question_is_used(self):
		used = self.question("Searchable question")
		evaluation.save_form(self.interview_type, [self.skill], [{"question": used, "skill": self.skill}])
		self.assertEqual(evaluation.get_questions(self.skill, used), [{"question": used, "used_in": 1}])

	def test_a_form_saves_again_after_its_question_moves_skill(self):
		question = self.question("Moved question")
		evaluation.save_form(self.interview_type, [self.skill], [{"question": question, "skill": self.skill}])
		frappe.db.set_value(INTERVIEW_QUESTION, question, "skill", self.other)
		evaluation.save_form(self.interview_type, [self.skill], [{"question": question, "skill": self.skill}])
		with self.assertRaises(frappe.ValidationError):
			evaluation.save_form(
				make_interview_type(unique("nh-test-type")),
				[self.skill],
				[{"question": question, "skill": self.skill}],
			)

	def test_a_typed_underscore_is_not_a_wildcard(self):
		self.question("Plain")
		self.assertEqual(evaluation.get_questions(self.skill, "_"), [])


class TestSubmitEvaluation(IntegrationTestCase):
	def setUp(self):
		self.panelist = make_user("nh-evaluation-panelist@example.com", ["Interviewer"])
		self.interview = self.make_interview(today())
		frappe.set_user(self.panelist)

	def make_interview(self, day) -> str:
		interview = make_interview(panel=[self.panelist])
		# An installed app may clear the date on insert.
		frappe.db.set_value(INTERVIEW, interview, "scheduled_on", day)
		return interview

	def tearDown(self):
		frappe.set_user("Administrator")
		super().tearDown()

	def submit(self, recommendation: str = "Yes") -> dict:
		answers = [{"skill": TEST_SKILL, "question": None, "verdict": recommendation}]
		with patch("frappe.sendmail"):
			return evaluation.submit_evaluation(self.interview, recommendation, answers, "Clear answers")

	def test_a_panelist_submits_feedback_with_the_skill_rating(self):
		result = self.submit()
		feedback = frappe.get_doc(INTERVIEW_FEEDBACK, result["name"])
		self.assertEqual((feedback.docstatus, feedback.interviewer), (1, self.panelist))
		self.assertEqual([row.skill for row in feedback.skill_assessment], [TEST_SKILL])
		self.assertEqual(evaluation.get_evaluation(self.interview)["mine"]["recommendation"], "Yes")

	def test_the_average_rating_is_set_when_validate_skips_it(self):
		controller = get_controller(INTERVIEW_FEEDBACK)
		with patch.object(controller, "calculate_average_rating", lambda doc: None):
			name = self.submit("Strong yes")["name"]
		self.assertEqual(frappe.db.get_value(INTERVIEW_FEEDBACK, name, "average_rating"), 1)

	def test_a_second_submit_replaces_the_first(self):
		first = self.submit()["name"]
		second = self.submit("Strong yes")["name"]
		self.assertEqual(frappe.db.get_value(INTERVIEW_FEEDBACK, first, "docstatus"), 2)
		self.assertEqual(frappe.db.get_value(INTERVIEW_FEEDBACK, second, "amended_from"), first)

	def test_a_comment_is_required(self):
		with self.assertRaises(frappe.ValidationError):
			evaluation.submit_evaluation(self.interview, "Yes", [{"skill": TEST_SKILL, "verdict": "Yes"}])

	def test_someone_off_the_panel_cannot_submit(self):
		frappe.set_user(make_user("nh-evaluation-hr@example.com", ["HR User"]))
		self.assertTrue(evaluation.get_evaluation(self.interview)["blocker"])
		with self.assertRaisesRegex(frappe.ValidationError, "Only the interview panel"):
			self.submit()

	def test_an_interview_tomorrow_cannot_be_evaluated_yet(self):
		frappe.set_user("Administrator")
		self.interview = self.make_interview(add_days(today(), 1))
		frappe.set_user(self.panelist)
		with self.assertRaisesRegex(frappe.ValidationError, "You can evaluate this interview from"):
			self.submit()

	def test_get_form_lists_the_skills_of_the_type(self):
		frappe.set_user("Administrator")
		form = evaluation.get_form(make_interview_type())
		self.assertIn(TEST_SKILL, [section["skill"] for section in form["skills"]])

	def test_get_skills_matches_the_name(self):
		frappe.set_user("Administrator")
		self.assertIn(TEST_SKILL, [row["skill"] for row in evaluation.get_skills(TEST_SKILL)])
