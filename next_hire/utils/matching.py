"""How well a candidate matches their job, from one or more match providers.

A provider is a function listed in the `next_hire_match_providers` hook of any app:

	next_hire_match_providers = ["my_app.matching.experience_match"]

It takes the Job Applicant document and returns None when it cannot score this
candidate, or a dict:

	{
		"provider": "experience",   # a short key
		"label": "Experience",      # shown on the Candidate page
		"score": 80,                # 0 to 100
		"weight": 1,                # optional, default 1
		"matched": ["Python"],      # optional, what counted for the candidate
		"missing": ["Go"],          # optional, what the job asks for and is missing
		"reason": "…",              # optional, one sentence on why, shown with the score
		"summary": "…",             # optional, a short summary of the candidate
	}

The match score is the weighted mean of the scores returned. A provider can use
anything: skills, experience, location, screening answers or a language model. Next
Hire ships `skill_match` and `next_hire.utils.ai.ai_match` (off until AI Match is turned on).
"""

import frappe
from frappe.utils import flt

from next_hire.utils.constants import DESIGNATION, DESIGNATION_SKILL, JOB_OPENING, REQUIRED_SKILLS_FIELD

MATCH_PROVIDERS_HOOK = "next_hire_match_providers"


def calculate_match(applicant) -> dict:
	"""{"score": float | None, "providers": [result, ...]} for one applicant."""
	results = []
	for method_path in frappe.get_hooks(MATCH_PROVIDERS_HOOK):
		try:
			result = frappe.get_attr(method_path)(applicant)
		except Exception:
			frappe.log_error(f"Next Hire: match provider {method_path} failed for {applicant.name}")
			continue
		if result and result.get("score") is not None:
			results.append(
				{
					**result,
					"score": round(min(max(flt(result["score"]), 0), 100), 1),
					"weight": flt(result.get("weight", 1)) or 1,
				}
			)
	if not results:
		return {"score": None, "providers": []}
	total = sum(result["weight"] for result in results)
	score = sum(result["score"] * result["weight"] for result in results) / total
	return {"score": round(score, 1), "providers": results}


def skill_match(applicant) -> dict | None:
	"""Share of the job's required skills found in the resume.

	The required skills are the job's own (`custom_nh_required_skills`), which start as
	its designation's and which HR changes per job. A candidate without a job is matched
	on their designation's skills. None when there are no skills, so a job without
	skills gets no score instead of 0%.
	"""
	from next_hire.utils.resume import applicant_skills

	if applicant.get("job_title"):
		required = job_skills(applicant.job_title)
	elif applicant.get("designation"):
		required = designation_skills(applicant.designation)
	else:
		return None
	if not required:
		return None
	found = {skill.lower() for skill in applicant_skills(applicant)}
	matched = [skill for skill in required if skill.lower() in found]
	return {
		"provider": "skills",
		"label": "Skills",
		"score": 100 * len(matched) / len(required),
		"matched": matched,
		"missing": [skill for skill in required if skill not in matched],
	}


@frappe.request_cache
def job_skills(job: str) -> tuple[str, ...]:
	# A tuple: the request cache hands the same value to every caller.
	return tuple(_skills(job, JOB_OPENING, REQUIRED_SKILLS_FIELD))


def designation_skills(designation: str) -> list[str]:
	"""A new job's required skills start as these."""
	return _skills(designation, DESIGNATION, "skills")


def _skills(parent: str, parenttype: str, parentfield: str) -> list[str]:
	skills = frappe.get_all(
		DESIGNATION_SKILL,
		filters={"parent": parent, "parenttype": parenttype, "parentfield": parentfield},
		pluck="skill",
		order_by="idx asc",
	)
	return list(dict.fromkeys(skill for skill in skills if skill))
