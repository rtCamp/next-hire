# Run every test in this file:
#   bench --site <test-site> run-tests --module next_hire.tests.test_custom_fields

from frappe.tests import UnitTestCase

from next_hire import install
from next_hire.utils.constants import (
	EVENT,
	HIRING_MANAGERS_FIELD,
	INTERVIEW_FEEDBACK,
	JOB_OFFER,
	JOB_OPENING,
	JOB_TYPE_DEFAULT,
	JOB_TYPES,
	MEETING_TYPES,
	REQUIRED_SKILLS_FIELD,
	VERDICTS,
)


class TestCustomFields(UnitTestCase):
	"""`custom_fields.json` repeats some values of `utils/constants.py`: they must stay the same."""

	def setUp(self):
		self.fields = install.custom_fields()

	def field(self, doctype: str, fieldname: str) -> dict:
		return next(field for field in self.fields[doctype] if field["fieldname"] == fieldname)

	def test_select_options_match_constants(self):
		self.assertEqual(
			self.field(EVENT, "custom_nh_meeting_type")["options"], "\n" + "\n".join(MEETING_TYPES)
		)
		job_type = self.field(JOB_OPENING, "custom_nh_job_type")
		self.assertEqual(job_type["options"], "\n".join(JOB_TYPES))
		self.assertEqual(job_type["default"], JOB_TYPE_DEFAULT)
		self.assertEqual(
			self.field(INTERVIEW_FEEDBACK, "custom_nh_recommendation")["options"],
			"\n" + "\n".join(reversed(VERDICTS)),
		)

	def test_field_names_match_constants(self):
		self.field(JOB_OPENING, HIRING_MANAGERS_FIELD)
		self.field(JOB_OPENING, REQUIRED_SKILLS_FIELD)

	def test_rules(self):
		for doctype, fields in self.fields.items():
			for field in fields:
				self.assertTrue(field["fieldname"].startswith("custom_nh_"), field["fieldname"])
				self.assertEqual(field["allow_on_submit"], int(doctype != JOB_OFFER))
		for field in self.fields[JOB_OPENING]:
			self.assertEqual(field.get("permlevel", 0), int(field["fieldname"] in install.PRIVATE_JOB_FIELDS))
