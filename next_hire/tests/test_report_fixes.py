# Regression tests for the manual testing report fixes of 11 Nov 2026. Run on a test site:
#   bench --site <test-site> run-tests --module next_hire.tests.test_report_fixes

from unittest import SkipTest
from unittest.mock import patch

import frappe
from frappe.model import std_fields
from frappe.tests import IntegrationTestCase
from frappe.utils import add_years, today

from next_hire.api import candidate, candidates, jobs, records, sourcing
from next_hire.utils import field_filters, filter_fields, number_format, renamed_job
from next_hire.utils.constants import COMMENT, EMPLOYEE, JOB_APPLICANT, JOB_OPENING, STATUS_LOG

SOURCE_DOCTYPE = "Job Applicant Source"


def open_job() -> str:
	job = frappe.db.get_value(JOB_OPENING, {"status": "Open"}, "name")
	if not job:
		raise SkipTest("No open Job Opening on this site")
	return job


def make_applicant(email: str, **values) -> frappe._dict:
	return frappe.get_doc(
		{
			"doctype": JOB_APPLICANT,
			"applicant_name": "Report Fix Test",
			"email_id": email,
			"job_title": open_job(),
			**values,
		}
	).insert(ignore_permissions=True)


def without(ptype: str | None = None, doctype: str | None = None):
	"""frappe.has_permission, refusing one permission type or one doctype."""
	has_permission = frappe.has_permission

	def check(target, ptype_asked="read", *args, **kwargs):
		if (ptype and ptype_asked == ptype) or (doctype and target == doctype):
			return False
		return has_permission(target, ptype_asked, *args, **kwargs)

	return patch("frappe.has_permission", side_effect=check)


def note_rename(job: str, old_name: str) -> None:
	"""The Edit comment Frappe adds on a rename, with both names in bold."""
	frappe.get_doc(
		{
			"doctype": COMMENT,
			"comment_type": "Edit",
			"reference_doctype": JOB_OPENING,
			"reference_name": job,
			"content": f"renamed from <strong>{old_name}</strong> to <strong>{job}</strong>",
		}
	).insert(ignore_permissions=True)


class TestRenamedJob(IntegrationTestCase):
	def test_an_old_name_finds_the_renamed_job(self):
		job = open_job()
		note_rename(job, "nh-test-old-name")

		self.assertEqual(renamed_job("nh-test-old-name"), job)
		self.assertEqual(jobs.get_job("nh-test-old-name")["name"], job)

	def test_every_job_endpoint_follows_a_rename(self):
		# The Job page sends the old name until it moves to the new address.
		job = open_job()
		note_rename(job, "nh-test-old-name")

		self.assertEqual(jobs.get_job_stages("nh-test-old-name"), jobs.get_job_stages(job))
		self.assertEqual(jobs.get_job_team("nh-test-old-name"), jobs.get_job_team(job))
		self.assertEqual(jobs.get_job_form("nh-test-old-name")["values"], jobs.get_job_form(job)["values"])
		self.assertEqual(sourcing.get_add_context("nh-test-old-name")["job"], job)
		self.assertEqual(candidates.get_stages(job="nh-test-old-name"), candidates.get_stages(job=job))

	def test_a_missing_job_stays_missing(self):
		self.assertEqual(renamed_job("nh-test-never-existed"), "nh-test-never-existed")
		self.assertRaises(frappe.DoesNotExistError, jobs.get_job, "nh-test-never-existed")


class TestJobsSortByLastActivity(IntegrationTestCase):
	def test_a_new_application_moves_the_job_up(self):
		# Last updated sorts by the Last activity column: the later of the job's
		# `modified` and its newest application.
		job = open_job()
		frappe.db.set_value(JOB_OPENING, job, "modified", "2000-01-01 00:00:00", update_modified=False)
		make_applicant("nh-report-fix-sort@example.com", job_title=job)
		if str(frappe.db.get_value(JOB_OPENING, job, "modified")) != "2000-01-01 00:00:00":
			raise SkipTest("A hook on this site updates the job when a candidate applies")

		rows = jobs.get_jobs(sort="last_updated", order="desc", limit=1)["rows"]

		self.assertEqual(rows[0]["name"], job)


class TestCandidateEmailHidden(IntegrationTestCase):
	def test_search_hides_and_ignores_the_email_without_the_email_permission(self):
		applicant = make_applicant("nh-report-fix-search@example.com", applicant_name="Zyx Report Fix")

		with without(ptype="email"):
			by_name = candidates.search_candidates("Zyx Report Fix")
			by_email = candidates.search_candidates("nh-report-fix-search@")

		self.assertIn(applicant.name, [row["name"] for row in by_name])
		self.assertTrue(all(row["email"] is None for row in by_name))
		self.assertNotIn(applicant.name, [row["name"] for row in by_email])

	def test_search_shows_the_email_with_the_permission(self):
		applicant = make_applicant("nh-report-fix-email@example.com", applicant_name="Wvu Report Fix")

		rows = candidates.search_candidates("nh-report-fix-email@")

		self.assertIn(
			"nh-report-fix-email@example.com",
			[row["email"] for row in rows if row["name"] == applicant.name],
		)


