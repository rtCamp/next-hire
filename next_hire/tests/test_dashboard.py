from datetime import date
from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase, set_user
from frappe.utils import now_datetime, today

from next_hire.api import dashboard as api
from next_hire.tests.utils import make_user
from next_hire.utils import MAX_PERIOD_DAYS, Period, buckets
from next_hire.utils.constants import EMPLOYEE, JOB_APPLICANT, JOB_APPLICANT_OPEN, JOB_OFFER, JOB_OPENING

ENDPOINTS = (
	"get_summary",
	"get_applications",
	"get_funnel",
	"get_applicant_sources",
	"get_hire_sources",
	"get_hires_by_department",
	"get_hiring_plan",
	"get_time_to_hire",
	"get_job_pipeline",
)


def insert_applicant(applicant_name: str, email_id: str) -> str:
	"""Write a Job Applicant row without its doc events.

	Other apps on a bench can add Job Applicant hooks with their own required data
	(for example a linked Job Opening). The dashboard only counts rows, so the test
	must not depend on them. The test transaction rolls the row back.
	"""
	timestamp = now_datetime()
	applicant = frappe.new_doc(JOB_APPLICANT)
	applicant.update(
		{
			"name": frappe.generate_hash(length=12),
			"applicant_name": applicant_name,
			"email_id": email_id,
			"status": JOB_APPLICANT_OPEN,
			"owner": frappe.session.user,
			"modified_by": frappe.session.user,
			"creation": timestamp,
			"modified": timestamp,
		}
	)
	applicant.db_insert()
	return applicant.name


class TestPeriod(IntegrationTestCase):
	def test_previous_period_has_the_same_length(self):
		period = Period(date(2026, 7, 1), date(2026, 9, 28))
		self.assertEqual(period.previous.days, period.days)
		self.assertEqual(period.previous.end, date(2026, 6, 30))

	def test_default_period_ends_today(self):
		period = Period.from_args()
		self.assertEqual(str(period.end), today())
		self.assertEqual(period.days, 30)

	def test_rejects_reversed_and_long_ranges(self):
		with self.assertRaises(frappe.ValidationError):
			Period.from_args("2026-09-01", "2026-08-01")
		with self.assertRaises(frappe.ValidationError):
			Period.from_args("2024-01-01", "2026-01-01")
		self.assertEqual(Period.from_args("2025-01-01", "2026-01-01").days, MAX_PERIOD_DAYS)

	def test_buckets_cover_the_period(self):
		period = Period(date(2026, 7, 15), date(2026, 9, 2))
		self.assertEqual(buckets(period, "month"), [date(2026, 7, 1), date(2026, 8, 1), date(2026, 9, 1)])
		weeks = buckets(Period(date(2026, 9, 1), date(2026, 9, 30)), "week")
		self.assertEqual(len(weeks), 5)
		self.assertEqual(weeks[-1], date(2026, 9, 29))


class TestDashboardAccess(IntegrationTestCase):
	def test_every_endpoint_answers_a_recruiter(self):
		user = make_user("nh-dashboard-recruiter@example.com", ["HR User"])
		with set_user(user):
			for endpoint in ENDPOINTS:
				self.assertIsNotNone(getattr(api, endpoint)(), endpoint)

	def test_user_without_job_applicant_read_is_refused(self):
		user = make_user("nh-dashboard-no-role@example.com", [])
		with set_user(user):
			self.assertFalse(frappe.has_permission(JOB_APPLICANT, "read"))
			for endpoint in ENDPOINTS:
				with self.assertRaises(frappe.PermissionError, msg=endpoint):
					getattr(api, endpoint)()

	def test_an_interviewer_reads_candidates_and_jobs_but_cannot_email(self):
		user = make_user("nh-dashboard-interviewer@example.com", ["Interviewer"])
		with set_user(user):
			self.assertTrue(frappe.has_permission(JOB_APPLICANT, "read"))
			self.assertTrue(frappe.has_permission(JOB_OPENING, "read"))
			self.assertFalse(frappe.has_permission(JOB_APPLICANT, "email"))

	def test_an_interviewer_is_refused(self):
		user = make_user("nh-dashboard-interviewer@example.com", ["Interviewer"])
		with set_user(user):
			for endpoint in ENDPOINTS:
				with self.assertRaises(frappe.PermissionError, msg=endpoint):
					getattr(api, endpoint)()

	def test_summary_leaves_out_tiles_the_user_cannot_read(self):
		def has_permission(doctype, ptype="read", *args, **kwargs):
			return doctype not in (EMPLOYEE, JOB_OFFER, JOB_OPENING)

		with patch("next_hire.api.dashboard.frappe.has_permission", side_effect=has_permission):
			summary = api.get_summary()
		self.assertIsNotNone(summary["applications"])
		for key in ("open_jobs", "hires", "avg_time_to_hire", "offer_acceptance_rate"):
			self.assertIsNone(summary[key], key)


class TestDashboardCounts(IntegrationTestCase):
	def test_new_application_is_counted(self):
		before = api.get_applications()["total"]
		insert_applicant("NH Dashboard Test", "nh-dashboard-applicant@example.com")
		applications = api.get_applications()
		self.assertEqual(applications["total"], before + 1)
		self.assertEqual(sum(row["count"] for row in applications["rows"]), applications["total"])
		funnel = api.get_funnel()
		# Without Recruitment Funnel steps the funnel is empty; with them, Applied comes first.
		if funnel:
			self.assertEqual(funnel[0]["count"], applications["total"])

	def test_table_page_size_is_capped(self):
		self.assertLessEqual(len(api.get_job_pipeline(limit=10_000)["rows"]), 100)

	def test_source_bucket(self):
		self.assertEqual(api._source_key("Employee Referral", "google"), ("Employee Referral", None))
		self.assertEqual(api._source_key(None, " Google "), ("google", "campaign"))
		self.assertEqual(api._source_key("", ""), (None, None))
