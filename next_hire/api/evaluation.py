"""The evaluation form of an Interview Type, and a panelist's evaluation of an interview.

The form is the Interview Type's skills (`expected_skill_set`) and questions
(`custom_nh_questions`, each linking an Interview Question with its skill). A skill
without questions is rated as a whole. A panelist rates the questions they asked
(Strong no, No, Yes or Strong yes), at least one, and gives an overall recommendation
and a comment. Questions they did not ask stay out of the score.

The evaluation is a stock Interview Feedback: the answers in `custom_nh_answers`, the
recommendation in `custom_nh_recommendation`, which sets the stock `result`. Each skill's
rating is the average of its answers' points (VERDICT_POINTS) out of 5, so HRMS's skill
assessment and average rating stay right for every report that reads them.
"""

import json

import frappe
from frappe import _
from frappe.utils import cint, getdate

from next_hire.utils import COUNT, interview_rounds, round_of
from next_hire.utils.constants import (
	INTERVIEW,
	INTERVIEW_CANCELLED,
	INTERVIEW_CLEARED,
	INTERVIEW_DETAIL,
	INTERVIEW_FEEDBACK,
	INTERVIEW_FEEDBACK_ANSWER,
	INTERVIEW_QUESTION,
	INTERVIEW_REJECTED,
	INTERVIEW_TYPE,
	INTERVIEW_TYPE_QUESTION,
	SKILL,
	VERDICT_POINTS,
	VERDICTS,
)

# Skill cards and library questions the form editor loads; a search finds the rest.
MAX_SKILLS = 24
MAX_QUESTIONS = 30
# Questions and skills one form may hold, so a form stays one screen per skill.
MAX_FORM_SKILLS = 12
MAX_SKILL_QUESTIONS = 30
# An interview with a decision is closed: its evaluations can no longer change.
CLOSED_STATUSES = (INTERVIEW_CLEARED, INTERVIEW_REJECTED, INTERVIEW_CANCELLED)


@frappe.whitelist(methods=["GET"])
def get_form(interview_type: str) -> dict:
	"""The evaluation form of an Interview Type: its skills in order, each with its questions."""
	frappe.has_permission(INTERVIEW_TYPE, "read", doc=interview_type, throw=True)
	return _form(frappe.get_doc(INTERVIEW_TYPE, interview_type))


@frappe.whitelist(methods=["GET"])
def get_skills(txt: str = "", include: str | list | None = None) -> list[dict]:
	"""Skills for the form editor's first step, each with its description and how many
	library questions it has. Without `txt`: the `include` skills (the form's own) first,
	then the skills with the most library questions, then others by name. With `txt`:
	the skills whose name matches."""
	frappe.has_permission(SKILL, "read", throw=True)
	include = _list(include)
	counts = _question_counts()
	if txt:
		names = frappe.get_list(
			SKILL, filters=[["name", "like", f"%{txt}%"]], pluck="name", limit=MAX_SKILLS, order_by="name asc"
		)
	else:
		names = list(dict.fromkeys(include + sorted(counts, key=lambda skill: (-counts[skill], skill))))
		names = names[: max(MAX_SKILLS, len(include))]
		if len(names) < MAX_SKILLS:
			names += frappe.get_list(
				SKILL,
				filters=[["name", "not in", names or [""]]],
				pluck="name",
				limit=MAX_SKILLS - len(names),
				order_by="name asc",
			)
	readable = {
		row.name: row.description
		for row in frappe.get_list(
			SKILL, fields=["name", "description"], filters=[["name", "in", names or [""]]]
		)
	}
	return [
		{"skill": name, "description": readable[name] or None, "questions": counts.get(name, 0)}
		for name in names
		if name in readable
	]


