from datetime import date, datetime, timedelta
from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase, set_user

from next_hire.api import calendar, candidate, candidates, home, jobs
from next_hire.patches import fill_status_log
from next_hire.tests.utils import make_applicant, make_job, make_user
from next_hire.utils import (
	MAX_LIST_ROWS,
	clock_time,
	first_assignee,
	interview_ended,
	list_count,
	paged,
	pipeline,
)
from next_hire.utils.constants import JOB_APPLICANT, JOB_OPENING
from next_hire.utils.matching import calculate_match
from next_hire.utils.notes import preview_text
from next_hire.utils.resume import find_skills
from next_hire.utils.settings import fresh_since

# Endpoints that need no arguments, with the doctype each one checks first.
READ_ENDPOINTS = (
	(home.get_interviews, "Interview"),
	(home.get_applicants_to_review, JOB_APPLICANT),
	(home.get_tasks, "ToDo"),
	(home.get_offers, "Job Offer"),
	(home.get_pending_feedback, "Interview"),
	(home.get_evaluations, "Interview"),
	(calendar.get_actions, "Interview"),
	(jobs.get_summary, JOB_OPENING),
	(jobs.get_candidate_totals, JOB_OPENING),
	(jobs.get_jobs, JOB_OPENING),
	(jobs.get_jobs_count, JOB_OPENING),
	(candidates.get_candidates, JOB_APPLICANT),
	(candidates.get_candidates_count, JOB_APPLICANT),
	(candidates.get_stages, JOB_APPLICANT),
	(candidates.get_job_options, JOB_APPLICANT),
)


class TestPageAccess(IntegrationTestCase):
	def test_every_endpoint_answers_a_recruiter(self):
		user = make_user("nh-pages-recruiter@example.com", ["HR User"])
		with set_user(user):
			for endpoint, _doctype in READ_ENDPOINTS:
				self.assertIsNotNone(endpoint(), endpoint.__name__)
			self.assertIsNotNone(home.get_summary())

	def test_user_without_read_is_refused(self):
		user = make_user("nh-pages-nobody@example.com", [])
		with set_user(user):
			for endpoint, doctype in READ_ENDPOINTS:
				if frappe.has_permission(doctype, "read"):
					continue
				with self.assertRaises(frappe.PermissionError, msg=endpoint.__name__):
					endpoint()

	def test_summary_leaves_out_numbers_the_user_cannot_read(self):
		user = make_user("nh-pages-nobody@example.com", [])
		with set_user(user):
			summary = home.get_summary()
			for key, doctype in (
				("open_jobs", JOB_OPENING),
				("new_applicants", JOB_APPLICANT),
				("interviews_this_week", "Interview"),
				("offers_out", "Job Offer"),
				("overdue_tasks", "ToDo"),
			):
				if not frappe.has_permission(doctype, "read"):
					self.assertIsNone(summary[key], key)

	def test_unknown_arguments_are_refused(self):
		with self.assertRaises(frappe.ValidationError):
			jobs.get_jobs(state="pending")
		with self.assertRaises(frappe.ValidationError):
			jobs.get_jobs(sort="salary")
		with self.assertRaises(frappe.ValidationError):
			candidates.get_candidates(sort="salary")
		with self.assertRaises(frappe.ValidationError):
			home.get_interviews(when="tomorrow")

	def test_calendar_range_is_capped(self):
		start = date(2026, 10, 1)
		last = start + timedelta(days=calendar.MAX_CALENDAR_DAYS - 1)
		self.assertIn("events", calendar.get_events(str(start), str(last)))
		with self.assertRaises(frappe.ValidationError):
			calendar.get_events(str(start), str(last + timedelta(days=1)))

	def test_detail_pages_refuse_unknown_records(self):
		with self.assertRaises(frappe.DoesNotExistError):
			candidate.get_candidate("nh-no-such-applicant")
		with self.assertRaises(frappe.DoesNotExistError):
			candidate.get_activity("nh-no-such-applicant")
		with self.assertRaises((frappe.DoesNotExistError, frappe.PermissionError)):
			jobs.get_job("nh-no-such-job")

	def test_detail_pages_refuse_a_user_without_read(self):
		applicant = frappe.db.get_value(JOB_APPLICANT, {}, "name")
		job = frappe.db.get_value(JOB_OPENING, {}, "name")
		user = make_user("nh-pages-nobody@example.com", [])
		with set_user(user):
			for endpoint, doctype, name in (
				(candidate.get_candidate, JOB_APPLICANT, applicant),
				(candidate.get_interviews, JOB_APPLICANT, applicant),
				(candidate.get_documents, JOB_APPLICANT, applicant),
				(candidate.get_activity, JOB_APPLICANT, applicant),
				(jobs.get_job, JOB_OPENING, job),
			):
				# A site can give everyone read on Job Opening for a public job board.
				if not name or frappe.has_permission(doctype, "read", doc=name):
					continue
				with self.assertRaises(frappe.PermissionError, msg=endpoint.__name__):
					endpoint(name)

	def test_page_size_is_capped(self):
		self.assertLessEqual(len(jobs.get_jobs(limit=10_000)["rows"]), MAX_LIST_ROWS)
		self.assertLessEqual(len(candidates.get_candidates(limit=10_000)["rows"]), MAX_LIST_ROWS)


