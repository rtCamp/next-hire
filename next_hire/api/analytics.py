"""The Analytics pages: Job pipeline, Candidate source and Time to hire. One endpoint per page.

Every page takes the period (`from_date`, `to_date`), departments and a hiring manager
(one of the job's Hiring Managers). Jobs and candidates are read through `frappe.get_list`, so the
user's permissions apply, as on the Dashboard: a row the user cannot read is not counted.

- The cohort of a page is the candidates of the matching jobs who applied in the period.
- A candidate reaches a stage when the Stage Log shows them entering it, or it is their
  stage now. Counts are a funnel: reaching a later stage of the job counts every stage
  before it too, so a candidate moved past a stage still counts for it.
- A hire is a candidate who joined: an Employee links to their application (HRMS), on its
  date of joining, as on the Dashboard.
- A page's result is cached for `CACHE_SECONDS` per user and filters, so a change shows
  within ten minutes. The read check runs on every call, before the cache.
"""

from collections import Counter, defaultdict
from datetime import timedelta
from statistics import median

import frappe
from frappe import _
from frappe.query_builder import Criterion
from frappe.query_builder.functions import Max
from frappe.utils import cint, flt, getdate, now_datetime, today
from frappe.utils.caching import redis_cache

from next_hire.api.dashboard import _source_key
from next_hire.api.jobs import hiring_managers
from next_hire.next_hire.doctype.recruitment_funnel.recruitment_funnel import funnel_steps
from next_hire.utils import (
	COUNT,
	SUBMITTED,
	Period,
	as_list,
	opened_on,
	overdue_criterion,
	requires_read,
	user_info,
)
from next_hire.utils.constants import (
	DOCSTATUS_SUBMITTED,
	EMPLOYEE,
	HIRING_MANAGERS_FIELD,
	INTERVIEW,
	INTERVIEW_CANCELLED,
	JOB_APPLICANT,
	JOB_HIRING_MANAGER,
	JOB_OFFER,
	JOB_OFFER_ACCEPTED,
	JOB_OFFER_AWAITING,
	JOB_OFFER_CANCELLED,
	JOB_OFFER_REJECTED,
	JOB_OPENING,
	JOB_OPENING_OPEN,
	JOB_OPENING_STAGE,
	STAGE_LOG,
	TIME_TO_FILL_TARGET_DAYS,
	TIME_TO_HIRE_TARGET_DAYS,
)
from next_hire.utils.pipeline import ordered_stages
from next_hire.utils.settings import closed_statuses

CACHE_SECONDS = 10 * 60
# Names per `in` filter, so a large cohort stays a reasonable query.
CHUNK = 1000
# A job whose candidates have not moved for this many days is Stalled.
STALLED_DAYS = 14
# Weeks in the weekly charts.
SOURCE_WEEKS = 12
TREND_WEEKS = 13
# Sources shown by name; the rest are Other.
TOP_SOURCES = 5
# A source needs this many applicants for "best hire rate", so one lucky hire does not win.
MIN_SOURCE_APPLICANTS = 5
SLOWEST_ROLES = 5
JOB_FIELDS = [
	"name",
	"job_title",
	"department",
	"posted_on",
	"custom_nh_opened_on",
	"creation",
	"status",
	"closed_on",
	"vacancies",
]
APPLICANT_FIELDS = [
	"name",
	"job_title",
	"status",
	"creation",
	"custom_nh_stage",
	"custom_nh_stage_since",
	"source",
	"custom_nh_utm_source",
	"custom_nh_match_score",
]


