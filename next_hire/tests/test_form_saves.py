import frappe
from frappe.tests import IntegrationTestCase
from frappe.utils import add_days, now_datetime

from next_hire.api import sourcing
from next_hire.tests.utils import make_applicant, make_job, make_user
from next_hire.utils import (
	check_modified,
	merge_rows,
	plain_text,
	reminded_recently,
	resume,
	table_rows,
)
from next_hire.utils.constants import (
	COMMUNICATION,
	FILE,
	JOB_APPLICANT,
	JOB_APPLICANT_OPEN,
	JOB_APPLICANT_REJECTED,
	JOB_OPENING,
	USER,
)

STAGES = "custom_nh_stages"


class TestPlainText(IntegrationTestCase):
	def test_text_between_angle_brackets_stays(self):
		self.assertEqual(plain_text("< 1 year\n1-3 years\n> 3 years"), "< 1 year\n1-3 years\n> 3 years")
		self.assertEqual(plain_text("Budget < 5k and > 2k"), "Budget < 5k and > 2k")

	def test_tags_go(self):
		self.assertEqual(plain_text("Tom & Jerry <b>x</b></p>"), "Tom & Jerry x")


class TestMergeRows(IntegrationTestCase):
	def test_a_row_sent_with_its_name_keeps_other_columns(self):
		doc = frappe.new_doc(JOB_OPENING)
		row = doc.append(STAGES, {"stage": "Screening", "team": "panel@example.com"})
		row.name = "nh-row-1"
		merge_rows(doc, STAGES, [{"stage": "New"}, {"name": "nh-row-1", "stage": "Screening 2"}], ("stage",))
		rows = doc.get(STAGES)
		self.assertEqual([(r.stage, r.idx) for r in rows], [("New", 1), ("Screening 2", 2)])
		self.assertIs(rows[1], row)
		self.assertEqual(rows[1].team, "panel@example.com")

	def test_a_copied_row_does_not_reuse_the_name(self):
		doc = frappe.new_doc(JOB_OPENING)
		doc.append(STAGES, {"stage": "Screening"}).name = "nh-row-1"
		rows = [{"name": "nh-row-1", "stage": "Screening"}, {"name": "nh-row-1", "stage": "Copy"}]
		merge_rows(doc, STAGES, rows, ("stage",))
		self.assertEqual([bool(r.name) for r in doc.get(STAGES)], [True, False])

	def test_a_name_that_is_not_text_makes_a_new_row(self):
		doc = frappe.new_doc(JOB_OPENING)
		doc.append(STAGES, {"stage": "Screening"}).name = "nh-row-1"
		merge_rows(doc, STAGES, [{"name": ["nh-row-1"], "stage": "New"}], ("stage",))
		self.assertEqual([(r.stage, r.name) for r in doc.get(STAGES)], [("New", None)])

	def test_rows_that_are_not_sets_of_fields_are_refused(self):
		self.assertEqual(table_rows(None), [])
		for value in ("New", ["New"], {"stage": "New"}):
			with self.assertRaises(frappe.ValidationError):
				table_rows(value)


class TestCheckModified(IntegrationTestCase):
	def test_an_older_form_is_refused(self):
		doc = frappe.new_doc(JOB_OPENING)
		doc.modified = "2026-12-24 10:00:00.123456"
		check_modified(doc, None)
		check_modified(doc, "2026-12-24 10:00:00.123456")
		with self.assertRaises(frappe.TimestampMismatchError):
			check_modified(doc, "2026-12-24 09:00:00")


class TestReminderAddress(IntegrationTestCase):
	def test_only_the_whole_address_counts(self):
		frappe.get_doc(
			{
				"doctype": COMMUNICATION,
				"subject": "Reminder",
				"communication_type": "Communication",
				"sent_or_received": "Sent",
				"recipients": "Jo Ann <joann@example.com>, other@example.com",
				"reference_doctype": USER,
				"reference_name": "Administrator",
				"email_template": "nh-test-template",
			}
		).db_insert()
		self.assertTrue(reminded_recently(USER, "Administrator", "JoAnn@example.com", "nh-test-template"))
		self.assertFalse(reminded_recently(USER, "Administrator", "ann@example.com", "nh-test-template"))


class TestSourcingChecks(IntegrationTestCase):
	def test_add_from_pool_refuses_a_large_batch(self):
		names = [f"nh-missing-{index}" for index in range(sourcing.MAX_BATCH + 1)]
		with self.assertRaises(frappe.ValidationError):
			sourcing.add_from_pool(make_job(), applicants=names)

	def test_a_resume_the_user_cannot_read_is_refused(self):
		url = f"/private/files/nh-test-{frappe.generate_hash(length=8)}.pdf"
		frappe.get_doc(
			{"doctype": FILE, "file_name": "resume.pdf", "file_url": url, "is_private": 1}
		).db_insert()
		doc = frappe.new_doc(JOB_APPLICANT, resume_attachment=url)
		frappe.set_user(make_user("nh-resume-reader@example.com", ["HR User"]))
		self.addCleanup(frappe.set_user, "Administrator")
		with self.assertRaises(frappe.PermissionError):
			resume.validate_resume_access(doc)

	def test_the_application_in_this_job_is_found_past_the_limit(self):
		job, other = make_job(), make_job()
		email = f"nh-test-{frappe.generate_hash(length=8)}@example.com"
		mine = make_applicant(job, email_id=email)
		# Inserted without hooks: some sites refuse a second application with the same email.
		for _index in range(6):
			frappe.get_doc(
				{
					"doctype": JOB_APPLICANT,
					"name": frappe.generate_hash(length=10),
					"applicant_name": "Test Candidate",
					"email_id": email,
					"job_title": other,
					"status": JOB_APPLICANT_OPEN,
					"creation": add_days(now_datetime(), 1),
				}
			).db_insert()
		self.assertEqual(sourcing.duplicates(job, [email])[email]["in_job"]["name"], mine.name)

	def test_the_talent_pool_ignores_case_of_emails_in_the_job(self):
		job, other = make_job(), make_job()
		email = f"nh-test-{frappe.generate_hash(length=8)}@example.com"
		make_applicant(job, email_id=email.capitalize())
		past = make_applicant(other, email_id=email)
		frappe.db.set_value(JOB_APPLICANT, past.name, "status", JOB_APPLICANT_REJECTED)
		rows = sourcing.get_talent_pool(job, txt="nh-test", limit=100)["rows"]
		self.assertNotIn(past.name, [row["id"] for row in rows])
