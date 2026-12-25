from unittest.mock import patch

import frappe
from frappe.model.document import Document
from frappe.tests import IntegrationTestCase, set_user

from next_hire.api import sourcing
from next_hire.tests.utils import TEST_STAGES, make_applicant, make_employee, make_job, make_user
from next_hire.utils.constants import (
	FILE,
	JOB_APPLICANT,
	JOB_APPLICANT_HOLD,
	JOB_OPENING,
	JOB_OPENING_CLOSED,
)

HR = "nh-sourcing-hr@example.com"


def email() -> str:
	return f"nh-sourcing-{frappe.generate_hash(length=8)}@example.com"


def uploaded_file(file_url: str) -> str:
	"""A File row of the user's upload, without the file on disk: tests patch its content."""
	doc = frappe.get_doc(
		{"doctype": FILE, "file_url": file_url, "file_name": file_url.rsplit("/", 1)[-1], "is_private": 1}
	)
	doc.owner = frappe.session.user
	doc.db_insert()
	return file_url


class TestAddCandidates(IntegrationTestCase):
	def setUp(self):
		make_user(HR, ["HR User"])
		self.job = make_job()
		frappe.set_user(HR)

	def tearDown(self):
		frappe.set_user("Administrator")
		super().tearDown()

	def test_add_candidates_adds_new_emails_and_skips_the_job_s_own(self):
		first, second = email(), email()
		sourcing.add_candidates(self.job, [{"email": first, "full_name": "Ann Lee"}], send_emails=0)
		result = sourcing.add_candidates(
			self.job,
			[{"email": first}, {"email": second, "full_name": "Bo Kim"}, {"email": "not-an-email"}],
			stage=TEST_STAGES[0],
			send_emails=0,
		)
		self.assertEqual([row["email"] for row in result["skipped"]], [first])
		self.assertEqual([row["index"] for row in result["failed"]], [2])
		[added] = result["added"]
		self.assertEqual(
			frappe.db.get_value(JOB_APPLICANT, added["name"], ["email_id", "custom_nh_stage"]),
			(second, TEST_STAGES[0]),
		)

	def test_add_candidates_refuses_a_closed_job(self):
		frappe.db.set_value(JOB_OPENING, self.job, "status", JOB_OPENING_CLOSED)
		with self.assertRaises(frappe.ValidationError):
			sourcing.add_candidates(self.job, [{"email": email()}], send_emails=0)

	def test_add_candidates_refuses_a_stage_of_another_job(self):
		with self.assertRaises(frappe.ValidationError):
			sourcing.add_candidates(
				self.job, [{"email": email()}], stage="nh-test Not A Stage", send_emails=0
			)

	def test_an_interviewer_cannot_add_candidates(self):
		with set_user(make_user("nh-sourcing-interviewer@example.com", ["Interviewer"])):
			with self.assertRaises(frappe.PermissionError):
				sourcing.add_candidates(self.job, [{"email": email()}], send_emails=0)

	def test_add_from_pool_links_the_past_application(self):
		frappe.set_user("Administrator")
		past = make_applicant(make_job(), applicant_name="Pool Person", status=JOB_APPLICANT_HOLD)
		frappe.set_user(HR)
		[added] = sourcing.add_from_pool(self.job, applicants=[past.name], send_emails=0)["added"]
		new = frappe.db.get_value(
			JOB_APPLICANT, added["name"], ["email_id", "custom_nh_previous_application"], as_dict=True
		)
		self.assertEqual((new.email_id, new.custom_nh_previous_application), (past.email_id, past.name))

	def test_check_duplicates_names_the_application_in_the_job(self):
		frappe.set_user("Administrator")
		applicant = make_applicant(self.job)
		frappe.set_user(HR)
		found = sourcing.check_duplicates(self.job, [applicant.email_id, email()])
		self.assertEqual(list(found), [applicant.email_id])
		self.assertEqual(found[applicant.email_id]["in_job"]["name"], applicant.name)

	def test_an_interviewer_cannot_read_the_job_s_stages_or_the_talent_pool(self):
		frappe.set_user("Administrator")
		past = make_applicant(make_job(), status=JOB_APPLICANT_HOLD)
		calls = {
			"get_add_context": lambda: sourcing.get_add_context(self.job),
			"get_talent_pool": lambda: sourcing.get_talent_pool(self.job),
			"add_from_pool": lambda: sourcing.add_from_pool(self.job, applicants=[past.name], send_emails=0),
			"check_duplicates": lambda: sourcing.check_duplicates(self.job, [past.email_id]),
		}
		with set_user(make_user("nh-sourcing-interviewer@example.com", ["Interviewer"])):
			for name, call in calls.items():
				with self.subTest(method=name), self.assertRaises(frappe.PermissionError):
					call()

	def test_add_context_hides_the_stages_without_level_1_read(self):
		self.assertTrue(sourcing.get_add_context(self.job)["stages"])
		with patch.object(Document, "has_permlevel_access_to", return_value=False):
			self.assertEqual(sourcing.get_add_context(self.job)["stages"], [])


