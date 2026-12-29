from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase

from next_hire import install
from next_hire.api import calendar, candidate, candidates, home
from next_hire.tasks import matching
from next_hire.tests.utils import make_applicant, make_designation, make_job, unique
from next_hire.utils import rematch
from next_hire.utils.constants import (
	DESIGNATION_SKILL,
	INTERVIEW,
	INTERVIEW_UNDECIDED,
	JOB_OPENING,
	JOB_OPENING_STAGE,
	REQUIRED_SKILLS_FIELD,
)
from next_hire.utils.matching import designation_skills, job_skills, skill_match
from next_hire.utils.pipeline import fill_required_skills
from next_hire.utils.settings import closed_statuses


def _job_with_designation_skills() -> tuple[str, str]:
	designation = make_designation(unique("nh-test Skilled"), skills=("nh-test Python", "nh-test SQL"))
	return make_job(designation=designation), designation


class TestRequiredSkills(IntegrationTestCase):
	def test_a_new_job_starts_with_its_designations_skills(self):
		doc = frappe.new_doc(JOB_OPENING)
		doc.designation = "Any"
		with patch("next_hire.utils.matching.designation_skills", return_value=["Python", "SQL"]):
			fill_required_skills(doc)
		self.assertEqual([row.skill for row in doc.get(REQUIRED_SKILLS_FIELD)], ["Python", "SQL"])

	def test_a_new_job_keeps_the_skills_it_was_given(self):
		doc = frappe.new_doc(JOB_OPENING)
		doc.designation = "Any"
		doc.set(REQUIRED_SKILLS_FIELD, [{"skill": "Go"}])
		with patch("next_hire.utils.matching.designation_skills", return_value=["Python"]):
			fill_required_skills(doc)
		self.assertEqual([row.skill for row in doc.get(REQUIRED_SKILLS_FIELD)], ["Go"])

	def _changed_designation(self, skills: list[str]):
		job = make_job()
		before = frappe.get_doc(JOB_OPENING, job)
		before.designation = "Old"
		doc = frappe.get_doc(JOB_OPENING, job)
		doc.designation = "New"
		doc.set(REQUIRED_SKILLS_FIELD, [{"skill": skill} for skill in skills])
		doc.get_doc_before_save = lambda: before
		return doc

	def test_untouched_skills_follow_a_new_designation(self):
		doc = self._changed_designation(["Python"])
		skills = {"Old": ["Python"], "New": ["Java", "Spring"]}
		with patch("next_hire.utils.matching.designation_skills", side_effect=skills.get):
			fill_required_skills(doc)
		self.assertEqual([row.skill for row in doc.get(REQUIRED_SKILLS_FIELD)], ["Java", "Spring"])

	def test_skills_hr_changed_are_kept_on_a_new_designation(self):
		doc = self._changed_designation(["Python", "Docker"])
		skills = {"Old": ["Python"], "New": ["Java"]}
		with patch("next_hire.utils.matching.designation_skills", side_effect=skills.get):
			fill_required_skills(doc)
		self.assertEqual([row.skill for row in doc.get(REQUIRED_SKILLS_FIELD)], ["Python", "Docker"])

	def test_the_backfill_fills_empty_jobs_once(self):
		job, designation = _job_with_designation_skills()
		frappe.db.delete(
			DESIGNATION_SKILL,
			{"parent": job, "parenttype": JOB_OPENING, "parentfield": REQUIRED_SKILLS_FIELD},
		)
		install.fill_required_skills()
		self.assertEqual(job_skills(job), tuple(designation_skills(designation)))
		# Run again, it adds nothing: the job has skills now.
		install.fill_required_skills()
		self.assertEqual(job_skills(job), tuple(designation_skills(designation)))