@frappe.whitelist(methods=["GET"])
@requires_read(JOB_OPENING, JOB_APPLICANT)
@redis_cache(ttl=CACHE_SECONDS, user=True)
def get_job_pipeline(
	from_date: str | None = None,
	to_date: str | None = None,
	department: str | list | None = None,
	hiring_manager: str | None = None,
) -> dict:
	"""How candidates move through every open job: the summary, the funnel by stage, the
	days spent in each stage against its time limit, and the funnel per job."""
	period = Period.from_args(from_date, to_date)
	jobs = _jobs(department, hiring_manager, open_only=True)
	names = [job.name for job in jobs]
	managers = hiring_managers(names)
	pipelines = _pipelines(names)
	order = _stage_order(pipelines)
	cohort = _cohort(names, period)
	scope = _cohort_scope(names, period)
	logs = _stage_logs(scope)
	hired = _hired(scope)
	now = now_datetime()
	current = getdate(today())

	reached = {
		row.name: _reached(row, logs.get(row.name, []), pipelines.get(row.job_title, [])) for row in cohort
	}
	by_stage = Counter()
	by_job = defaultdict(Counter)
	for row in cohort:
		for stage in reached[row.name]:
			by_job[row.job_title][stage] += 1
		# Across jobs, by the overall stage order: jobs skip different stages, and a
		# funnel only goes down.
		furthest = max((order.index(stage) for stage in reached[row.name] if stage in order), default=-1)
		for stage in order[: furthest + 1]:
			by_stage[stage] += 1

	funnel = [{"stage": "Applied", "count": len(cohort)}]
	funnel += [{"stage": stage, "count": by_stage[stage]} for stage in order]
	funnel.append({"stage": "Hired", "count": len(hired)})
	for index in range(1, len(funnel)):
		before = funnel[index - 1]["count"]
		funnel[index]["conversion"] = round(100 * funnel[index]["count"] / before) if before else None

	overdue = _overdue_by_job(names, now)
	job_of = {row.name: row.job_title for row in cohort}
	hired_by_job = Counter(job_of[name] for name in hired)
	applied_by_job = Counter(row.job_title for row in cohort)
	moved = _last_moves(names)
	active = _active_by_job(names)
	rows = []
	for job in jobs:
		days_open = max((current - getdate(opened_on(job))).days, 0)
		counts = by_job.get(job.name, Counter())
		rows.append(
			{
				"name": job.name,
				"title": job.job_title or job.name,
				"department": job.department,
				"hiring_managers": [person["user"] for person in managers.get(job.name, [])],
				"applied": applied_by_job.get(job.name, 0),
				"stages": {stage: counts.get(stage, 0) for stage in pipelines.get(job.name, [])},
				"hired": hired_by_job.get(job.name, 0),
				"days_open": days_open,
				"overdue": overdue.get(job.name, 0),
				"health": _health(
					active.get(job.name, 0), overdue.get(job.name, 0), days_open, moved.get(job.name), now
				),
			}
		)
	rows.sort(key=lambda row: (-row["applied"], row["title"]))

	return {
		"summary": {
			"open_jobs": len(jobs),
			"new_jobs": sum(1 for job in jobs if getdate(opened_on(job)) >= current - timedelta(days=30)),
			"active": sum(active.values()),
			"applied": len(cohort),
			"avg_days_open": round(sum(row["days_open"] for row in rows) / len(rows)) if rows else None,
			"days_open_target": TIME_TO_FILL_TARGET_DAYS,
			"overdue": sum(overdue.values()),
			**_offers(names, period),
		},
		"funnel": funnel,
		"stage_times": _stage_times(cohort, logs, pipelines, order, now),
		"stages": order,
		"rows": rows,
		"hiring_managers": _people({person["user"] for people in managers.values() for person in people}),
	}


