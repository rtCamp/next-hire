from datetime import date, datetime
from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase
from frappe.utils import add_days, today

from next_hire.api import analytics, home, notifications
from next_hire.tests import utils as test_utils
from next_hire.tests.utils import unique
from next_hire.utils import Period
from next_hire.utils.constants import DEPARTMENT, EMPLOYEE, INTERVIEW_STAGE, JOB_APPLICANT, TODO


def row(source=None, utm=None):
	return frappe._dict(source=source, custom_nh_utm_source=utm)


class TestSourceGroups(IntegrationTestCase):
	def test_a_source_named_other_joins_the_rest(self):
		self.assertEqual(analytics._source_label(row("Other")), analytics.OTHER_SOURCE)
		self.assertEqual(analytics._source_label(row(utm="other")), analytics.OTHER_SOURCE)
		self.assertEqual(analytics._source_label(row()), analytics.NOT_SET_SOURCE)
		self.assertEqual(analytics._source_label(row(utm="google")), "Google")

	def test_other_is_one_row_however_it_comes(self):
		label = {"real-other": analytics.OTHER_SOURCE}
		label |= {f"{source}-{n}": source for source in "ABCDEF" for n in range(2)}
		top, group, sources = analytics._group_sources(label)
		self.assertEqual(len(top), analytics.TOP_SOURCES)
		self.assertNotIn(analytics.OTHER_SOURCE, top)
		self.assertEqual(sources.count(analytics.OTHER_SOURCE), 1)
		self.assertEqual(group["real-other"], analytics.OTHER_SOURCE)
		# Only real sources: no Other row.
		self.assertEqual(analytics._group_sources({"a": "A"})[2], ["A"])

	def test_labels_are_translated_and_keyed(self):
		self.assertEqual(analytics._source_name(analytics.OTHER_SOURCE), frappe._("Other"))
		self.assertEqual(analytics._source_name("Walk In"), "Walk In")


class TestTimeToFill(IntegrationTestCase):
	def hires(self, opened_on, posted_on, joined, applied=None):
		job = frappe._dict(
			name="job-1", posted_on=posted_on, creation=posted_on, custom_nh_opened_on=opened_on
		)

		def get_list(doctype, **kwargs):
			if doctype == EMPLOYEE:
				return [frappe._dict(job_applicant="app-1", date_of_joining=joined)]
			if doctype == JOB_APPLICANT:
				return [frappe._dict(name="app-1", job_title="job-1", creation=applied or posted_on)]
			return []

		with (
			patch.object(analytics.frappe, "get_list", side_effect=get_list),
			patch.object(analytics.frappe, "has_permission", return_value=True),
		):
			return analytics._hires({"job-1": job}, Period(date(2026, 1, 1), date(2026, 12, 31)))

	def test_days_to_fill_count_from_the_last_opening(self):
		hire = self.hires(date(2026, 2, 1), datetime(2026, 1, 1), date(2026, 3, 3), datetime(2026, 2, 10))[0]
		self.assertEqual(hire.fill_days, 30)

	def test_a_reopened_job_keeps_the_fill_days_of_earlier_hires(self):
		hire = self.hires(date(2026, 6, 1), datetime(2026, 1, 1), date(2026, 3, 2))[0]
		self.assertEqual(hire.fill_days, 60)

	def test_applied_before_reopen_joined_after_counts_from_the_posted_date(self):
		hire = self.hires(date(2026, 3, 1), datetime(2026, 1, 1), date(2026, 4, 1), datetime(2026, 2, 1))[0]
		self.assertEqual(hire.fill_days, 90)


class TestTimeByStep(IntegrationTestCase):
	def test_hires_without_stage_moves_do_not_lower_the_average(self):
		steps = [{"step_name": "Interview", "stages": ["Interview"]}]
		start = datetime(2026, 3, 1)
		logs = {
			"with-moves": [
				frappe._dict(to_stage="Interview", changed_on=start),
				frappe._dict(to_stage="Offer", changed_on=datetime(2026, 3, 11)),
			]
		}
		hires = [
			frappe._dict(applicant="with-moves", job="job-1", joined_on=date(2026, 3, 11)),
			frappe._dict(applicant="no-moves", job="job-1", joined_on=date(2026, 3, 11)),
		]
		with (
			patch.object(analytics, "funnel_steps", return_value=steps),
			patch.object(analytics, "_stage_logs", return_value=logs),
			patch.object(analytics, "_job_stages", return_value=({}, {})),
		):
			rows = analytics._time_by_step(hires)
		self.assertEqual(rows[0], {"step": "Interview", "avg_days": 10.0, "target_days": None})

	def test_no_funnel_steps_still_counts_offer_and_joining(self):
		logs = {"a": [frappe._dict(to_stage="Interview", changed_on=datetime(2026, 3, 1))]}
		hires = [frappe._dict(applicant="a", job="job-1", joined_on=date(2026, 3, 5))]
		with (
			patch.object(analytics, "funnel_steps", return_value=[]),
			patch.object(analytics, "_stage_logs", return_value=logs),
			patch.object(analytics, "_job_stages", return_value=({}, {})),
		):
			rows = analytics._time_by_step(hires)
		self.assertEqual([(r["step"], r["avg_days"]) for r in rows], [(frappe._("Offer and joining"), 4.0)])


