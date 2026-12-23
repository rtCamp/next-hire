# Run on a test site (nothing is saved: the jobs are built in memory):
#   bench --site <test-site> run-tests --module next_hire.tests.test_job_approval

from contextlib import contextmanager
from datetime import date, datetime
from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase

from next_hire.api import jobs
from next_hire.tests.utils import make_job
from next_hire.utils import job_approval, pipeline
from next_hire.utils.constants import (
	JOB_APPROVAL_LOG,
	JOB_OPENING,
	JOB_OPENING_APPROVED,
	JOB_OPENING_CLOSED,
	JOB_OPENING_DRAFT,
	JOB_OPENING_OPEN,
)

CREATOR = "creator@example.com"
APPROVER = "approver@example.com"


def _row(event: str, by: str, at: datetime | None = None, note: str | None = None) -> dict:
	"""One approval event of a job's audit trail."""
	return {"event": event, "changed_by": by, "changed_on": at or datetime(2026, 12, 7, 10, 0), "note": note}


def _events(job) -> list[tuple[str, str]]:
	"""The approval events this save will write (`save_log`), as (event, who)."""
	return [(row["event"], row["changed_by"]) for row in job.flags.approval_rows or []]


def _job(old: str, /, rows: list[dict] = (), **values):
	"""A job as a save would see it: status `old` before the save, with the audit trail `rows`,
	and `values` changed after."""
	job = frappe.new_doc(JOB_OPENING)
	job.update({"name": "job-approval-test", "job_title": "Approval Test", "owner": CREATOR, "status": old})
	job.test_rows = [frappe._dict(row) for row in rows]
	job._doc_before_save = frappe.copy_doc(job)
	job._doc_before_save.name = job.name
	job.update(values)
	job.flags.ignore_permissions = True
	job.is_new = lambda: False
	return job


def _trail():
	"""Read a test job's audit trail from `_job`'s rows, not the database."""
	return patch.object(job_approval, "log_rows", side_effect=lambda job: getattr(job, "test_rows", []))


@contextmanager
def _as(user: str, approver: bool, blockers: list[str] | None = None):
	"""Act as `user`, with job approval on. The staffing plan check finds `blockers`."""
	before = frappe.session.user
	frappe.set_user(user)
	try:
		with (
			patch.object(job_approval, "enabled", return_value=True),
			patch.object(job_approval, "is_approver", return_value=approver),
			patch.object(job_approval, "blockers", return_value=blockers or []),
			_trail(),
		):
			yield
	finally:
		frappe.set_user(before)