@frappe.whitelist(methods=["GET"])
@requires_read(JOB_OPENING, JOB_APPLICANT)
@redis_cache(ttl=CACHE_SECONDS, user=True)
def get_candidate_sources(
	from_date: str | None = None,
	to_date: str | None = None,
	department: str | list | None = None,
	hiring_manager: str | None = None,
) -> dict:
	"""Which channels bring applicants and which bring hires: each source's share of
	applicants and of hires, applicants per week, and how far each source's candidates
	get. A candidate's source is their Source, else their UTM source (`_source_key`)."""
	period = Period.from_args(from_date, to_date)
	jobs = _jobs(department, hiring_manager, open_only=False)
	names = [job.name for job in jobs]
	managers = hiring_managers(names)
	pipelines = _pipelines(names)
	cohort = _cohort(names, period)
	scope = _cohort_scope(names, period)
	logs = _stage_logs(scope)
	hired = _hired(scope)
	interviewed = _with_any(INTERVIEW, scope, [["status", "!=", INTERVIEW_CANCELLED]])
	offered = _with_any(JOB_OFFER, scope, [["docstatus", "=", DOCSTATUS_SUBMITTED]])

	label = {row.name: _source_label(row) for row in cohort}
	totals = Counter(label.values())
	top = [source for source, _n in totals.most_common(TOP_SOURCES)]
	group = {name: source if source in top else "Other" for name, source in label.items()}
	sources = top + (["Other"] if any(source == "Other" for source in group.values()) else [])

	stats = {source: Counter() for source in sources}
	matches = defaultdict(list)
	days_to_hire = defaultdict(list)
	for row in cohort:
		source = group[row.name]
		stats[source]["applied"] += 1
		stages = pipelines.get(row.job_title, [])
		if len(_reached(row, logs.get(row.name, []), stages)) > 1:
			stats[source]["screened"] += 1
		stats[source]["interviewed"] += interviewed is not None and row.name in interviewed
		stats[source]["offered"] += offered is not None and row.name in offered
		if row.name in hired:
			stats[source]["hired"] += 1
			days_to_hire[source].append(max((hired[row.name] - getdate(row.creation)).days, 0))
		if flt(row.custom_nh_match_score):
			matches[source].append(flt(row.custom_nh_match_score))

	rows = []
	for source in sources:
		applied, hires = stats[source]["applied"], stats[source]["hired"]
		rows.append(
			{
				"source": source,
				"applied": applied,
				"screened": stats[source]["screened"],
				"interviewed": stats[source]["interviewed"] if interviewed is not None else None,
				"offered": stats[source]["offered"] if offered is not None else None,
				"hired": hires,
				"hire_rate": round(100 * hires / applied, 1) if applied else None,
				"avg_match": _average(matches[source]),
				"avg_days_to_hire": _average(days_to_hire[source]),
			}
		)

	rated = [row for row in rows if row["applied"] >= MIN_SOURCE_APPLICANTS and row["hired"]]
	best = max(rated, key=lambda row: row["hire_rate"], default=None)
	fastest = min(
		(row for row in rows if row["avg_days_to_hire"] is not None),
		key=lambda row: row["avg_days_to_hire"],
		default=None,
	)
	all_days = [day for days in days_to_hire.values() for day in days]
	all_matches = [score for scores in matches.values() for score in scores]
	previous = _cohort(names, period.previous)
	return {
		"summary": {
			"applicants": len(cohort),
			"previous_applicants": len(previous),
			"hires": len(hired),
			"previous_hires": len(_hired(_cohort_scope(names, period.previous))),
			"best_source": best and {"source": best["source"], "hire_rate": best["hire_rate"]},
			"avg_match": _average(all_matches),
			"fastest_source": fastest and {"source": fastest["source"], "days": fastest["avg_days_to_hire"]},
		},
		"rows": rows,
		"totals": {
			"applied": len(cohort),
			"screened": sum(row["screened"] for row in rows),
			"interviewed": sum(row["interviewed"] for row in rows) if interviewed is not None else None,
			"offered": sum(row["offered"] for row in rows) if offered is not None else None,
			"hired": len(hired),
			"hire_rate": round(100 * len(hired) / len(cohort), 1) if cohort else None,
			"avg_match": _average(all_matches),
			"avg_days_to_hire": _average(all_days),
		},
		"weeks": _weekly_sources(names, period, group, top),
		"hiring_managers": _people({person["user"] for people in managers.values() for person in people}),
	}


