import json

from frappe.tests import IntegrationTestCase

from next_hire.api.candidate import _answers


class TestApplicationAnswers(IntegrationTestCase):
	"""A value written by hand must not break the page."""

	def test_rows_in_order_with_empty_answers_kept(self):
		value = json.dumps(
			[{"question": "GitHub", "answer": "https://github.com/asha"}, {"question": "Twitter"}]
		)
		self.assertEqual(
			_answers(value),
			[
				{"question": "GitHub", "answer": "https://github.com/asha"},
				{"question": "Twitter", "answer": ""},
			],
		)

	def test_rows_without_a_question_or_with_a_non_text_answer_are_left_out_or_blanked(self):
		value = json.dumps(
			[
				{"answer": "no question"},
				{"question": "", "answer": "empty question"},
				{"question": 5, "answer": "number question"},
				"not a row",
				{"question": "Age", "answer": 30},
			]
		)
		self.assertEqual(_answers(value), [{"question": "Age", "answer": ""}])

	def test_anything_but_a_list_has_no_answers(self):
		for value in (None, "", "not json", json.dumps({"question": "a"}), json.dumps("text")):
			self.assertEqual(_answers(value), [], repr(value))