class TestMoves(IntegrationTestCase):
	def test_a_draft_cannot_open_before_approval(self):
		with _as(APPROVER, True), self.assertRaises(frappe.ValidationError):
			job_approval.validate_job(_job(JOB_OPENING_DRAFT, status=JOB_OPENING_OPEN))

	def test_a_closed_job_reopens_as_draft_only(self):
		with _as(APPROVER, True), self.assertRaises(frappe.ValidationError):
			job_approval.validate_job(_job(JOB_OPENING_CLOSED, status=JOB_OPENING_OPEN))
		job = _job(JOB_OPENING_CLOSED, rows=[_row("Rejected", APPROVER)], status=JOB_OPENING_DRAFT)
		with _as(CREATOR, False):
			job_approval.validate_job(job)
		self.assertEqual(_events(job), [(job_approval.EVENT_REOPENED, CREATOR)])
		self.assertIsNone(job.custom_nh_opened_on)

	def test_only_an_approver_who_did_not_create_the_job_approves_it(self):
		with _as(CREATOR, False), self.assertRaises(frappe.PermissionError):
			job_approval.validate_job(_job(JOB_OPENING_DRAFT, status=JOB_OPENING_APPROVED))
		with _as(CREATOR, True), self.assertRaises(frappe.PermissionError):
			job_approval.validate_job(_job(JOB_OPENING_DRAFT, status=JOB_OPENING_APPROVED))
		job = _job(JOB_OPENING_DRAFT, status=JOB_OPENING_APPROVED)
		with _as(APPROVER, True):
			job_approval.validate_job(job)
		self.assertEqual(_events(job)[-1], (job_approval.EVENT_APPROVED, APPROVER))

	def test_who_asked_for_the_approval_cannot_give_it(self):
		job = _job(JOB_OPENING_DRAFT, rows=[_row("Requested", APPROVER)], status=JOB_OPENING_APPROVED)
		with _as(APPROVER, True), self.assertRaises(frappe.PermissionError):
			job_approval.validate_job(job)
		with _as(CREATOR, True):
			job_approval.validate_job(
				_job(JOB_OPENING_DRAFT, rows=[_row("Requested", APPROVER)], status=JOB_OPENING_APPROVED)
			)

	def test_a_job_outside_its_staffing_plan_is_not_approved_or_opened(self):
		for old, new in ((JOB_OPENING_DRAFT, JOB_OPENING_APPROVED), (JOB_OPENING_APPROVED, JOB_OPENING_OPEN)):
			with _as(APPROVER, True, ["Over the plan"]), self.assertRaises(frappe.ValidationError):
				job_approval.validate_job(_job(old, status=new))

	def test_only_an_approver_opens_an_approved_job(self):
		with _as(CREATOR, False), self.assertRaises(frappe.PermissionError):
			job_approval.validate_job(_job(JOB_OPENING_APPROVED, status=JOB_OPENING_OPEN))
		with _as(APPROVER, True):
			job_approval.validate_job(_job(JOB_OPENING_APPROVED, status=JOB_OPENING_OPEN))

	def test_anyone_with_write_closes_a_job(self):
		job = _job(JOB_OPENING_DRAFT, status=JOB_OPENING_CLOSED)
		with _as(CREATOR, False):
			job_approval.validate_job(job)
		self.assertTrue(job.closed_on)

	def test_off_changes_nothing(self):
		with patch.object(job_approval, "enabled", return_value=False):
			job_approval.validate_job(_job(JOB_OPENING_CLOSED, status=JOB_OPENING_OPEN))


class TestGuardedFields(IntegrationTestCase):
	def test_only_an_approver_changes_the_seats_or_pay_of_a_live_job(self):
		with _as(CREATOR, False), self.assertRaises(frappe.PermissionError):
			job_approval.validate_job(_job(JOB_OPENING_OPEN, vacancies=3))

	def test_a_seat_or_pay_change_needs_approval_again(self):
		job = _job(
			JOB_OPENING_OPEN, rows=[_row("Requested", CREATOR), _row("Approved", APPROVER)], vacancies=3
		)
		with _as(APPROVER, True):
			job_approval.validate_job(job)
		self.assertEqual(job.status, JOB_OPENING_DRAFT)
		self.assertEqual(_events(job), [(job_approval.EVENT_REQUESTED, APPROVER)])
		self.assertTrue(job.flags.job_reapproval)

	def test_other_fields_stay_free(self):
		with _as(CREATOR, False):
			job_approval.validate_job(_job(JOB_OPENING_OPEN, description="<p>New text</p>"))

	def test_hrms_filling_an_empty_plan_is_not_a_change(self):
		self.assertFalse(job_approval._changed("staffing_plan", None, "Plan 2027"))
		self.assertTrue(job_approval._changed("staffing_plan", "Plan 2026", "Plan 2027"))


class TestDecide(IntegrationTestCase):
	def test_send_back_and_reject_need_a_note(self):
		with _as(APPROVER, True):
			for decision in ("send_back", "reject"):
				with self.assertRaises(frappe.ValidationError):
					job_approval.decide(_job(JOB_OPENING_DRAFT), decision, "  ")

	def test_only_a_draft_is_approved(self):
		with _as(APPROVER, True), self.assertRaises(frappe.ValidationError):
			job_approval.decide(_job(JOB_OPENING_OPEN), "approve")