class TestSkillMatch(IntegrationTestCase):
	def test_a_candidate_is_matched_on_the_jobs_skills(self):
		applicant = frappe._dict(name="x", job_title="J", designation="D")
		with (
			patch("next_hire.utils.matching.job_skills", return_value=["Python", "Go"]),
			patch("next_hire.utils.matching.designation_skills", return_value=["Java"]),
			patch("next_hire.utils.resume.applicant_skills", return_value=["python"]),
		):
			result = skill_match(applicant)
		self.assertEqual(result["score"], 50)
		self.assertEqual((result["matched"], result["missing"]), (["Python"], ["Go"]))

	def test_a_job_without_skills_gives_no_score(self):
		applicant = frappe._dict(name="x", job_title="J", designation="D")
		with (
			patch("next_hire.utils.matching.job_skills", return_value=[]),
			patch("next_hire.utils.matching.designation_skills", return_value=["Java"]),
		):
			self.assertIsNone(skill_match(applicant))

	def test_a_candidate_without_a_job_is_matched_on_their_designation(self):
		applicant = frappe._dict(name="x", job_title=None, designation="D")
		with (
			patch("next_hire.utils.matching.designation_skills", return_value=["Java"]),
			patch("next_hire.utils.resume.applicant_skills", return_value=["Java"]),
		):
			self.assertEqual(skill_match(applicant)["score"], 100)


class TestRematch(IntegrationTestCase):
	def test_a_run_stops_when_a_newer_one_was_asked_for(self):
		key = rematch._rematch_key("NH Test Job")
		frappe.cache.set_value(key, "newer")
		try:
			with (
				patch(
					"next_hire.utils.rematch.frappe.get_all",
					return_value=[
						frappe._dict(name="A", creation="2026-01-02"),
						frappe._dict(name="B", creation="2026-01-01"),
					],
				),
				patch("next_hire.utils.rematch.process_applicant") as process,
			):
				rematch.rematch_job("NH Test Job", revision="older")
				process.assert_not_called()
				rematch.rematch_job("NH Test Job", revision="newer")
				self.assertEqual(process.call_count, 2)
		finally:
			frappe.cache.delete_value(key)

	def test_an_active_only_run_leaves_out_accepted_and_rejected_candidates(self):
		with (
			patch("next_hire.utils.rematch.frappe.get_all", return_value=[]) as get_all,
			patch("next_hire.utils.rematch.process_applicant"),
		):
			rematch.rematch_job("NH Test Job", active_only=True)
		self.assertEqual(
			get_all.call_args.kwargs["filters"],
			{"job_title": "NH Test Job", "status": ("not in", closed_statuses())},
		)

	def test_a_long_run_hands_the_rest_to_a_new_job(self):
		rows = [
			frappe._dict(name=name, creation=f"2026-01-0{day}")
			for day, name in ((3, "A"), (2, "B"), (1, "C"))
		]
		clock = iter([0, 10, rematch.REMATCH_SECONDS_PER_JOB + 1, 0])
		with (
			patch("next_hire.utils.rematch.frappe.get_all", return_value=rows),
			patch("next_hire.utils.rematch.process_applicant") as process,
			patch("next_hire.utils.rematch.time") as time,
			patch("next_hire.utils.rematch.frappe.enqueue") as enqueue,
		):
			time.monotonic.side_effect = lambda: next(clock)
			rematch.rematch_job("NH Test Job", revision="r1")
		self.assertEqual(process.call_count, 2)
		self.assertEqual(enqueue.call_args.kwargs["before"], "2026-01-02")

	def test_a_run_that_meets_an_ai_pause_runs_again_after_it(self):
		rows = [frappe._dict(name="A", creation="2026-01-02"), frappe._dict(name="B", creation="2026-01-01")]
		frappe.cache.delete_value(rematch.PAUSED_REMATCHES_KEY)
		self.addCleanup(frappe.cache.delete_value, rematch.PAUSED_REMATCHES_KEY)
		with (
			patch("next_hire.utils.rematch.frappe.get_all", return_value=rows),
			patch("next_hire.utils.rematch.process_applicant") as process,
			patch("next_hire.utils.ai.ai_paused", return_value=True),
		):
			rematch.rematch_job("NH Test Job", active_only=True)
		# The run goes on: the skills match is still worked out for everyone.
		self.assertEqual(process.call_count, 2)
		with (
			patch("next_hire.tasks.matching.ai_paused", return_value=True),
			patch("next_hire.tasks.matching.enqueue_rematch") as enqueue,
		):
			matching.resume_paused_rematches()
		enqueue.assert_not_called()
		with (
			patch("next_hire.tasks.matching.ai_paused", return_value=False),
			patch("next_hire.tasks.matching.enqueue_rematch") as enqueue,
		):
			matching.resume_paused_rematches()
			matching.resume_paused_rematches()
		enqueue.assert_called_once_with("NH Test Job", active_only=True)

	def test_install_scores_only_the_active_candidates_of_open_jobs(self):
		with (
			patch("next_hire.utils.rematch.frappe.get_all", return_value=["Open Job"]) as get_all,
			patch("next_hire.utils.rematch.enqueue_rematch") as enqueue,
		):
			rematch.enqueue_rematch_open_jobs(active_only=True)
		self.assertEqual(get_all.call_args.kwargs["filters"], {"status": "Open"})
		enqueue.assert_called_once_with("Open Job", active_only=True)