class TestEditableLinkFields(IntegrationTestCase):
	def test_a_link_field_needs_select_on_its_doctype(self):
		applicant = make_applicant("nh-report-fix-source@example.com")
		self.assertIn("source", candidate._editable_fields(applicant.name, True))

		with without(doctype=SOURCE_DOCTYPE):
			editable = candidate._editable_fields(applicant.name, True)

		self.assertNotIn("source", editable)
		self.assertIn("country", editable)


class TestFilterFields(IntegrationTestCase):
	def test_comments_are_never_offered(self):
		# Some Frappe versions list `_comments` among the standard fields.
		comments = {"fieldname": "_comments", "fieldtype": "Text", "label": "Comments"}
		with patch("next_hire.utils.std_fields", [*std_fields, comments]):
			fields = [field["fieldname"] for field in filter_fields(JOB_OPENING)]

		self.assertNotIn("_comments", fields)
		self.assertIn("name", fields)

	def test_hidden_fields_are_not_offered(self):
		df = frappe.get_meta(JOB_OPENING).get_field("description")
		with patch.object(df, "hidden", 1):
			fields = [field["fieldname"] for field in filter_fields(JOB_OPENING)]

		self.assertNotIn("description", fields)
		self.assertIn("job_title", fields)

	def test_a_datetime_compares_whole_days_before_and_after(self):
		# "After 25 Nov" leaves out the jobs posted on 25 Nov, also from a link that sent midnight.
		for value in ("2026-11-25", "2026-11-25 00:00:00"):
			self.assertEqual(
				field_filters(JOB_OPENING, [["posted_on", ">", value]]),
				[["posted_on", ">", "2026-11-25 23:59:59.999999"]],
			)
		self.assertEqual(
			field_filters(JOB_OPENING, [["modified", "<=", "2024-09-20"]]),
			[["modified", "<=", "2024-09-20 23:59:59.999999"]],
		)
		self.assertEqual(
			field_filters(JOB_OPENING, [["modified", ">=", "2024-09-20 00:00:00"]]),
			[["modified", ">=", "2024-09-20 00:00:00"]],
		)
		# A time other than midnight is compared as it is.
		self.assertEqual(
			field_filters(JOB_OPENING, [["modified", "<=", "2024-09-20 10:30:00"]]),
			[["modified", "<=", "2024-09-20 10:30:00"]],
		)


class TestNumberFormat(IntegrationTestCase):
	def test_a_currency_groups_as_it_writes_numbers(self):
		# The Job page's salary range: INR as 24,00,000, not 2,400,000.
		frappe.db.set_value("Currency", "INR", "number_format", "#,##,###.##")
		self.assertEqual(number_format("INR"), "#,##,###.##")
		self.assertEqual(number_format(None), frappe.db.get_default("number_format") or "#,###.##")


class TestRecordFormFields(IntegrationTestCase):
	def test_a_repeated_field_shows_once(self):
		# A Custom Field that repeats a field's name puts it in the meta twice.
		meta = frappe.get_meta(JOB_OPENING)
		field = next(df for df in meta.fields if df.fieldname == "job_title")
		doubled = frappe._dict(name=meta.name, fields=[*meta.fields, field])

		names = [row.get("fieldname") for row in records._form_fields(doubled, frappe.new_doc(JOB_OPENING))]

		self.assertEqual(names.count("job_title"), 1)


class TestHiredStatusLog(IntegrationTestCase):
	def test_hiring_logs_the_status_hrms_sets(self):
		company = frappe.db.get_value(JOB_OPENING, open_job(), "company")
		gender = frappe.db.get_value("Gender", {}, "name")
		if not (company and gender):
			raise SkipTest("Needs a company on the open job and a Gender")
		applicant = make_applicant("nh-report-fix-hire@example.com")
		applicant.status = "Hold"
		applicant.save(ignore_permissions=True)

		frappe.get_doc(
			{
				"doctype": EMPLOYEE,
				"first_name": "Report Fix Hire",
				"gender": gender,
				"date_of_birth": add_years(today(), -25),
				"date_of_joining": today(),
				"company": company,
				"status": "Active",
				"job_applicant": applicant.name,
			}
		).insert(ignore_permissions=True)

		self.assertEqual(frappe.db.get_value(JOB_APPLICANT, applicant.name, "status"), "Accepted")
		last = frappe.get_all(
			STATUS_LOG,
			filters={"applicant": applicant.name},
			fields=["from_status", "to_status"],
			order_by="creation desc",
			limit=1,
		)[0]
		self.assertEqual((last.from_status, last.to_status), ("Hold", "Accepted"))