@frappe.whitelist(methods=["GET"])
@requires_read(JOB_OPENING, JOB_APPLICANT, EMPLOYEE)
@redis_cache(ttl=CACHE_SECONDS, user=True)
def get_time_to_hire(
	from_date: str | None = None,
	to_date: str | None = None,
	department: str | list | None = None,
	hiring_manager: str | None = None,
) -> dict:
	"""How long it takes to go from application to hire: the summary, the weekly trend,
	where the time goes (the Recruitment Funnel steps), per department, and the open
	roles open longest."""
	period = Period.from_args(from_date, to_date)
	jobs = _jobs(department, hiring_manager, open_only=False)
	by_name = {job.name: job for job in jobs}
	managers = hiring_managers(list(by_name))
	hires = _hires(by_name, period)
	previous = _hires(by_name, period.previous)
	days = [hire.days for hire in hires]
	fill_days = [hire.fill_days for hire in hires if hire.fill_days is not None]

	current = getdate(today())
	trend_start = current - timedelta(weeks=TREND_WEEKS) + timedelta(days=1)
	trend_hires = _hires(by_name, Period(trend_start, current))
	weeks = []
	for week in range(TREND_WEEKS):
		start = trend_start + timedelta(weeks=week)
		week_days = [
			hire.days for hire in trend_hires if start <= hire.joined_on < start + timedelta(weeks=1)
		]
		weeks.append(
			{
				"week": str(start),
				"average": _average(week_days),
				"median": round(median(week_days), 1) if week_days else None,
			}
		)

	departments = defaultdict(list)
	for hire in hires:
		departments[by_name[hire.job].department].append(hire.days)
	department_rows = sorted(
		(
			{"department": name, "hires": len(values), "avg_days": _average(values)}
			for name, values in departments.items()
		),
		key=lambda row: -row["hires"],
	)

	open_jobs = [job for job in jobs if job.status == JOB_OPENING_OPEN]
	return {
		"summary": {
			"avg_days": _average(days),
			"previous_avg_days": _average([hire.days for hire in previous]),
			"median_days": round(median(days), 1) if days else None,
			"previous_median_days": round(median([hire.days for hire in previous]), 1) if previous else None,
			"avg_fill_days": _average(fill_days),
			"previous_avg_fill_days": _average(
				[hire.fill_days for hire in previous if hire.fill_days is not None]
			),
			**_acceptance(list(by_name), period),
			"hires": len(hires),
			"previous_hires": len(previous),
			"target_days": TIME_TO_HIRE_TARGET_DAYS,
		},
		"trend": weeks,
		"steps": _time_by_step(hires),
		"departments": department_rows,
		"slowest": _slowest_roles(open_jobs, current),
		"fill_target_days": TIME_TO_FILL_TARGET_DAYS,
		"hiring_managers": _people({person["user"] for people in managers.values() for person in people}),
	}


def _jobs(department: str | list | None, hiring_manager: str | None, open_only: bool) -> list[frappe._dict]:
	filters = []
	if open_only:
		filters.append(["status", "=", JOB_OPENING_OPEN])
	if departments := as_list(department):
		filters.append(["department", "in", departments])
	if hiring_manager:
		if not isinstance(hiring_manager, str):
			frappe.throw(_("Pick one hiring manager"), frappe.ValidationError)
		# The hiring managers are on permission level 1: filtering by them needs that level.
		meta = frappe.get_meta(JOB_OPENING)
		if meta.get_field(HIRING_MANAGERS_FIELD).permlevel not in meta.get_permlevel_access("read"):
			frappe.throw(_("You cannot see the hiring managers of jobs"), frappe.PermissionError)
		# Any of the job's hiring managers.
		filters.append([JOB_HIRING_MANAGER, "user", "=", hiring_manager])
	return frappe.get_list(
		JOB_OPENING, fields=JOB_FIELDS, filters=filters, order_by=None, limit_page_length=0
	)


def _pipelines(job_names: list[str]) -> dict[str, list[str]]:
	"""Each job's stages in order. Read without permissions: only the job's stage names."""
	pipelines = defaultdict(list)
	for names in _chunks(job_names):
		for row in frappe.get_all(
			JOB_OPENING_STAGE,
			fields=["parent", "stage"],
			filters={"parent": ["in", names], "parenttype": JOB_OPENING, "parentfield": "custom_nh_stages"},
			order_by="parent asc, idx asc",
		):
			pipelines[row.parent].append(row.stage)
	return pipelines