class TestReminders(IntegrationTestCase):
	def test_nobody_reminds_themselves_about_feedback(self):
		with patch("next_hire.api.home.frappe.has_permission", return_value=True):
			with self.assertRaises(frappe.ValidationError):
				home.remind_feedback("Any interview", frappe.session.user)

	def test_the_panel_reminder_leaves_out_the_sender(self):
		interview = frappe._dict(
			name="X",
			docstatus=0,
			status=next(iter(INTERVIEW_UNDECIDED)),
			interview_details=[frappe._dict(interviewer=frappe.session.user)],
		)
		with (
			patch("next_hire.api.calendar.frappe.has_permission", return_value=True),
			patch("next_hire.api.calendar.frappe.db.get_single_value", return_value="Template"),
			patch("next_hire.api.calendar.frappe.get_doc", return_value=interview),
			patch("next_hire.api.calendar.send_template") as send,
		):
			with self.assertRaises(frappe.ValidationError):
				calendar.remind_panel(INTERVIEW)
		send.assert_not_called()


class TestCandidateLists(IntegrationTestCase):
	def test_name_pages_follow_the_list_order(self):
		job = make_job()
		for _ in range(4):
			make_applicant(job)
		rows = [row["name"] for row in candidates.get_candidates(limit=10)["rows"]]
		first = [row.name for row in candidates.get_candidate_names(start=0, limit=2)]
		second = [row.name for row in candidates.get_candidate_names(start=2, limit=2)]
		self.assertEqual(first + second, rows[:4])

	def test_an_unknown_sort_is_refused(self):
		with self.assertRaises(frappe.ValidationError):
			candidates.get_candidate_names(sort="creation; drop table x")

	def test_the_first_stage_and_interview_stages_have_their_kind(self):
		job = make_job()
		stages = frappe.get_all(
			JOB_OPENING_STAGE,
			filters={"parent": job, "parenttype": JOB_OPENING, "parentfield": "custom_nh_stages"},
			fields=["stage", "interview_type"],
			order_by="idx asc",
		)
		kinds = candidates._stage_kinds({job})
		self.assertEqual(kinds[(job, stages[0].stage)], "first")
		for row in stages[1:]:
			self.assertEqual(kinds[(job, row.stage)], "interview" if row.interview_type else "step")


class TestEditedFeedback(IntegrationTestCase):
	def test_an_edit_keeps_the_first_submit_date(self):
		# C amends B, which amends A: C was first submitted when A was.
		older = {
			"A": frappe._dict(name="A", creation="2026-10-01", amended_from=None),
			"B": frappe._dict(name="B", creation="2026-10-02", amended_from="A"),
		}

		def get_all(*args, **kwargs):
			return [older[name] for name in kwargs["filters"]["name"][1] if name in older]

		with patch("next_hire.api.candidate.frappe.get_all", side_effect=get_all):
			first = candidate._first_submitted(
				[frappe._dict(name="C", amended_from="B"), frappe._dict(name="D", amended_from=None)]
			)
		self.assertEqual(first, {"C": "2026-10-01"})