class TestOverdueToDos(IntegrationTestCase):
	def test_a_todo_without_a_due_date_is_not_overdue(self):
		before = home._count_overdue_tasks()
		todo = frappe.get_doc(
			{"doctype": TODO, "description": "NH undated", "allocated_to": frappe.session.user}
		).insert(ignore_permissions=True)
		frappe.db.set_value(TODO, todo.name, "date", None)
		self.assertEqual(home._count_overdue_tasks(), before)
		frappe.db.set_value(TODO, todo.name, "date", add_days(today(), -1))
		self.assertEqual(home._count_overdue_tasks(), before + 1)
		self.assertEqual(home.get_tasks()["overdue"], before + 1)


class TestStageNames(IntegrationTestCase):
	def test_a_stage_name_cannot_hold_a_list_separator(self):
		for name in ("Offer, negotiation", "Offer; negotiation", "Offer\nnegotiation"):
			with self.assertRaises(frappe.ValidationError):
				frappe.get_doc({"doctype": INTERVIEW_STAGE, "stage_name": name}).insert(
					ignore_permissions=True
				)


class TestMarkRead(IntegrationTestCase):
	def test_an_empty_list_marks_nothing(self):
		with patch.object(notifications.frappe.db, "set_value") as set_value:
			notifications.mark_read([])
		set_value.assert_not_called()


class TestHealthScope(IntegrationTestCase):
	def test_last_moves_read_only_the_candidates_the_user_may_read(self):
		with patch.object(analytics, "_readable_applicants", wraps=analytics._readable_applicants) as scope:
			analytics._last_moves(["nh-no-such-job"])
		scope.assert_called_once_with(["nh-no-such-job"])


class TestAnalyticsPages(IntegrationTestCase):
	"""The jobs of a new department only, so the site's jobs stay out. A new department also keeps
	the per-user cache of these endpoints from answering."""

	def setUp(self):
		department = frappe.get_doc(
			{
				"doctype": DEPARTMENT,
				"department_name": unique("nh-analytics"),
				"company": test_utils.company(),
			}
		).insert(ignore_permissions=True)
		self.department = department.name
		self.job = test_utils.make_job(department=self.department)
		test_utils.make_applicant(self.job, source="Walk In")
		frappe.set_user(test_utils.make_user("nh-analytics-manager@example.com", ["HR Manager"]))
		self.period = {"from_date": add_days(today(), -30), "to_date": today(), "department": self.department}

	def tearDown(self):
		frappe.set_user("Administrator")
		super().tearDown()

	def test_job_pipeline_counts_the_job_s_applicants(self):
		result = analytics.get_job_pipeline(**self.period)
		self.assertEqual([(row["name"], row["applied"]) for row in result["rows"]], [(self.job, 1)])
		self.assertEqual(result["summary"]["open_jobs"], 1)

	def test_candidate_sources_count_by_source(self):
		result = analytics.get_candidate_sources(**self.period)
		self.assertEqual([(row["source"], row["applied"]) for row in result["rows"]], [("Walk In", 1)])
		self.assertEqual(result["totals"]["hired"], 0)

	def test_time_to_hire_without_hires(self):
		summary = analytics.get_time_to_hire(**self.period)["summary"]
		self.assertEqual((summary["hires"], summary["avg_days"]), (0, None))

	def test_a_panel_member_cannot_open_analytics(self):
		frappe.set_user(test_utils.make_user("nh-analytics-panel@example.com", ["Interviewer"]))
		for endpoint in (
			analytics.get_job_pipeline,
			analytics.get_candidate_sources,
			analytics.get_time_to_hire,
		):
			with self.subTest(endpoint=endpoint.__name__), self.assertRaises(frappe.PermissionError):
				endpoint(**self.period)