def _stage_limits(job_names: list[str]) -> dict[tuple[str, str], int]:
	limits = {}
	for names in _chunks(job_names):
		for row in frappe.get_all(
			JOB_OPENING_STAGE,
			fields=["parent", "stage", "time_limit"],
			filters={
				"parent": ["in", names],
				"parenttype": JOB_OPENING,
				"parentfield": "custom_nh_stages",
				"time_limit": [">", 0],
			},
		):
			limits[(row.parent, row.stage)] = cint(row.time_limit)
	return limits


def _stage_order(pipelines: dict[str, list[str]]) -> list[str]:
	"""The stages the jobs use, in the order of Interview Stage (as the Dashboard lists them)."""
	used = {stage for stages in pipelines.values() for stage in stages}
	return [stage for stage in ordered_stages() if stage in used]


def _cohort(job_names: list[str], period: Period) -> list[frappe._dict]:
	rows = []
	for names in _chunks(job_names):
		rows += frappe.get_list(
			JOB_APPLICANT,
			fields=APPLICANT_FIELDS,
			filters=[["job_title", "in", names], period.datetime_filter("creation")],
			order_by=None,
			limit_page_length=0,
		)
	return rows


def _cohort_scope(job_names: list[str], period: Period):
	"""The cohort as a subquery (`name IN (SELECT ...)`), with the Job Applicant
	permissions, for the lookups by applicant: the database plans each in one query,
	where a list of tens of thousands of names would take dozens."""
	if not job_names:
		return []
	return frappe.qb.get_query(
		JOB_APPLICANT,
		fields=["name"],
		filters=[["job_title", "in", job_names], period.datetime_filter("creation")],
		ignore_permissions=False,
	)


def _of_applicants(doctype: str, field: str, applicants):
	"""Filters for the rows of `doctype` whose `field` is one of `applicants`: a list of
	names (in batches), or a subquery (`_cohort_scope`, at once)."""
	if isinstance(applicants, list):
		for names in _chunks(applicants):
			yield [field, "in", names]
	else:
		yield frappe.qb.DocType(doctype)[field].isin(applicants)


def _stage_logs(applicants) -> dict[str, list[frappe._dict]]:
	"""Each applicant's stage moves, oldest first. Read without permissions: the
	applicants were read with them, and only the stages and times are used."""
	logs = defaultdict(list)
	if not applicants:
		return logs
	for scope in _of_applicants(STAGE_LOG, "applicant", applicants):
		for row in frappe.get_all(
			STAGE_LOG,
			fields=["applicant", "to_stage", "changed_on"],
			filters=[scope],
			order_by="changed_on asc",
		):
			logs[row.applicant].append(row)
	return logs


def _hired(applicants) -> dict:
	"""The applicants who joined, with their date of joining. A joining date still to
	come is not a hire yet, as on the Dashboard and Home."""
	if not applicants or not frappe.has_permission(EMPLOYEE, "read"):
		return {}
	hired = {}
	for scope in _of_applicants(EMPLOYEE, "job_applicant", applicants):
		for row in frappe.get_list(
			EMPLOYEE,
			fields=["job_applicant", "date_of_joining"],
			filters=[scope, ["date_of_joining", "<=", today()]],
			order_by=None,
			limit_page_length=0,
		):
			hired[row.job_applicant] = getdate(row.date_of_joining)
	return hired


def _reached(row, logs: list, stages: list[str]) -> list[str]:
	"""The job's stages the candidate reached: up to the furthest one they entered or are in."""
	entered = {log.to_stage for log in logs} | ({row.custom_nh_stage} if row.custom_nh_stage else set())
	furthest = max((stages.index(stage) for stage in entered if stage in stages), default=-1)
	return stages[: furthest + 1]