class TestPlanCheck(IntegrationTestCase):
	def row(self, **values):
		return frappe._dict(
			{
				"vacancies": 3,
				"custom_nh_currency": "INR",
				"custom_nh_lower_range": 1_200_000,
				"custom_nh_upper_range": 2_000_000,
				**values,
			}
		)

	def test_a_monthly_band_is_compared_per_year(self):
		job = frappe._dict(currency="INR", lower_range=100_000, upper_range=166_000, salary_per="Month")
		pay = job_approval._pay(job, self.row())
		self.assertEqual(pay["job_upper"], 1_992_000)
		self.assertEqual(pay["over_by"], 0)

	def test_a_band_above_the_plan_shows_by_how_much(self):
		job = frappe._dict(currency="INR", lower_range=1_500_000, upper_range=2_500_000, salary_per="Year")
		self.assertEqual(job_approval._pay(job, self.row())["over_by"], 500_000)

	def test_other_currencies_are_not_compared(self):
		job = frappe._dict(currency="USD", lower_range=50_000, upper_range=90_000, salary_per="Year")
		pay = job_approval._pay(job, self.row())
		self.assertFalse(pay["comparable"])
		self.assertIsNone(pay["over_by"])

	def test_no_band_on_either_side_means_no_pay_check(self):
		job = frappe._dict(currency="INR", lower_range=0, upper_range=0, salary_per="Year")
		self.assertIsNone(job_approval._pay(job, self.row()))
		job.upper_range = 2_000_000
		self.assertIsNone(job_approval._pay(job, self.row(custom_nh_upper_range=0)))


class TestPlanBlockers(IntegrationTestCase):
	def blockers(self, state):
		with patch.object(job_approval, "_plan_state", return_value=state):
			return job_approval.blockers(frappe._dict(designation="Engineer"))

	def test_a_plan_is_required(self):
		self.assertEqual(len(self.blockers({"plan": None})), 1)

	def test_the_plan_must_be_submitted(self):
		self.assertEqual(len(self.blockers({"plan": "Plan", "submitted": False})), 1)

	def test_seats_or_pay_over_the_plan_block(self):
		seats = {"planned": 3, "taken": 2, "needed": 2, "over": 1}
		pay = {"comparable": True, "over_by": 100}
		self.assertEqual(
			len(self.blockers({"plan": "Plan", "submitted": True, "seats": seats, "pay": pay})), 2
		)

	def test_inside_the_plan_or_another_currency_passes(self):
		seats = {"planned": 3, "taken": 0, "needed": 2, "over": 0}
		for pay in (None, {"comparable": False, "over_by": None}, {"comparable": True, "over_by": 0}):
			self.assertEqual(
				self.blockers({"plan": "Plan", "submitted": True, "seats": seats, "pay": pay}), []
			)


class TestSelfApproval(IntegrationTestCase):
	def test_the_requester_approves_their_own_job_when_allowed(self):
		job = _job(JOB_OPENING_DRAFT, rows=[_row("Requested", APPROVER)], status=JOB_OPENING_APPROVED)
		with _as(APPROVER, True), patch.object(job_approval, "self_approval", return_value=True):
			job_approval.validate_job(job)
		self.assertEqual(_events(job), [(job_approval.EVENT_APPROVED, APPROVER)])

	def test_a_user_without_the_role_still_cannot_approve(self):
		job = _job(JOB_OPENING_DRAFT, status=JOB_OPENING_APPROVED)
		with (
			_as(CREATOR, False),
			patch.object(job_approval, "self_approval", return_value=True),
			self.assertRaises(frappe.PermissionError),
		):
			job_approval.validate_job(job)

	def test_a_self_approval_is_recorded_as_such(self):
		self.assertEqual(job_approval._comment("approve", "", self_approved=True), "Self-approved")
		self.assertEqual(job_approval._comment("approve", "Fine"), "Approved: Fine")

	def test_the_plan_row_needs_a_pay_band(self):
		seats = {"planned": 3, "taken": 0, "needed": 1, "over": 0}
		state = {"plan": "Plan", "submitted": True, "seats": seats, "pay": None, "band": False}
		job = frappe._dict(designation="Engineer")
		with patch.object(job_approval, "_plan_state", return_value=state):
			with patch.object(job_approval, "self_approval", return_value=True):
				self.assertEqual(len(job_approval.blockers(job)), 1)
			with patch.object(job_approval, "self_approval", return_value=False):
				self.assertEqual(job_approval.blockers(job), [])