@frappe.whitelist(methods=["GET"])
def get_questions(skill: str, txt: str = "") -> list[dict]:
	"""Library questions of one skill, the most used first, each with the number of
	Interview Types that ask it."""
	frappe.has_permission(INTERVIEW_QUESTION, "read", throw=True)
	filters = [["skill", "=", skill]]
	if txt:
		filters.append(["question", "like", f"%{txt}%"])
	questions = frappe.get_list(
		INTERVIEW_QUESTION,
		fields=["name"],
		filters=filters,
		limit=MAX_QUESTIONS * 2,
		order_by="creation desc",
	)
	names = [row.name for row in questions]
	used = (
		{
			row.question: cint(row.count)
			for row in frappe.get_all(
				INTERVIEW_TYPE_QUESTION,
				fields=["question", COUNT],
				filters={"question": ["in", names], "parenttype": INTERVIEW_TYPE},
				group_by="question",
				order_by=None,
			)
		}
		if names
		else {}
	)
	ranked = sorted(names, key=lambda name: -used.get(name, 0))[:MAX_QUESTIONS]
	return [{"question": name, "used_in": used.get(name, 0)} for name in ranked]


@frappe.whitelist(methods=["POST"])
def save_form(interview_type: str, skills: str | list, questions: str | list) -> dict:
	"""Save the evaluation form of an Interview Type.

	`skills` are Skill names in order. `questions` are `{question, skill}` in order; a
	question that is not in the library yet is added to it under its skill, which needs
	create permission on Interview Question. A question keeps its Stage when it stays."""
	doc = frappe.get_doc(INTERVIEW_TYPE, interview_type)
	doc.check_permission("write")
	skills = list(dict.fromkeys(skill for skill in _list(skills) if skill))
	rows = [frappe._dict(row) for row in _list(questions)]
	if not skills:
		frappe.throw(_("Pick at least one skill"))
	if len(skills) > MAX_FORM_SKILLS:
		frappe.throw(_("A form can have at most {0} skills").format(MAX_FORM_SKILLS))
	for skill in skills:
		if not frappe.db.exists(SKILL, skill):
			frappe.throw(_("Skill {0} does not exist").format(skill))

	per_skill = {}
	for row in rows:
		row.question = (row.question or "").strip()
		if not row.question:
			continue
		if row.skill not in skills:
			frappe.throw(_("{0} is not one of the form's skills").format(row.skill))
		per_skill[row.skill] = per_skill.get(row.skill, 0) + 1
		if per_skill[row.skill] > MAX_SKILL_QUESTIONS:
			frappe.throw(_("{0} can have at most {1} questions").format(row.skill, MAX_SKILL_QUESTIONS))
		_ensure_question(row.question, row.skill)

	descriptions = {row.skill: row.description for row in doc.expected_skill_set}
	doc.set(
		"expected_skill_set", [{"skill": skill, "description": descriptions.get(skill)} for skill in skills]
	)
	stages = {row.question: row.stage for row in doc.get("custom_nh_questions") or []}
	seen = set()
	doc.set(
		"custom_nh_questions",
		[
			{"question": row.question, "stage": stages.get(row.question)}
			for row in rows
			if row.question and not (row.question in seen or seen.add(row.question))
		],
	)
	doc.save()
	return _form(doc)


@frappe.whitelist(methods=["GET"])
def get_evaluation(interview: str) -> dict:
	"""What the Evaluate modal needs for one interview: the interview, its form, the
	user's own submitted evaluation (to edit it) and whether they may submit."""
	frappe.has_permission(INTERVIEW, "read", doc=interview, throw=True)
	row = frappe.get_all(
		INTERVIEW,
		filters={"name": interview},
		fields=[
			"name",
			"interview_type",
			"job_applicant",
			"job_applicant.applicant_name as applicant_name",
			"job_opening",
			"job_opening.job_title as job_title",
			"scheduled_on",
			"to_time",
			"status",
		],
	)[0]
	user = frappe.session.user
	panel = frappe.get_all(INTERVIEW_DETAIL, filters={"parent": interview}, pluck="interviewer")
	# Read without Interview Type permissions: every panelist needs the form to answer it.
	form = _form(frappe.get_doc(INTERVIEW_TYPE, row.interview_type))
	rounds = interview_rounds([row])
	return {
		"interview": {
			"name": row.name,
			"interview_type": row.interview_type,
			"round": round_of(row, rounds),
			"applicant": row.job_applicant,
			"applicant_name": row.applicant_name or row.job_applicant,
			"job_title": row.job_title,
			"date": row.scheduled_on,
			"status": row.status,
		},
		"form": form,
		"mine": _my_evaluation(interview, user),
		"blocker": _blocker(row, user, panel) or _form_blocker(form),
	}