class TestEditJob(IntegrationTestCase):
	def setUp(self):
		self.job = make_job()

	def test_a_user_without_write_is_refused(self):
		user = make_user("nh-pages-nobody@example.com", [])
		with set_user(user):
			with self.assertRaises(frappe.PermissionError):
				jobs.get_job_form(self.job)
			with self.assertRaises(frappe.PermissionError):
				jobs.update_job(self.job, {"job_title": "Changed"})

	def test_read_only_fields_are_not_saved(self):
		# Vacancies is editable in Next Hire (job approval checks it against the plan), so it is made read-only here.
		with patch.object(frappe.get_meta(JOB_OPENING).get_field("vacancies"), "read_only", 1):
			form = jobs.get_job_form(self.job)
			self.assertTrue(form["fields"]["vacancies"]["read_only"])
			before = frappe.db.get_value(JOB_OPENING, self.job, "vacancies")
			values = {**form["values"], "vacancies": (before or 0) + 5, "custom_nh_priority": "Urgent"}
			jobs.update_job(self.job, values)
		self.assertEqual(frappe.db.get_value(JOB_OPENING, self.job, "vacancies"), before)
		self.assertEqual(frappe.db.get_value(JOB_OPENING, self.job, "custom_nh_priority"), "Urgent")

	def test_a_copy_keeps_the_stages_and_gets_its_own_title(self):
		form = jobs.get_job_form(copy_from=self.job)
		self.assertEqual(form["values"]["job_title"], "")
		name = jobs.create_job({**form["values"], "job_title": "NH Test Copy"}, copy_from=self.job)
		copy = frappe.get_doc(JOB_OPENING, name)
		source = frappe.get_doc(JOB_OPENING, self.job)
		self.assertEqual(copy.status, "Open")
		self.assertNotEqual(copy.route, source.route)
		self.assertEqual(
			[row.stage for row in copy.get("custom_nh_stages")],
			[row.stage for row in source.get("custom_nh_stages")],
		)

	def test_summary_and_application_form_are_saved(self):
		form = jobs.get_job_form(self.job)
		question = {"label": "Portfolio", "fieldtype": "URL", "required": 1, "applicant_field": "resume_link"}
		jobs.update_job(
			self.job,
			{**form["values"], "custom_nh_summary": "Short text", "custom_nh_application_form": [question]},
		)
		saved = jobs.get_job_form(self.job)["values"]
		self.assertEqual(saved["custom_nh_summary"], "Short text")
		self.assertEqual(
			[
				(row["label"], row["required"], row["applicant_field"])
				for row in saved["custom_nh_application_form"]
			],
			[("Portfolio", 1, "resume_link")],
		)

	def test_benefits_and_assignment_are_saved(self):
		form = jobs.get_job_form(self.job)
		jobs.update_job(
			self.job,
			{
				**form["values"],
				"custom_nh_benefits": "<p>Health cover</p>",
				"custom_nh_assignment_required": 1,
				"custom_nh_assignment_instructions": "<p>Build a block</p>",
				"custom_nh_assignment_link": "https://example.com/task",
				"custom_nh_assignment_days": 5,
			},
		)
		job = jobs.get_job(self.job)
		self.assertIn("Health cover", job["benefits"])
		self.assertEqual(
			(job["assignment"]["required"], job["assignment"]["link"], job["assignment"]["days"]),
			(True, "https://example.com/task", 5),
		)
		self.assertIn("Build a block", job["assignment"]["instructions"])

	def test_an_answer_must_go_to_a_real_applicant_field(self):
		form = jobs.get_job_form(self.job)
		question = {"label": "Pet", "fieldtype": "Text", "applicant_field": "nh_no_such_field"}
		with self.assertRaises(frappe.ValidationError):
			jobs.update_job(self.job, {**form["values"], "custom_nh_application_form": [question]})

	def test_select_fields_carry_their_options(self):
		fields = jobs.get_job_form(self.job)["fields"]
		if "salary_per" in fields:  # A site can hide it.
			self.assertIn("Year", fields["salary_per"]["options"])
		self.assertIsNone(fields["job_title"]["options"])