class TestAuditTrail(IntegrationTestCase):
	def test_each_move_is_logged(self):
		cases = (
			(JOB_OPENING_APPROVED, JOB_OPENING_OPEN, job_approval.EVENT_OPENED),
			(JOB_OPENING_OPEN, JOB_OPENING_CLOSED, job_approval.EVENT_CLOSED),
			(JOB_OPENING_CLOSED, JOB_OPENING_DRAFT, job_approval.EVENT_REOPENED),
			(JOB_OPENING_DRAFT, JOB_OPENING_APPROVED, job_approval.EVENT_APPROVED),
		)
		for old, new, event in cases:
			job = _job(old, rows=[_row("Requested", CREATOR)], status=new)
			with _as(APPROVER, True):
				job_approval.validate_job(job)
			self.assertEqual(_events(job), [(event, APPROVER)], f"{old} to {new}")

	def test_a_decision_is_logged_once(self):
		job = _job(JOB_OPENING_DRAFT, status=JOB_OPENING_CLOSED)
		job.flags.job_decision = "reject"
		with _as(APPROVER, True):
			job_approval.validate_job(job)
		self.assertEqual(_events(job), [])

	def test_a_seat_change_is_logged_from_what_to_what(self):
		job = _job(JOB_OPENING_OPEN, vacancies=3)
		job._doc_before_save.vacancies = 4
		with _as(APPROVER, True):
			job_approval.validate_job(job)
		[row] = job.flags.approval_rows
		self.assertEqual(row["event"], job_approval.EVENT_REQUESTED)
		self.assertIn("4 → 3", row["changes"])

	def test_the_state_comes_from_the_rows(self):
		rows = [
			_row("Requested", CREATOR, datetime(2026, 12, 7, 10)),
			_row("Sent back", APPROVER, datetime(2026, 12, 7, 11), "Lower the pay"),
			_row("Requested", CREATOR, datetime(2026, 12, 7, 12)),
		]
		with _trail():
			state = job_approval._state(_job(JOB_OPENING_DRAFT, rows=rows))
			rejected = job_approval._state(_job(JOB_OPENING_CLOSED, rows=[*rows, _row("Rejected", APPROVER)]))
		self.assertEqual((state.asked_by, state.decision), (CREATOR, None))
		self.assertEqual(state.previous_send_back.note, "Lower the pay")
		self.assertTrue(rejected.rejected)
		self.assertIsNone(rejected.previous_send_back)

	def test_the_history_is_newest_first_and_names_a_self_approval(self):
		rows = [_row("Requested", APPROVER), _row("Approved", APPROVER), _row("Opened", APPROVER)]
		with _trail():
			history = job_approval.history(_job(JOB_OPENING_OPEN, rows=rows))
		self.assertEqual([entry["title"] for entry in history], ["Opened", "Self-approved", "Requested"])

	def test_a_row_is_added_to_the_jobs_trail(self):
		job = frappe.db.get_value(JOB_OPENING, {}, ["name", "owner"], as_dict=True)
		if not job:
			self.skipTest("No Job Opening on this site")
		job_approval._add_row(job.name, job_approval.EVENT_REMINDED)
		job_approval._add_row(job.name, job_approval.EVENT_STILL_NEEDED)
		state = job_approval._state(job)
		self.assertTrue(state.reminded_on and state.confirmed_on)
		self.assertEqual(job_approval.history(job)[0]["event"], job_approval.EVENT_STILL_NEEDED)