@frappe.whitelist(methods=["POST"])
def submit_evaluation(interview: str, recommendation: str, answers: str | list, comment: str = "") -> dict:
	"""Submit the user's evaluation of an interview as Interview Feedback. When they
	submitted one before, it is cancelled and amended, so the latest one counts.

	`answers` are `{question, skill, verdict, note}` for the questions the panelist
	asked, or for a skill without questions (`question` empty). At least one is needed;
	the others are left out of the skill ratings and the score."""
	frappe.has_permission(INTERVIEW, "read", doc=interview, throw=True)
	row = frappe.db.get_value(
		INTERVIEW,
		interview,
		["name", "interview_type", "job_applicant", "scheduled_on", "status"],
		as_dict=True,
	)
	user = frappe.session.user
	panel = frappe.get_all(INTERVIEW_DETAIL, filters={"parent": interview}, pluck="interviewer")
	blocker = _blocker(row, user, panel)
	if blocker:
		frappe.throw(blocker)
	if recommendation not in VERDICTS:
		frappe.throw(_("Pick an overall recommendation"))
	comment = (comment or "").strip()
	if not comment:
		frappe.throw(_("Add a comment that explains your recommendation"))

	form = _form(frappe.get_doc(INTERVIEW_TYPE, row.interview_type))
	if _form_blocker(form):
		frappe.throw(_form_blocker(form))
	given = {(item.get("skill"), item.get("question") or None): frappe._dict(item) for item in _list(answers)}
	rows = []
	for section in form["skills"]:
		items = [question["question"] for question in section["questions"]] or [None]
		for question in items:
			answer = given.get((section["skill"], question))
			if not answer or not answer.verdict:
				continue
			if answer.verdict not in VERDICTS:
				frappe.throw(_("{0} is not a valid answer").format(answer.verdict))
			note = (answer.note or "").strip()
			rows.append(
				{"question": question, "skill": section["skill"], "verdict": answer.verdict, "note": note}
			)
	if not rows:
		frappe.throw(_("Rate at least one question you asked"))

	previous = frappe.db.get_value(
		INTERVIEW_FEEDBACK, {"interview": interview, "interviewer": user, "docstatus": 1}, "name"
	)
	if previous:
		frappe.get_doc(INTERVIEW_FEEDBACK, previous).cancel()

	feedback = frappe.new_doc(INTERVIEW_FEEDBACK)
	feedback.update(
		{
			"interview": interview,
			"interviewer": user,
			"job_applicant": row.job_applicant,
			"interview_type": row.interview_type,
			"result": INTERVIEW_CLEARED if recommendation in VERDICTS[2:] else INTERVIEW_REJECTED,
			"custom_nh_recommendation": recommendation,
			"feedback": comment,
			"amended_from": previous,
		}
	)
	for answer in rows:
		feedback.append("custom_nh_answers", answer)
	# A stock Rating holds a fraction of 1.
	ratings = {skill: points / 5 for skill, points in _skill_points(rows).items()}
	for skill, rating in ratings.items():
		feedback.append("skill_assessment", {"skill": skill, "rating": rating})
	# HRMS calculates the same in validate; set here too, for a site whose override skips it.
	feedback.average_rating = sum(ratings.values()) / len(ratings)
	feedback.insert()
	feedback.submit()
	return {"name": feedback.name, "score": evaluation_score(rows, recommendation)}


def evaluation_score(answers: list[dict], recommendation: str | None) -> float | None:
	"""The score out of 5: the average points of all answers and the recommendation."""
	points = [VERDICT_POINTS[row["verdict"]] for row in answers if row.get("verdict") in VERDICT_POINTS]
	if recommendation in VERDICT_POINTS:
		points.append(VERDICT_POINTS[recommendation])
	return round(sum(points) / len(points), 1) if points else None


def feedback_answers(names: list[str]) -> dict[str, list[dict]]:
	"""The answers of each Interview Feedback, in form order. The caller has read the
	feedback with its permissions, so its answers may be read too."""
	if not names:
		return {}
	answers = {}
	for row in frappe.get_all(
		INTERVIEW_FEEDBACK_ANSWER,
		fields=["parent", "question", "skill", "verdict", "note"],
		filters={"parent": ["in", names], "parenttype": INTERVIEW_FEEDBACK},
		order_by="idx asc",
	):
		answers.setdefault(row.parent, []).append(
			{"question": row.question, "skill": row.skill, "verdict": row.verdict, "note": row.note or None}
		)
	return answers