class TestPageHelpers(IntegrationTestCase):
	def test_calendar_week_runs_monday_to_sunday(self):
		week = home._calendar_week(date(2026, 10, 14))
		self.assertEqual((week.start, week.end), (date(2026, 10, 12), date(2026, 10, 18)))

	def test_interview_ends_after_its_end_time(self):
		now = datetime(2026, 10, 12, 12, 0)
		self.assertTrue(interview_ended(frappe._dict(scheduled_on=date(2026, 10, 11), to_time=None), now))
		self.assertTrue(
			interview_ended(frappe._dict(scheduled_on=date(2026, 10, 12), to_time="11:30:00"), now)
		)
		self.assertFalse(
			interview_ended(frappe._dict(scheduled_on=date(2026, 10, 12), to_time="12:30:00"), now)
		)
		self.assertFalse(interview_ended(frappe._dict(scheduled_on=date(2026, 10, 12), to_time=None), now))
		self.assertTrue(
			interview_ended(frappe._dict(scheduled_on=date(2026, 10, 12), to_time=timedelta(hours=9)), now)
		)

	def test_task_title_is_plain_text(self):
		self.assertEqual(home._task_title("<p>Call  <b>Priya</b></p>"), "Call Priya")
		self.assertTrue(home._task_title("x" * 500).endswith("…"))

	def test_first_assignee(self):
		self.assertEqual(first_assignee('["a@example.com", "b@example.com"]'), "a@example.com")
		self.assertIsNone(first_assignee(None))
		self.assertIsNone(first_assignee("not json"))

	def test_job_state_and_days_open(self):
		current = date(2026, 10, 12)
		open_job = frappe._dict(status="Open", publish=1, posted_on=datetime(2026, 10, 2), creation=None)
		closed = frappe._dict(
			status="Closed",
			publish=1,
			posted_on=None,
			creation=datetime(2026, 9, 1),
			closed_on=date(2026, 9, 11),
			custom_nh_opened_on=date(2026, 9, 1),
		)
		self.assertEqual(jobs._state(open_job), "open")
		self.assertEqual(jobs._state(frappe._dict(status="Open", publish=0)), "open")
		self.assertEqual(jobs._state(closed), "closed")
		self.assertEqual(jobs._days_open(open_job, current), 10)
		self.assertEqual(jobs._days_open(closed, current), 10)
		self.assertEqual(jobs._days_open(frappe._dict(closed, custom_nh_opened_on=None), current), 0)

	def test_filter_conditions(self):
		filters = candidates._filters(
			None,
			'[["source", "in", ["LinkedIn", "Referral"]], ["source", "is", "set"], '
			'["creation", ">", "2026-09-01"], ["source", "=", ""]]',
		)
		self.assertIn(["source", "in", ["LinkedIn", "Referral"]], filters)
		self.assertIn(["source", "is", "set"], filters)
		self.assertIn(["creation", ">", "2026-09-01 23:59:59.999999"], filters)
		# A row without a value is left out.
		self.assertFalse(any(isinstance(row, list) and row[:2] == ["source", "="] for row in filters))

	def test_unknown_filter_is_refused(self):
		for row in (["rating", ">=", "4"], ["applied_on", ">", "2026-09-01"], ["source", "between", "x"]):
			with self.assertRaises(frappe.ValidationError, msg=str(row)):
				candidates._filters(None, [row])

	def test_applied_between_covers_whole_days(self):
		filters = candidates._filters(None, [["creation", "between", "2026-09-01,2026-09-30"]])
		self.assertIn(["creation", "between", ["2026-09-01 00:00:00", "2026-09-30 23:59:59.999999"]], filters)
		for value in ("2026-09-30,2026-09-01", "2026-09-01"):
			with self.assertRaises(frappe.ValidationError, msg=value):
				candidates._filters(None, [["creation", "between", value]])

	def test_page_knows_the_next_page_without_a_count(self):
		self.assertEqual(paged([1, 2, 3], 2), {"has_more": True, "rows": [1, 2]})
		self.assertEqual(paged([1, 2], 2), {"has_more": False, "rows": [1, 2]})

	def test_list_count_stops_at_the_limit(self):
		# Role has more than a few rows on every site.
		exact = list_count("Role", [], exact=True)
		self.assertEqual(exact, {"count": frappe.db.count("Role"), "more": False})
		with patch("next_hire.utils.COUNT_LIMIT", 2):
			self.assertEqual(list_count("Role", []), {"count": 2, "more": True})
			self.assertEqual(
				list_count("Role", [["name", "=", "System Manager"]]), {"count": 1, "more": False}
			)

	def test_job_options_are_bounded(self):
		self.assertLessEqual(
			len(candidates.get_job_options(limit=10_000)["jobs"]), candidates.MAX_JOB_OPTIONS
		)

	def test_job_options_list_closed_jobs_after_open_ones(self):
		# Rows only, without the Job Opening hooks: the menu reads name, title and status.
		for name, status in (("nh-options-closed", "Closed"), ("nh-options-open", "Open")):
			job = frappe.new_doc(JOB_OPENING, name=name, job_title=f"NH Options {status}", status=status)
			job.posted_on = datetime(2026, 1, 2 if status == "Closed" else 1)
			job.db_insert()
		names = [row["name"] for row in candidates.get_job_options(search="NH Options")["jobs"]]
		# The closed job was posted later, yet comes after the open one.
		self.assertEqual(names, ["nh-options-open", "nh-options-closed"])