def _stage_times(cohort, logs, pipelines, order, now) -> list[dict]:
	"""Average days a candidate stays in each stage: from entering it to the next move,
	or to now for the stage they are in. Against the stage's time limit (the average of
	the jobs' limits for it)."""
	spent = defaultdict(list)
	closed = closed_statuses()
	for row in cohort:
		moves = logs.get(row.name, [])
		for index, move in enumerate(moves):
			if index + 1 < len(moves):
				end = moves[index + 1].changed_on
			elif row.status not in closed and move.to_stage == row.custom_nh_stage:
				end = now
			else:
				continue
			spent[move.to_stage].append((end - move.changed_on).total_seconds() / 86400)
	limits = defaultdict(list)
	for (_job, stage), days in _stage_limits(list(pipelines)).items():
		limits[stage].append(days)
	rows = []
	for stage in order:
		if not spent.get(stage):
			continue
		average = round(sum(spent[stage]) / len(spent[stage]), 1)
		limit = round(sum(limits[stage]) / len(limits[stage]), 1) if limits.get(stage) else None
		rows.append({"stage": stage, "avg_days": average, "time_limit": limit})
	return rows


def _overdue_by_job(job_names: list[str], now) -> Counter:
	"""Candidates in the process past their stage's time limit, per job, in one query."""
	limits = _stage_limits(job_names)
	if not limits:
		return Counter()
	applicant = frappe.qb.DocType(JOB_APPLICANT)
	query = frappe.qb.get_query(
		JOB_APPLICANT,
		fields=["job_title", COUNT],
		filters=[["status", "not in", closed_statuses()]],
		ignore_permissions=False,
	)
	return Counter(
		{
			row.job_title: cint(row.count)
			for row in query.where(overdue_criterion(applicant, limits, now))
			.groupby(applicant.job_title)
			.run(as_dict=True)
		}
	)


def _active_by_job(job_names: list[str]) -> Counter:
	counts = Counter()
	for names in _chunks(job_names):
		for row in frappe.get_list(
			JOB_APPLICANT,
			fields=["job_title", COUNT],
			filters=[["job_title", "in", names], ["status", "not in", closed_statuses()]],
			group_by="job_title",
			order_by=None,
		):
			counts[row.job_title] = cint(row.count)
	return counts


def _last_moves(job_names: list[str]) -> dict:
	"""The last stage move of a candidate of each job, for Stalled."""
	if not job_names:
		return {}
	log = frappe.qb.DocType(STAGE_LOG)
	applicant = frappe.qb.DocType(JOB_APPLICANT)
	rows = (
		frappe.qb.from_(log)
		.join(applicant)
		.on(applicant.name == log.applicant)
		.select(applicant.job_title, Max(log.changed_on).as_("moved"))
		.where(applicant.job_title.isin(job_names))
		.groupby(applicant.job_title)
		.run(as_dict=True)
	)
	return {row.job_title: row.moved for row in rows}


def _health(active: int, overdue: int, days_open: int, moved, now) -> str:
	"""Stalled: candidates wait and nobody moved for STALLED_DAYS. At risk: someone is
	overdue, or the job is open past the target. Else On track."""
	if active and (not moved or (now - moved).days >= STALLED_DAYS):
		return "stalled"
	if overdue or days_open > TIME_TO_FILL_TARGET_DAYS:
		return "at_risk"
	return "on_track"


def _offers(job_names: list[str], period: Period) -> dict:
	"""Submitted offers made in the period, and how many still wait for an answer. A
	draft is not out yet, as Home and the Job page count it."""
	if not job_names or not frappe.has_permission(JOB_OFFER, "read"):
		return {"offers": None, "offers_awaiting": None}
	statuses = Counter()
	for names in _chunks(job_names):
		for row in frappe.get_list(
			JOB_OFFER,
			fields=["status", COUNT],
			filters=[
				_of_jobs(JOB_OFFER, names),
				period.date_filter("offer_date"),
				["status", "!=", JOB_OFFER_CANCELLED],
				SUBMITTED,
			],
			group_by="status",
			order_by=None,
		):
			statuses[row.status] += cint(row.count)
	return {"offers": sum(statuses.values()), "offers_awaiting": statuses.get(JOB_OFFER_AWAITING, 0)}