class TestSaveLog(IntegrationTestCase):
	def test_the_events_of_a_save_are_written_after_it(self):
		job = frappe.db.get_value(JOB_OPENING, {}, ["name", "owner"], as_dict=True)
		if not job:
			self.skipTest("No Job Opening on this site")
		doc = frappe.get_doc(JOB_OPENING, job.name)
		job_approval._log(doc, job_approval.EVENT_CLOSED, "Filled")
		job_approval.save_log(doc)
		self.assertEqual(job_approval.history(job)[0]["note"], "Filled")
		self.assertEqual(doc.flags.approval_rows, [])

	def test_a_job_is_deleted_with_its_trail(self):
		job = frappe.db.get_value(JOB_OPENING, {}, "name")
		if not job:
			self.skipTest("No Job Opening on this site")
		job_approval._add_row(job, job_approval.EVENT_STILL_NEEDED)
		job_approval.delete_log(frappe._dict(name=job))
		self.assertFalse(frappe.db.exists(JOB_APPROVAL_LOG, {"job": job}))


class TestActivity(IntegrationTestCase):
	def test_the_activity_lists_approval_events_edits_and_the_creation(self):
		from next_hire.api.jobs import get_job_activity

		job = frappe.db.get_value(JOB_OPENING, {}, "name")
		if not job:
			self.skipTest("No Job Opening on this site")
		job_approval._add_row(job, job_approval.EVENT_STILL_NEEDED)
		kinds = {item["kind"] for item in get_job_activity(job)["items"]}
		self.assertTrue({"approval", "created"} <= kinds)
		approvals = get_job_activity(job, kind="approval")["items"]
		self.assertTrue(approvals and all(item["kind"] == "approval" for item in approvals))
		with self.assertRaises(frappe.ValidationError):
			get_job_activity(job, kind="anything")

	def test_without_track_changes_only_approval_events_and_the_creation_show(self):
		from next_hire.api.jobs import get_job_activity

		job = frappe.db.get_value(JOB_OPENING, {}, "name")
		if not job:
			self.skipTest("No Job Opening on this site")
		with patch.object(frappe.get_meta(JOB_OPENING), "track_changes", 0):
			activity = get_job_activity(job)
		self.assertFalse(activity["tracks_changes"])
		self.assertNotIn("change", {item["kind"] for item in activity["items"]})


class TestReopen(IntegrationTestCase):
	def test_a_reapproved_job_keeps_its_opening(self):
		job = _job(JOB_OPENING_APPROVED, status=JOB_OPENING_OPEN, custom_nh_opened_on=date(2026, 12, 1))
		pipeline.set_opened_on(job)
		self.assertEqual(job.custom_nh_opened_on, date(2026, 12, 1))

	def test_undo_of_a_close_reopens_on_the_old_date(self):
		job = _job(JOB_OPENING_CLOSED, status=JOB_OPENING_OPEN)
		job.flags.opened_on = "2026-12-01"
		pipeline.set_opened_on(job)
		self.assertEqual(job.custom_nh_opened_on, "2026-12-01")

	def test_a_bulk_reopen_with_approval_goes_to_draft(self):
		job = make_job()
		closed = jobs.set_state([job], "closed")
		with (
			patch.object(job_approval, "enabled", return_value=True),
			patch.object(job_approval, "is_approver", return_value=True),
		):
			reopened = jobs.set_state([job], "open", restore=closed["dates"])
		self.assertEqual(reopened["changed"], [job])
		doc = frappe.get_doc(JOB_OPENING, job)
		self.assertEqual(doc.status, JOB_OPENING_DRAFT)
		self.assertIsNone(doc.custom_nh_opened_on)