class TestSettingsHelpers(IntegrationTestCase):
	def test_new_window_skips_the_weekend(self):
		with patch("next_hire.utils.settings.get_settings", return_value=frappe._dict(fresh_days=1)):
			# Monday 10:00 looks back to Friday 10:00.
			self.assertEqual(fresh_since(datetime(2026, 10, 12, 10)), datetime(2026, 10, 9, 10))
			self.assertEqual(fresh_since(datetime(2026, 10, 14, 10)), datetime(2026, 10, 13, 10))
		with patch("next_hire.utils.settings.get_settings", return_value=frappe._dict(fresh_days=0)):
			self.assertIsNone(fresh_since(datetime(2026, 10, 14, 10)))


class TestMatching(IntegrationTestCase):
	def test_skills_are_whole_words(self):
		with patch("next_hire.utils.resume.all_skills", return_value=["Python", "Go", "C++", "React"]):
			self.assertEqual(
				find_skills("Wrote Python and C++; good with react."), ["Python", "C++", "React"]
			)
			self.assertEqual(find_skills("Google Golang"), [])

	def test_match_is_the_weighted_mean(self):
		providers = {
			"a": lambda doc: {"score": 100, "weight": 3},
			"b": lambda doc: {"score": 0},
			"c": lambda doc: None,
		}
		with (
			patch("next_hire.utils.matching.frappe.get_hooks", return_value=list(providers)),
			patch("next_hire.utils.matching.frappe.get_attr", side_effect=providers.get),
		):
			match = calculate_match(frappe._dict(name="x"))
		self.assertEqual(match["score"], 75.0)
		self.assertEqual(len(match["providers"]), 2)