def _acceptance(job_names: list[str], period: Period) -> dict:
	"""Accepted offers as a share of the offers answered in the period."""
	if not job_names or not frappe.has_permission(JOB_OFFER, "read"):
		return {"acceptance": None, "offers_accepted": None, "offers_answered": None}
	counts = Counter()
	for names in _chunks(job_names):
		for row in frappe.get_list(
			JOB_OFFER,
			fields=["status", COUNT],
			filters=[
				_of_jobs(JOB_OFFER, names),
				["status", "in", [JOB_OFFER_ACCEPTED, JOB_OFFER_REJECTED]],
				period.date_filter("offer_date"),
				SUBMITTED,
			],
			group_by="status",
			order_by=None,
		):
			counts[row.status] += cint(row.count)
	answered = sum(counts.values())
	return {
		"acceptance": round(100 * counts[JOB_OFFER_ACCEPTED] / answered) if answered else None,
		"offers_accepted": counts[JOB_OFFER_ACCEPTED],
		"offers_answered": answered,
	}


def _of_jobs(doctype: str, job_names: list[str]):
	"""A filter for rows whose `job_applicant` is a candidate of these jobs. Job Offer
	links only the candidate. A subquery with the Job Applicant permissions, as
	`utils.in_open_jobs` builds it."""
	applicants = frappe.qb.get_query(
		JOB_APPLICANT, fields=["name"], filters=[["job_title", "in", job_names]], ignore_permissions=False
	)
	return frappe.qb.DocType(doctype).job_applicant.isin(applicants)


def _with_any(doctype: str, applicants, filters: list) -> set[str] | None:
	"""The applicants with at least one record of `doctype` (an Interview, a Job Offer).
	None when the user cannot read `doctype`, so the page shows "—", not 0."""
	if not frappe.has_permission(doctype, "read"):
		return None
	if not applicants:
		return set()
	found = set()
	for scope in _of_applicants(doctype, "job_applicant", applicants):
		found |= set(
			frappe.get_list(
				doctype,
				filters=[scope, *filters],
				pluck="job_applicant",
				distinct=True,
				order_by=None,
				limit_page_length=0,
			)
		)
	return found


def _source_label(row) -> str:
	source, kind = _source_key(row.source, row.custom_nh_utm_source)
	if not source:
		return "Not set"
	return source if kind != "campaign" else source.title()


def _weekly_sources(job_names, period: Period, group: dict, top: list[str]) -> list[dict]:
	"""Applicants per week and source, for the last SOURCE_WEEKS weeks of the period."""
	start = period.end - timedelta(weeks=SOURCE_WEEKS) + timedelta(days=1)
	rows = _cohort(job_names, Period(start, period.end))
	weeks = []
	for week in range(SOURCE_WEEKS):
		begin = start + timedelta(weeks=week)
		counts = Counter()
		for row in rows:
			if begin <= getdate(row.creation) < begin + timedelta(weeks=1):
				label = group.get(row.name) or _source_label(row)
				counts[label if label in top else "Other"] += 1
		weeks.append({"week": str(begin), "counts": dict(counts)})
	return weeks