def _form(doc) -> dict:
	"""The form of an Interview Type document: skills in order, each with its questions.
	A question whose skill is not among the skills adds its skill at the end; one with
	no skill is left out, since nothing could be rated with it."""
	skills = list(dict.fromkeys(row.skill for row in doc.expected_skill_set if row.skill))
	questions = {}
	for row in doc.get("custom_nh_questions") or []:
		skill = row.skill or frappe.db.get_value(INTERVIEW_QUESTION, row.question, "skill")
		if not row.question or not skill:
			continue
		if skill not in skills:
			skills.append(skill)
		questions.setdefault(skill, []).append({"question": row.question})
	descriptions = dict(
		frappe.get_all(SKILL, fields=["name", "description"], filters={"name": ["in", skills]}, as_list=True)
	)
	own = {row.skill: row.description for row in doc.expected_skill_set}
	return {
		"name": doc.name,
		"skills": [
			{
				"skill": skill,
				"description": own.get(skill) or descriptions.get(skill) or None,
				"questions": questions.get(skill, []),
			}
			for skill in skills
		],
		"can_edit": bool(frappe.has_permission(INTERVIEW_TYPE, "write", doc=doc)),
		"can_add_questions": bool(frappe.has_permission(INTERVIEW_QUESTION, "create")),
	}


def _my_evaluation(interview: str, user: str) -> dict | None:
	name = frappe.db.get_value(
		INTERVIEW_FEEDBACK, {"interview": interview, "interviewer": user, "docstatus": 1}, "name"
	)
	if not name:
		return None
	doc = frappe.get_doc(INTERVIEW_FEEDBACK, name)
	answers = feedback_answers([name]).get(name, [])
	return {
		"name": name,
		"recommendation": doc.get("custom_nh_recommendation") or None,
		"comment": doc.feedback or "",
		"answers": answers,
		"score": evaluation_score(answers, doc.get("custom_nh_recommendation")),
	}


def _blocker(row, user: str, panel: list[str]) -> str | None:
	"""Why the user cannot submit an evaluation of the interview, or None. These are
	HRMS's own rules, checked first so the modal can say so before anyone answers."""
	if user not in panel:
		return _("Only the interview panel can evaluate this interview.")
	if row.status in CLOSED_STATUSES:
		return _("This interview is {0}, so its evaluations are closed.").format(_(row.status).lower())
	if row.scheduled_on and getdate(row.scheduled_on) > getdate():
		return _("You can evaluate this interview from {0}.").format(frappe.format(row.scheduled_on, "Date"))
	if not frappe.has_permission(INTERVIEW_FEEDBACK, "submit"):
		return _("You do not have permission to submit Interview Feedback.")
	return None


def _form_blocker(form: dict) -> str | None:
	"""HRMS needs at least one skill rating on Interview Feedback."""
	if not form["skills"]:
		return _("{0} has no skills to rate yet. Set up its evaluation form first.").format(form["name"])
	return None


def _skill_points(answers: list[dict]) -> dict[str, float]:
	"""Each skill's average points out of 5, in form order."""
	points = {}
	for row in answers:
		points.setdefault(row["skill"], []).append(VERDICT_POINTS[row["verdict"]])
	return {skill: sum(values) / len(values) for skill, values in points.items()}


def _ensure_question(question: str, skill: str) -> None:
	"""Add a question to the library under its skill when it is not there yet."""
	if frappe.db.exists(INTERVIEW_QUESTION, question):
		return
	if not frappe.has_permission(INTERVIEW_QUESTION, "create"):
		frappe.throw(_("You cannot add questions to the library: {0}").format(question))
	frappe.get_doc({"doctype": INTERVIEW_QUESTION, "question": question, "skill": skill}).insert()


def _question_counts() -> dict[str, int]:
	return {
		row.skill: cint(row.count)
		for row in frappe.get_list(
			INTERVIEW_QUESTION,
			fields=["skill", COUNT],
			filters=[["skill", "is", "set"]],
			group_by="skill",
			order_by=None,
		)
	}


def _list(value) -> list:
	if not value:
		return []
	if isinstance(value, str):
		value = json.loads(value)
	return list(value)