class TestCandidateHelpers(IntegrationTestCase):
	def test_editable_fields_follow_write_and_contact_access(self):
		name = make_applicant().name
		editable = candidate._editable_fields(name, can_email=True)
		self.assertIn("country", editable)
		self.assertNotIn("email_id", candidate._editable_fields(name, can_email=False))
		with set_user(make_user("nh-no-hiring-role@example.com", [])):
			self.assertEqual(candidate._editable_fields(name, can_email=True), [])

	def test_the_list_shows_every_status_by_default(self):
		filters = candidates._list_filters("nh-any-job", None, None)
		self.assertFalse([row for row in filters if row[0] == "status"])
		filters = candidates._list_filters("nh-any-job", "Rejected", None)
		self.assertIn(["status", "=", "Rejected"], filters)

	def test_all_jobs_takes_in_the_candidates_of_closed_jobs(self):
		# Without a job: one filter, open jobs only. All jobs (or a search) drops it.
		self.assertEqual(len(candidates._list_filters(None, None, None)), 1)
		self.assertEqual(candidates._list_filters(None, None, None, all_jobs="1"), [])
		self.assertEqual(candidates._list_filters(None, None, None, search="asha"), [])
		# A picked job wins over All jobs.
		self.assertEqual(
			candidates._list_filters("nh-any-job", None, None, all_jobs=1), [["job_title", "=", "nh-any-job"]]
		)
		count = candidates.get_candidates_count(all_jobs=1)
		self.assertGreaterEqual(count["count"] or 0, candidates.get_candidates_count()["count"] or 0)

	def test_overdue_days_past_the_stage_limit(self):
		now = datetime(2026, 10, 23, 12, 0)
		limits = {("JOB", "Screening"): 3}
		row = frappe._dict(job_title="JOB", custom_nh_stage="Screening")
		row.custom_nh_stage_since = now - timedelta(days=5)
		self.assertEqual(candidates._overdue_days(row, limits, now), 2)
		row.custom_nh_stage_since = now - timedelta(days=2)
		self.assertIsNone(candidates._overdue_days(row, limits, now))
		row.custom_nh_stage = "Offer"
		self.assertIsNone(candidates._overdue_days(row, limits, now))

	def test_referrer_does_not_hide_the_candidate(self):
		# An Employee User Permission must not hide candidates referred by another employee.
		field = frappe.get_meta(JOB_APPLICANT).get_field("source_name")
		self.assertTrue(field.ignore_user_permissions)

	def test_version_status_changes_are_parsed(self):
		# The Status Log backfill reads only real status changes from a Version row.
		data = '{"changed": [["status", "Open", "Hold"], ["notes", "", "x"], ["status", "Hold", "Hold"], ["bad"]]}'
		self.assertEqual(fill_status_log._status_changes(data), [("Open", "Hold")])
		self.assertEqual(fill_status_log._status_changes("not json"), [])
		self.assertEqual(fill_status_log._status_changes(None), [])

	def test_ratings_are_stars_out_of_five(self):
		self.assertEqual(candidate._stars(0.8), 4.0)
		self.assertEqual(candidate._stars(0.66), 3.3)
		self.assertIsNone(candidate._stars(0))
		self.assertIsNone(candidate._stars(None))

	def test_feedback_scores_follow_the_evaluate_modal_rule(self):
		# The form's answers and the recommendation, averaged: Strong no 1, No 2, Yes 4, Strong yes 5.
		answers = [{"verdict": "Strong yes"}, {"verdict": "No"}, {"verdict": "Yes"}]
		row = frappe._dict(custom_nh_recommendation="Yes", average_rating=0.8)
		self.assertEqual(candidate._feedback_rating(row, answers), 3.8)
		# Feedback given in Desk has no answers: its stock average rating, as stars.
		self.assertEqual(candidate._feedback_rating(frappe._dict(average_rating=0.8), []), 4.0)
		self.assertIsNone(candidate._feedback_rating(frappe._dict(average_rating=0), []))
		# An interview's score is the average of the feedback shown.
		self.assertEqual(candidate._average_rating([{"rating": 3.8}, {"rating": None}, {"rating": 4.0}]), 3.9)
		self.assertIsNone(candidate._average_rating([{"rating": None}]))

	def test_salary_maximum_is_at_least_the_minimum(self):
		doc = frappe.new_doc(JOB_APPLICANT)
		doc.update({"lower_range": 200000, "upper_range": 100000})
		with self.assertRaises(frappe.ValidationError):
			pipeline.validate_salary_range(doc)
		doc.upper_range = 200000
		pipeline.validate_salary_range(doc)
		doc.upper_range = 0
		pipeline.validate_salary_range(doc)
		# More than the column holds is refused with a message, not a database error.
		doc.upper_range = pipeline.MAX_AMOUNT + 1
		with self.assertRaises(frappe.ValidationError):
			pipeline.validate_salary_range(doc)

	def test_times_are_hours_and_minutes(self):
		self.assertEqual(clock_time(timedelta(hours=9, minutes=5)), "09:05")
		self.assertEqual(clock_time("14:30:00"), "14:30")
		self.assertIsNone(clock_time(None))

	def test_text_is_plain_and_short(self):
		self.assertEqual(preview_text("<p>Fish &amp; chips</p>"), "Fish & chips")
		self.assertTrue(preview_text("x" * 1000).endswith("…"))
		self.assertIsNone(preview_text("<p> </p>"))