def _hires(jobs: dict, period: Period) -> list[frappe._dict]:
	"""The candidates of these jobs who joined in the period, with their days to hire
	(application to joining) and days to fill (job posted to joining)."""
	if not jobs or not frappe.has_permission(EMPLOYEE, "read"):
		return []
	employees = frappe.get_list(
		EMPLOYEE,
		fields=["job_applicant", "date_of_joining"],
		filters=[["job_applicant", "is", "set"], period.date_filter("date_of_joining")],
		order_by=None,
		limit_page_length=0,
	)
	applicants = {}
	for names in _chunks(list({row.job_applicant for row in employees})):
		for row in frappe.get_list(
			JOB_APPLICANT,
			fields=["name", "job_title", "creation"],
			filters=[["name", "in", names], ["job_title", "in", list(jobs)]],
			order_by=None,
			limit_page_length=0,
		):
			applicants[row.name] = row
	hires = []
	for employee in employees:
		applicant = applicants.get(employee.job_applicant)
		if not applicant:
			continue
		joined = getdate(employee.date_of_joining)
		job = jobs[applicant.job_title]
		posted = getdate(opened_on(job))
		hires.append(
			frappe._dict(
				applicant=applicant.name,
				job=applicant.job_title,
				joined_on=joined,
				applied_on=applicant.creation,
				days=max((joined - getdate(applicant.creation)).days, 0),
				fill_days=max((joined - posted).days, 0) if posted else None,
			)
		)
	return hires


def _time_by_step(hires: list[frappe._dict]) -> list[dict]:
	"""Average days the hires spent in each step of the Recruitment Funnel, then from
	their last stage move to joining ("Offer and joining"). A stage in no step counts
	in the step before it, or in the first. The target of a step is the sum of its
	stages' average time limits."""
	steps = funnel_steps()
	if not hires:
		return []
	step_of = {stage: step["step_name"] for step in steps for stage in step["stages"]}
	logs = _stage_logs([hire.applicant for hire in hires])
	spent = defaultdict(float)
	for hire in hires:
		moves = logs.get(hire.applicant, [])
		step = steps[0]["step_name"] if steps else "Screening"
		for index, move in enumerate(moves):
			step = step_of.get(move.to_stage, step)
			end = moves[index + 1].changed_on if index + 1 < len(moves) else None
			if end:
				spent[step] += (end - move.changed_on).total_seconds() / 86400
		if moves:
			spent["Offer and joining"] += max((hire.joined_on - getdate(moves[-1].changed_on)).days, 0)
	limits = defaultdict(list)
	for (_job, stage), days in _stage_limits(list({hire.job for hire in hires})).items():
		limits[stage].append(days)
	names = [step["step_name"] for step in steps] + ["Offer and joining"]
	rows = []
	for name in names:
		if name not in spent:
			continue
		stages = next((step["stages"] for step in steps if step["step_name"] == name), [])
		target = sum(sum(limits[stage]) / len(limits[stage]) for stage in stages if limits.get(stage))
		rows.append(
			{
				"step": name,
				"avg_days": round(spent[name] / len(hires), 1),
				"target_days": round(target, 1) if target else None,
			}
		)
	return rows


def _slowest_roles(jobs: list[frappe._dict], current) -> list[dict]:
	"""The open jobs open longest, each with the stage most of its candidates wait in
	and how many are overdue."""
	jobs = sorted(jobs, key=lambda job: getdate(opened_on(job)))[:SLOWEST_ROLES]
	names = [job.name for job in jobs]
	overdue = _overdue_by_job(names, now_datetime())
	stuck = defaultdict(Counter)
	for chunk in _chunks(names):
		for row in frappe.get_list(
			JOB_APPLICANT,
			fields=["job_title", "custom_nh_stage", COUNT],
			filters=[
				["job_title", "in", chunk],
				["status", "not in", closed_statuses()],
				["custom_nh_stage", "is", "set"],
			],
			group_by="job_title, custom_nh_stage",
			order_by=None,
		):
			stuck[row.job_title][row.custom_nh_stage] = cint(row.count)
	return [
		{
			"name": job.name,
			"title": job.job_title or job.name,
			"department": job.department,
			"days_open": max((current - getdate(opened_on(job))).days, 0),
			"stuck_in": stuck[job.name].most_common(1)[0][0] if stuck.get(job.name) else None,
			"overdue": overdue.get(job.name, 0),
		}
		for job in jobs
	]


def _people(users: set) -> dict:
	return user_info(user for user in users if user)


def _average(values: list) -> float | None:
	return round(sum(values) / len(values), 1) if values else None


def _chunks(names: list[str]):
	for start in range(0, len(names), CHUNK):
		yield names[start : start + CHUNK]