class TestReminders(IntegrationTestCase):
	def test_working_days_skip_weekends_and_holidays(self):
		friday, tuesday = date(2026, 12, 4), date(2026, 12, 8)
		self.assertEqual(job_approval._working_days(friday, tuesday, set()), 2)
		self.assertEqual(job_approval._working_days(friday, tuesday, {date(2026, 12, 7)}), 1)

	def test_a_review_is_due_until_someone_confirms_it(self):
		with patch.object(job_approval, "get_settings", return_value=frappe._dict(job_review_reminder=1)):
			asked = frappe._dict(reminded_on=datetime(2026, 12, 1), confirmed_on=None)
			self.assertTrue(job_approval.review_due(JOB_OPENING_OPEN, asked))
			confirmed = frappe._dict(reminded_on=datetime(2026, 12, 1), confirmed_on=datetime(2026, 12, 2))
			self.assertFalse(job_approval.review_due(JOB_OPENING_OPEN, confirmed))
			self.assertFalse(job_approval.review_due(JOB_OPENING_CLOSED, asked))


class TestTimeline(IntegrationTestCase):
	asked = datetime(2026, 12, 7, 10, 0)
	decided = datetime(2026, 12, 7, 11, 0)

	def steps(self, status, *rows):
		doc = frappe._dict(
			name="job-approval-test", owner=CREATOR, creation=datetime(2026, 12, 7, 9, 0), status=status
		)
		trail = [
			frappe._dict(_row("Requested", CREATOR, self.asked, "Created the job")),
			*map(frappe._dict, rows),
		]
		with patch.object(job_approval, "log_rows", return_value=trail):
			result = job_approval.timeline(doc)
		return [(step["key"], step["state"]) for step in result["steps"]], result["next"]

	def test_a_waiting_draft_waits_on_an_approver(self):
		steps, next_step = self.steps(JOB_OPENING_DRAFT)
		self.assertEqual(steps, [("asked", "done"), ("decision", "current"), ("live", "upcoming")])
		self.assertIn("approves", next_step)

	def test_a_sent_back_job_waits_on_who_asked(self):
		steps, _ = self.steps(JOB_OPENING_DRAFT, _row("Sent back", APPROVER, self.decided, "Lower the pay"))
		self.assertEqual(
			steps,
			[("asked", "done"), ("decision", "sent_back"), ("changes", "current"), ("live", "upcoming")],
		)

	def test_a_live_job_shows_approved_and_opened(self):
		steps, _ = self.steps(
			JOB_OPENING_OPEN,
			_row("Approved", APPROVER, self.decided),
			_row("Opened", APPROVER, datetime(2026, 12, 7, 12, 0)),
		)
		self.assertEqual(steps, [("asked", "done"), ("decision", "done"), ("live", "done")])

	def test_a_job_closed_before_it_opened_was_rejected(self):
		steps, _ = self.steps(JOB_OPENING_CLOSED, _row("Rejected", APPROVER, self.decided, "Not now"))
		self.assertEqual(steps, [("asked", "done"), ("decision", "rejected")])


class TestSeats(IntegrationTestCase):
	def seats(self, others, hires, vacancies=2, planned=5):
		job = frappe._dict(
			name="job-approval-test", designation="Engineer", staffing_plan="Plan", vacancies=vacancies
		)
		with (
			patch.object(job_approval, "_plan_jobs", return_value=[frappe._dict(row) for row in others]),
			patch.object(job_approval, "_hires", return_value=hires),
		):
			return job_approval._seats(job, "Plan", frappe._dict(vacancies=planned))

	def test_a_filled_and_closed_job_keeps_the_seats_it_used(self):
		seats = self.seats([{"name": "a", "status": JOB_OPENING_CLOSED, "vacancies": 3}], {"a": 2})
		self.assertEqual(seats["taken"], 2)

	def test_a_live_job_takes_its_hires_and_its_open_seats(self):
		seats = self.seats([{"name": "a", "status": JOB_OPENING_OPEN, "vacancies": 3}], {"a": 1})
		self.assertEqual(seats["taken"], 3)
		self.assertEqual(seats["over"], 0)

	def test_drafts_and_rejected_jobs_take_no_seats(self):
		others = [
			{"name": "a", "status": JOB_OPENING_DRAFT, "vacancies": 4},
			{"name": "b", "status": JOB_OPENING_CLOSED, "vacancies": 4},
		]
		self.assertEqual(self.seats(others, {})["taken"], 0)

	def test_over_the_plan(self):
		seats = self.seats([{"name": "a", "status": JOB_OPENING_OPEN, "vacancies": 4}], {}, vacancies=2)
		self.assertEqual(seats["over"], 1)