class TestUploads(IntegrationTestCase):
	def setUp(self):
		make_user(HR, ["HR User"])
		frappe.set_user(HR)

	def tearDown(self):
		frappe.set_user("Administrator")
		super().tearDown()

	def test_read_spreadsheet_returns_the_header_rows_and_suggestions(self):
		file_url = uploaded_file(f"/private/files/nh-test-{frappe.generate_hash(length=6)}.csv")
		content = b"Email,Full Name\nann@example.com,Ann Lee\n,\n"
		with patch("frappe.core.doctype.file.file.File.get_content", return_value=content):
			result = sourcing.read_spreadsheet(file_url)
		self.assertEqual(result["columns"], ["Email", "Full Name"])
		self.assertEqual(result["rows"], [["ann@example.com", "Ann Lee"]])
		self.assertEqual(len(result["suggested"]), 2)

	def test_read_spreadsheet_refuses_another_user_s_private_file(self):
		frappe.set_user("Administrator")
		file_url = uploaded_file(f"/private/files/nh-test-{frappe.generate_hash(length=6)}.csv")
		frappe.set_user(HR)
		with self.assertRaises(frappe.PermissionError):
			sourcing.read_spreadsheet(file_url)

	def test_parse_resume_reads_the_email_and_finds_the_duplicate(self):
		job = make_job()
		frappe.set_user("Administrator")
		applicant = make_applicant(job)
		frappe.set_user(HR)
		file_url = uploaded_file(f"/private/files/nh-test-{frappe.generate_hash(length=6)}.pdf")
		with patch.object(sourcing, "read_resume", return_value=(f"Ann Lee\n{applicant.email_id}", [])):
			result = sourcing.parse_resume(file_url, job)
		self.assertEqual(result["values"]["email"], applicant.email_id)
		self.assertEqual(result["duplicate"]["in_job"]["name"], applicant.name)


class TestReferralRequests(IntegrationTestCase):
	def setUp(self):
		make_user(HR, ["HR Manager"])
		self.job = make_job()
		self.employees = [make_employee(company_email=email()), make_employee()]
		frappe.set_user(HR)

	def tearDown(self):
		frappe.set_user("Administrator")
		super().tearDown()

	def test_count_names_who_has_no_email(self):
		result = sourcing.count_referral_recipients(self.job, employees=self.employees)
		self.assertEqual(result["count"], 1)
		self.assertEqual(len(result["no_email"]), 1)

	def test_send_referral_request_emails_each_person_with_a_link(self):
		settings = frappe._dict(referral_parameter="ref")
		with (
			patch.object(sourcing, "careers_job_url", return_value="https://jobs.example.com/job"),
			patch.object(sourcing, "get_settings", return_value=settings),
			patch("frappe.sendmail") as sendmail,
		):
			result = sourcing.send_referral_request(self.job, "Know anyone?", employees=self.employees)
		self.assertEqual(result, {"sent": 1, "skipped": []})
		self.assertIn(f"ref={self.employees[0]}", sendmail.call_args.kwargs["message"])

	def test_send_referral_request_needs_the_careers_site(self):
		with (
			patch.object(sourcing, "careers_job_url", return_value=None),
			self.assertRaises(frappe.ValidationError),
		):
			sourcing.send_referral_request(self.job, "Know anyone?", employees=self.employees)
