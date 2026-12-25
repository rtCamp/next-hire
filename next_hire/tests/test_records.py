import frappe
from frappe.tests import IntegrationTestCase, set_user

from next_hire.api import records
from next_hire.tests.utils import TEST_STAGES, make_offer, make_stage, make_user, unique
from next_hire.utils.constants import (
	DOCSTATUS_CANCELLED,
	DOCSTATUS_SUBMITTED,
	INTERVIEW_PIPELINE_TEMPLATE,
	JOB_OFFER,
	SKILL,
	USER,
)

MANAGER = "nh-records-manager@example.com"


class TestRecords(IntegrationTestCase):
	def setUp(self):
		make_user(MANAGER, ["HR Manager"])
		frappe.set_user(MANAGER)

	def tearDown(self):
		frappe.set_user("Administrator")
		super().tearDown()

	def test_save_record_creates_and_changes_a_skill(self):
		name = records.save_record(SKILL, {"skill_name": unique("nh-records"), "description": "Old"})
		records.save_record(SKILL, {"description": "New"}, name=name)
		self.assertEqual(frappe.db.get_value(SKILL, name, "description"), "New")

	def test_save_record_refuses_a_stale_form(self):
		name = records.save_record(SKILL, {"skill_name": unique("nh-records")})
		with self.assertRaises(frappe.TimestampMismatchError):
			records.save_record(SKILL, {"description": "New"}, name=name, modified="2020-01-01 00:00:00")

	def test_save_record_checks_permission_before_the_form_date(self):
		name = records.save_record(SKILL, {"skill_name": unique("nh-records")})
		with set_user(make_user("nh-records-user@example.com", ["HR User"])):
			with self.assertRaises(frappe.PermissionError):
				records.save_record(SKILL, {"description": "New"}, name=name, modified="2020-01-01 00:00:00")

	def test_save_record_refuses_a_row_that_is_not_a_set_of_fields(self):
		name = records.save_record(
			INTERVIEW_PIPELINE_TEMPLATE,
			{
				"template_name": unique("nh-records-template"),
				"stages": [{"stage": make_stage(TEST_STAGES[0])}],
			},
		)
		for rows in (["Screening"], "Screening"):
			with self.assertRaises(frappe.ValidationError):
				records.save_record(INTERVIEW_PIPELINE_TEMPLATE, {"stages": rows}, name=name)

	def test_save_record_refuses_a_doctype_that_is_not_a_hiring_record(self):
		with self.assertRaises(frappe.PermissionError):
			records.save_record(USER, {"first_name": "Someone"})

	def test_an_hr_user_cannot_create_a_skill(self):
		with set_user(make_user("nh-records-user@example.com", ["HR User"])):
			with self.assertRaises(frappe.PermissionError):
				records.save_record(SKILL, {"skill_name": unique("nh-records")})

	def test_an_offer_is_submitted_cancelled_and_amended(self):
		offer = make_offer()
		records.submit_record(JOB_OFFER, offer)
		self.assertEqual(frappe.db.get_value(JOB_OFFER, offer, "docstatus"), DOCSTATUS_SUBMITTED)
		records.cancel_record(JOB_OFFER, offer)
		self.assertEqual(frappe.db.get_value(JOB_OFFER, offer, "docstatus"), DOCSTATUS_CANCELLED)
		amended = records.amend_record(JOB_OFFER, offer)
		self.assertEqual(frappe.db.get_value(JOB_OFFER, amended, "amended_from"), offer)
		with self.assertRaises(frappe.ValidationError):
			records.amend_record(JOB_OFFER, offer)

	def test_only_a_cancelled_offer_is_amended(self):
		with self.assertRaises(frappe.ValidationError):
			records.amend_record(JOB_OFFER, make_offer())

	def test_an_hr_user_cannot_cancel_an_offer(self):
		offer = make_offer()
		records.submit_record(JOB_OFFER, offer)
		with set_user(make_user("nh-records-user@example.com", ["HR User"])):
			with self.assertRaises(frappe.PermissionError):
				records.cancel_record(JOB_OFFER, offer)

	def test_get_records_finds_a_skill_and_counts_it(self):
		name = records.save_record(SKILL, {"skill_name": unique("nh-records-find")})
		page = records.get_records(SKILL, search=name)
		self.assertEqual([row.name for row in page["rows"]], [name])
		self.assertEqual(records.get_records_count(SKILL, search=name), {"count": 1, "more": False})

	def test_get_records_refuses_an_unknown_sort(self):
		with self.assertRaises(frappe.ValidationError):
			records.get_records(SKILL, sort="skill_name")