class TestPlanVersions(IntegrationTestCase):
	def test_jobs_on_every_earlier_version_of_an_amended_plan_take_seats(self):
		amended_from = {"Plan-2": "Plan-1", "Plan-1": "Plan"}
		job = frappe._dict(name="job-approval-test", designation="Engineer", staffing_plan="Plan-2")
		with (
			patch.object(
				frappe.db, "get_value", side_effect=lambda doctype, name, field: amended_from.get(name)
			),
			patch.object(frappe, "get_all", return_value=[]) as get_all,
		):
			job_approval._plan_jobs(job, "Plan-2")
		self.assertEqual(
			get_all.call_args.kwargs["filters"]["staffing_plan"], ["in", ["Plan", "Plan-1", "Plan-2"]]
		)


class TestDefaultStatus(IntegrationTestCase):
	def test_a_job_made_outside_next_hire_starts_open(self):
		# Draft is the first status option; without the default a new job would start as Draft
		# even with job approval off.
		self.assertEqual(frappe.new_doc(JOB_OPENING).status, JOB_OPENING_OPEN)

	def test_with_approval_on_a_new_job_still_starts_as_draft(self):
		job = frappe.new_doc(JOB_OPENING)
		with _as(CREATOR, False):
			job_approval.start_as_draft(job)
		self.assertEqual(job.status, JOB_OPENING_DRAFT)


class TestSeatLimitOverride(IntegrationTestCase):
	def test_hrms_refusal_is_left_out_while_approval_is_on(self):
		from next_hire.overrides.job_opening import JobOpening, OverrideJobOpening

		job = OverrideJobOpening(
			{"doctype": JOB_OPENING, "status": JOB_OPENING_OPEN, "staffing_plan": "Plan"}
		)
		with (
			patch.object(job_approval, "enabled", return_value=True),
			patch.object(JobOpening, "validate_current_vacancies", side_effect=frappe.ValidationError),
		):
			job.validate_current_vacancies()

	def test_hrms_still_links_the_active_plan(self):
		from next_hire.overrides import job_opening

		job = job_opening.OverrideJobOpening(
			{"doctype": JOB_OPENING, "status": JOB_OPENING_DRAFT, "company": "C", "designation": "Engineer"}
		)
		plans = [frappe._dict(name="Plan 2027", vacancies=3)]
		with (
			patch.object(job_approval, "enabled", return_value=True),
			patch.object(job_opening, "get_active_staffing_plan_details", return_value=plans),
		):
			job.validate_current_vacancies()
		self.assertEqual((job.staffing_plan, job.planned_vacancies), ("Plan 2027", 3))

	def test_off_keeps_hrms(self):
		from next_hire.overrides.job_opening import JobOpening, OverrideJobOpening

		job = OverrideJobOpening(
			{"doctype": JOB_OPENING, "status": JOB_OPENING_OPEN, "staffing_plan": "Plan"}
		)
		with (
			patch.object(job_approval, "enabled", return_value=False),
			patch.object(JobOpening, "validate_current_vacancies", side_effect=frappe.ValidationError),
			self.assertRaises(frappe.ValidationError),
		):
			job.validate_current_vacancies()
