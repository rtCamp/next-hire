"""Dashboard endpoints, one per card, so each card loads on its own.

Each endpoint checks read permission on every doctype its card counts. Every
query goes through `frappe.get_list`, so the user's role permissions, user
permissions and permission query conditions apply: a row the user cannot read is not counted.
"""

from collections import Counter, defaultdict
from datetime import date

import frappe
from frappe import _
from frappe.query_builder import functions as fn
from frappe.utils import cint, getdate, now_datetime, today

from next_hire.next_hire.doctype.recruitment_funnel.recruitment_funnel import funnel_steps
from next_hire.utils import (
	COUNT,
	SUBMITTED,
	Period,
	applicant_statuses,
	bucket,
	buckets,
	check_read,
	count,
	count_by,
	page_size,
	posted_filters,
	posted_on,
)
from next_hire.utils.constants import (
	EMPLOYEE,
	JOB_APPLICANT,
	JOB_APPLICANT_HIRED,
	JOB_OFFER,
	JOB_OFFER_ACCEPTED,
	JOB_OFFER_REJECTED,
	JOB_OPENING,
	JOB_OPENING_OPEN,
	STAFFING_PLAN,
	STAFFING_PLAN_DETAIL,
	STAGE_LOG,
)
from next_hire.utils.pipeline import ordered_stages
from next_hire.utils.settings import closed_statuses

# Up to this many days the applications chart shows weeks, above it months.
WEEK_GRAIN_MAX_DAYS = 31
# Hires by department shows this many rows. The last one is "Others" when there are more.
MAX_DEPARTMENT_ROWS = 7
# Applicant names per `in` filter, so a large cohort stays a reasonable query.
IN_FILTER_CHUNK = 1000


@frappe.whitelist(methods=["GET"])
def get_summary(from_date: str | None = None, to_date: str | None = None) -> dict:
	"""KPI tiles. A tile is None when the user cannot read its doctype."""
	check_read(JOB_APPLICANT)
	period = Period.from_args(from_date, to_date)
	previous = period.previous
	summary = {
		"applications": _metric(_count_applications(period), _count_applications(previous)),
		"open_jobs": None,
		"hires": None,
		"avg_time_to_hire": None,
		"offer_acceptance_rate": None,
	}

	if frappe.has_permission(JOB_OPENING, "read"):
		summary["open_jobs"] = _metric(_count_open_jobs(period.end), _count_open_jobs(previous.end))

	if frappe.has_permission(EMPLOYEE, "read"):
		hires, previous_hires = _get_hires(period), _get_hires(previous)
		summary["hires"] = _metric(len(hires), len(previous_hires))
		summary["avg_time_to_hire"] = _metric(_average_days(hires), _average_days(previous_hires))

	if frappe.has_permission(JOB_OFFER, "read"):
		summary["offer_acceptance_rate"] = _metric(_acceptance_rate(period), _acceptance_rate(previous))

	return summary


@frappe.whitelist(methods=["GET"])
def get_applications(from_date: str | None = None, to_date: str | None = None) -> dict:
	"""Applications per week (short periods) or per month."""
	check_read(JOB_APPLICANT)
	period = Period.from_args(from_date, to_date)
	grain = "week" if period.days <= WEEK_GRAIN_MAX_DAYS else "month"
	previous_period = period.previous
	counts, previous = Counter(), 0
	for row in _applications_per_day(Period(previous_period.start, period.end)):
		day = getdate(row.day)
		if day < period.start:
			previous += cint(row.count)
		else:
			counts[bucket(day, period, grain)] += cint(row.count)
	rows = [{"period": str(start), "count": counts[start]} for start in buckets(period, grain)]
	return {
		"grain": grain,
		"total": sum(row["count"] for row in rows),
		"previous": previous,
		"rows": rows,
	}


@frappe.whitelist(methods=["GET"])
def get_funnel(from_date: str | None = None, to_date: str | None = None) -> list[dict]:
	"""Of the candidates who applied in the period, how many reached each step: Applied,
	each step of the Recruitment Funnel in its order, and Joined. See `_stage_funnel`.

	Empty when the Recruitment Funnel has no steps: the page then asks for them in Settings.
	"""
	check_read(JOB_APPLICANT, EMPLOYEE)
	period = Period.from_args(from_date, to_date)
	steps = funnel_steps()
	if not steps:
		return []
	return _stage_funnel(period, steps)


@frappe.whitelist(methods=["GET"])
def get_applicant_sources(from_date: str | None = None, to_date: str | None = None) -> dict:
	"""Applicants per source. Each applicant counts once, see `_source_key`."""
	check_read(JOB_APPLICANT)
	period = Period.from_args(from_date, to_date)
	counts = _count_by_source([period.datetime_filter("creation")])
	rows = [
		{"source": source, "kind": kind, "count": n}
		for (source, kind), n in sorted(counts.items(), key=lambda item: -item[1])
	]
	return {"total": sum(counts.values()), "rows": rows}


@frappe.whitelist(methods=["GET"])
def get_hire_sources(from_date: str | None = None, to_date: str | None = None) -> dict:
	"""Hires and applicants per source, for the share and the hire rate.

	- `hires`: candidates who joined in the period, for the share of hires. See `_get_hires`.
	- `applicants`: applications created in the period.
	- `hired_applicants`: of those applicants, how many have joined.
	  The hire rate is `hired_applicants / applicants`, one cohort, so it cannot pass 100%.

	Each applicant counts in one source, see `_source_key`. Sources with applicants
	and no hires are included, so the page can compare
	a source's share of applicants with its share of hires.
	"""
	check_read(JOB_APPLICANT, EMPLOYEE)
	period = Period.from_args(from_date, to_date)
	hires = Counter(hire.source for hire in _get_hires(period))
	applicants = _count_by_source([period.datetime_filter("creation")])
	hired = _applied_in(period, _joined_since(period), fields=["name", "source", "custom_nh_utm_source"])
	hired_applicants = Counter(_source_key(row.source, row.custom_nh_utm_source) for row in hired.values())
	rows = [
		{
			"source": source[0],
			"kind": source[1],
			"hires": hires.get(source, 0),
			"applicants": applicants.get(source, 0),
			"hired_applicants": hired_applicants.get(source, 0),
		}
		for source in set(hires) | set(applicants)
	]
	rows.sort(key=lambda row: (-row["hires"], -row["applicants"]))
	return {"total": sum(hires.values()), "applicants": sum(applicants.values()), "rows": rows}


@frappe.whitelist(methods=["GET"])
def get_hires_by_department(from_date: str | None = None, to_date: str | None = None) -> dict:
	"""Hires per department, ordered by the open positions each department still has.

	At most MAX_DEPARTMENT_ROWS rows. Past that, the rest and the hires with no
	department go into one row with `others` set.
	"""
	check_read(JOB_APPLICANT, EMPLOYEE, JOB_OPENING)
	period = Period.from_args(from_date, to_date)
	hires = _get_hires(period)
	departments = _job_departments({hire.job_opening for hire in hires})
	counts = Counter(departments.get(hire.job_opening) for hire in hires)
	openings = _open_positions()

	named = sorted(
		(department for department in counts if department),
		key=lambda department: (-openings.get(department, 0), -counts[department]),
	)
	# "Not set" counts as a row of its own, shown as Others.
	groups = len(named) + (None in counts)
	kept = named[: MAX_DEPARTMENT_ROWS - 1] if groups > MAX_DEPARTMENT_ROWS else named

	rows = [
		{"department": name, "hires": counts[name], "open_positions": openings.get(name, 0), "others": False}
		for name in kept
	]
	rest = [department for department in counts if department not in kept]
	if rest:
		rows.append(
			{
				"department": None,
				"hires": sum(counts[department] for department in rest),
				"open_positions": sum(openings.get(department, 0) for department in rest),
				"others": True,
			}
		)
	return {"total": len(hires), "rows": rows}


@frappe.whitelist(methods=["GET"])
def get_hiring_plan(from_date: str | None = None, to_date: str | None = None) -> dict:
	"""Planned hires from the Staffing Plans against actual hires, per month.

	A Staffing Plan gives the vacancies of each designation for its whole period
	(From Date to To Date). The plan of a month is each overlapping plan's vacancies
	split evenly over the plan's months. Actual: candidates who joined in the month.
	"""
	check_read(JOB_APPLICANT, EMPLOYEE, JOB_OPENING)
	period = Period.from_args(from_date, to_date)
	months = buckets(period, "month")
	planned = Counter()
	# A user who cannot read Staffing Plan sees the actual hires only.
	plans = _staffing_plans(period) if frappe.has_permission(STAFFING_PLAN, "read") else []
	for plan in plans:
		plan_months = buckets(Period(getdate(plan.from_date), getdate(plan.to_date)), "month")
		share = plan.vacancies / len(plan_months)
		for month in plan_months:
			if month in months:
				planned[month] += share
	actual = Counter(bucket(hire.joined_on, period, "month") for hire in _get_hires(period))

	rows = [
		{"month": str(start), "planned": round(planned[start], 1), "actual": actual[start]}
		for start in months
	]
	return {
		"planned": round(sum(planned.values()), 1),
		"actual": sum(actual.values()),
		"rows": rows,
	}


@frappe.whitelist(methods=["GET"])
def get_time_to_hire(from_date: str | None = None, to_date: str | None = None) -> dict:
	"""Average days to hire per department, and the open positions each department still has."""
	check_read(JOB_APPLICANT, EMPLOYEE, JOB_OPENING)
	period = Period.from_args(from_date, to_date)
	hires = _get_hires(period)
	departments = _job_departments({hire.job_opening for hire in hires})
	days_by_department = defaultdict(list)
	for hire in hires:
		days_by_department[departments.get(hire.job_opening)].append(hire.days)

	open_positions = _open_positions()

	rows = [
		{
			"department": department,
			"hires": len(days_by_department.get(department, [])),
			"open_positions": open_positions.get(department, 0),
			"avg_days": _mean(days_by_department.get(department, [])),
		}
		for department in set(days_by_department) | set(open_positions)
	]
	rows.sort(key=lambda row: (-row["hires"], -row["open_positions"]))
	return {
		"avg_days": _average_days(hires),
		"previous_avg_days": _average_days(_get_hires(period.previous)),
		"total_days": sum(hire.days for hire in hires),
		"hires": len(hires),
		"rows": rows,
	}


@frappe.whitelist(methods=["GET"])
def get_job_pipeline(
	search: str | None = None, department: str | None = None, limit: int = 5, offset: int = 0
) -> dict:
	"""Open jobs with how many candidates applied, are active, are in each stage now and were hired.

	`stages` lists every Interview Stage in the order they were added, so the page can offer them all
	as columns. A stage count is the candidates still in the process (not Accepted or
	Rejected) whose current stage it is.
	"""
	check_read(JOB_APPLICANT, JOB_OPENING)
	jobs, total = _open_jobs_page(
		search,
		department,
		["name", "job_title", "department", "location", "custom_nh_work_mode", "vacancies"],
		limit,
		offset,
		newest_first=True,
	)
	names = [job.name for job in jobs]
	statuses = applicant_statuses(names)
	in_stage = _current_stages(names)

	rows = []
	closed = closed_statuses()
	for job in jobs:
		counts = statuses.get(job.name, Counter())
		rows.append(
			{
				"name": job.name,
				"title": job.job_title,
				"department": job.department,
				"location": job.location,
				"work_mode": job.custom_nh_work_mode or None,
				"vacancies": cint(job.vacancies),
				"applied": sum(counts.values()),
				"active": sum(n for status, n in counts.items() if status not in closed),
				"hired": counts.get(JOB_APPLICANT_HIRED, 0),
				"stages": dict(in_stage.get(job.name, {})),
			}
		)

	return {
		"total": total,
		"stages": ordered_stages(),
		"rows": rows,
		"departments": _open_job_departments(),
	}


def _stage_funnel(period: Period, steps: list[dict]) -> list[dict]:
	"""Applied, then each funnel step, then Joined, for the candidates who applied in the period.

	A candidate reaches a step when they enter one of its stages: a Stage Log row, or
	their current stage for candidates who have no log yet. A candidate counts in every
	step up to the furthest one they reached, so the funnel never grows.
	"""
	stage_step = {}
	for position, step in enumerate(steps):
		for stage in step["stages"]:
			stage_step.setdefault(stage, position)
	stages = list(stage_step)
	since = [["changed_on", ">=", f"{period.start} 00:00:00"]]
	reached = defaultdict(lambda: -1)
	# Without read on Stage Log, a candidate counts only by their current stage.
	if stages and frappe.has_permission(STAGE_LOG, "read"):
		for row in frappe.get_list(
			STAGE_LOG,
			fields=["applicant", "to_stage"],
			filters=[*since, ["to_stage", "in", stages]],
			order_by=None,
		):
			reached[row.applicant] = max(reached[row.applicant], stage_step[row.to_stage])
	if stages:
		for row in frappe.get_list(
			JOB_APPLICANT,
			fields=["name", "custom_nh_stage"],
			filters=[period.datetime_filter("creation"), ["custom_nh_stage", "in", stages]],
			order_by=None,
		):
			reached[row.name] = max(reached[row.name], stage_step[row.custom_nh_stage])
	cohort = _applied_in(period, set(reached))
	furthest = [index for applicant, index in reached.items() if applicant in cohort]

	joined = len(_applied_in(period, _joined_since(period)))

	return [
		{"key": "applied", "label": _("Applied"), "count": _count_applications(period)},
		*[
			{
				"key": f"step:{step['step_name']}",
				"label": step["step_name"],
				"count": sum(1 for index in furthest if index >= position),
			}
			for position, step in enumerate(steps)
		],
		{"key": "joined", "label": _("Joined"), "count": joined},
	]


def _source_key(source: str | None, utm_source: str | None) -> tuple[str | None, str | None]:
	"""The one source an applicant counts in: their `source` when set (an employee
	referral sets it to Employee Referral), otherwise their UTM source, lowercased and
	tagged "campaign", otherwise not set."""
	if source:
		return (source, None)
	utm = (utm_source or "").strip().lower()
	return (utm, "campaign") if utm else (None, None)


def _count_by_source(filters: list) -> Counter:
	counts = Counter()
	for row in frappe.get_list(
		JOB_APPLICANT,
		fields=["source", "custom_nh_utm_source", COUNT],
		filters=filters,
		group_by="source, custom_nh_utm_source",
		order_by=None,
	):
		counts[_source_key(row.source, row.custom_nh_utm_source)] += cint(row.count)
	return counts


def _staffing_plans(period: Period) -> list[frappe._dict]:
	"""Submitted Staffing Plans that overlap the period, with their vacancies. HRMS treats
	only a submitted plan as active (job openings link to it and check its vacancies), so a
	draft is not a plan yet."""
	plans = frappe.get_list(
		STAFFING_PLAN,
		fields=["name", "from_date", "to_date"],
		filters=[
			["from_date", "<=", period.end],
			["to_date", ">=", period.start],
			SUBMITTED,
		],
		order_by=None,
	)
	if not plans:
		return []
	vacancies = Counter()
	for row in frappe.get_list(
		STAFFING_PLAN_DETAIL,
		fields=["parent", "vacancies"],
		filters=[["parent", "in", [plan.name for plan in plans]]],
		parent_doctype=STAFFING_PLAN,
		order_by=None,
	):
		vacancies[row.parent] += cint(row.vacancies)
	return [
		frappe._dict(plan, vacancies=vacancies[plan.name])
		for plan in plans
		if vacancies[plan.name] and plan.from_date and plan.to_date
	]


def _get_hires(period: Period) -> list[frappe._dict]:
	"""Candidates who joined in the period, with the application behind each one.

	A candidate joins when an Employee links to their Job Applicant (`job_applicant`,
	an HRMS field), on the Employee's `date_of_joining`. Saving that Employee also sets
	the applicant and their offer to Accepted.
	"""
	employees = frappe.get_list(
		EMPLOYEE,
		fields=["job_applicant", "date_of_joining"],
		filters=[["job_applicant", "is", "set"], period.date_filter("date_of_joining")],
		order_by=None,
	)
	applicants = (
		{
			row.name: row
			for row in frappe.get_list(
				JOB_APPLICANT,
				fields=["name", "creation", "source", "custom_nh_utm_source", "job_title"],
				filters=[["name", "in", list({employee.job_applicant for employee in employees})]],
				order_by=None,
			)
		}
		if employees
		else {}
	)

	hires = []
	for employee in employees:
		applicant = applicants.get(employee.job_applicant)
		if not applicant:
			# The user cannot read this application.
			continue
		joined_on, applied_on = getdate(employee.date_of_joining), getdate(applicant.creation)
		hires.append(
			frappe._dict(
				joined_on=joined_on,
				source=_source_key(applicant.source, applicant.custom_nh_utm_source),
				job_opening=applicant.job_title,
				days=max((joined_on - applied_on).days, 0),
			)
		)
	return hires


def _joined_since(period: Period) -> set[str]:
	"""The applicants who joined from the period start up to today. A cohort step keeps
	the ones who applied in the period, so a late joiner still counts for the period. A
	joining date still to come is not a hire yet."""
	return set(
		frappe.get_list(
			EMPLOYEE,
			filters=[
				["job_applicant", "is", "set"],
				["date_of_joining", "between", [period.start, today()]],
			],
			pluck="job_applicant",
			order_by=None,
		)
	)


def _applications_per_day(period: Period) -> list[frappe._dict]:
	"""Applications per day in the period, in one grouped query.

	`frappe.get_list` cannot group by an expression such as DATE(creation), so this
	uses the query builder. It starts from `frappe.qb.get_query(..., ignore_permissions=False)`,
	which adds the same role, user permission and permission query conditions as
	`frappe.get_list`. One scan replaces a COUNT per week or month: with user
	permissions the database cannot use the creation index, so each COUNT was a scan.
	"""
	applicant = frappe.qb.DocType(JOB_APPLICANT)
	day = fn.Date(applicant.creation)
	query = frappe.qb.get_query(
		JOB_APPLICANT,
		fields=[COUNT],
		filters=[period.datetime_filter("creation")],
		ignore_permissions=False,
	)
	return query.select(day.as_("day")).groupby(day).run(as_dict=True)


def _count_applications(period: Period) -> int:
	return count(JOB_APPLICANT, [period.datetime_filter("creation")])


def _count_open_jobs(day: date) -> int:
	"""Jobs posted on or before the day and not yet closed on it."""
	return sum(
		count(JOB_OPENING, filters, or_filters=[["status", "=", JOB_OPENING_OPEN], ["closed_on", ">", day]])
		for filters in posted_filters("<=", f"{day} 23:59:59.999999")
	)


def _acceptance_rate(period: Period) -> float | None:
	"""Accepted offers as a share of the offers that got an answer."""
	counts = count_by(
		JOB_OFFER,
		"status",
		[
			["status", "in", [JOB_OFFER_ACCEPTED, JOB_OFFER_REJECTED]],
			period.date_filter("offer_date"),
			SUBMITTED,
		],
	)
	answered = sum(counts.values())
	return round(100 * counts.get(JOB_OFFER_ACCEPTED, 0) / answered, 1) if answered else None


def _current_stages(job_names: list[str]) -> dict[str, Counter]:
	"""Per job, the active candidates in each stage, in one grouped query."""
	stages = defaultdict(Counter)
	if not job_names:
		return stages
	for row in frappe.get_list(
		JOB_APPLICANT,
		fields=["job_title", "custom_nh_stage", COUNT],
		filters=[
			["job_title", "in", job_names],
			["custom_nh_stage", "is", "set"],
			["status", "not in", closed_statuses()],
		],
		group_by="job_title, custom_nh_stage",
		order_by=None,
	):
		stages[row.job_title][row.custom_nh_stage] = cint(row.count)
	return stages


def _job_departments(job_names: set[str | None]) -> dict[str, str | None]:
	names = [name for name in job_names if name]
	if not names:
		return {}
	return {
		row.name: row.department or None
		for row in frappe.get_list(
			JOB_OPENING, fields=["name", "department"], filters=[["name", "in", names]], order_by=None
		)
	}


def _open_positions() -> Counter:
	"""Vacancies of the open jobs posted by now, per department. A job posted in the
	future is not an open position yet."""
	positions = Counter()
	for filters in posted_filters("<=", now_datetime()):
		for job in frappe.get_list(
			JOB_OPENING,
			fields=["department", "vacancies"],
			filters=[["status", "=", JOB_OPENING_OPEN], *filters],
			order_by=None,
		):
			if cint(job.vacancies):
				positions[job.department or None] += cint(job.vacancies)
	return positions


def _open_jobs_page(
	search: str | None,
	department: str | None,
	fields: list[str],
	limit,
	offset,
	newest_first: bool = False,
) -> tuple[list[frappe._dict], int]:
	"""One page of matching open jobs, sorted by posted date (Posted On, or the created
	date when it is empty), and the number of matching jobs.

	A list query sorts by plain columns only, so the jobs are read as two groups that
	each sort by one column: with a Posted On (by `posted_on`) and without (by
	`creation`). The first `offset + limit` jobs overall are among the first
	`offset + limit` of each group, so each query reads at most that many rows. The
	two sorted lists are merged and the page is cut from the result.
	"""
	start, size = max(cint(offset), 0), page_size(limit)
	direction = "desc" if newest_first else "asc"
	base = _open_job_filters(search, department)
	groups = (
		([["posted_on", "is", "set"]], f"posted_on {direction}, name {direction}"),
		([["posted_on", "is", "not set"]], f"creation {direction}, name {direction}"),
	)
	jobs, total = [], 0
	for extra, order_by in groups:
		filters = [*base, *extra]
		jobs += frappe.get_list(
			JOB_OPENING,
			fields=[*fields, "posted_on", "creation"],
			filters=filters,
			order_by=order_by,
			limit=start + size,
		)
		total += count(JOB_OPENING, filters)
	jobs.sort(key=lambda job: (posted_on(job), job.name), reverse=newest_first)
	return jobs[start : start + size], total


def _applied_in(period: Period, names: set[str], fields: list[str] | None = None) -> dict:
	"""Of these applicants, the ones created in the period, by name. Read in chunks of
	IN_FILTER_CHUNK names, so the cost follows the names passed in."""
	names = sorted(name for name in names if name)
	found = {}
	for start in range(0, len(names), IN_FILTER_CHUNK):
		for row in frappe.get_list(
			JOB_APPLICANT,
			fields=fields or ["name"],
			filters=[
				["name", "in", names[start : start + IN_FILTER_CHUNK]],
				period.datetime_filter("creation"),
			],
			order_by=None,
		):
			found[row.name] = row
	return found


def _open_job_filters(search: str | None, department: str | None) -> list:
	filters = [["status", "=", JOB_OPENING_OPEN]]
	if search and search.strip():
		filters.append(["job_title", "like", f"%{search.strip()}%"])
	if department:
		filters.append(["department", "=", department])
	return filters


def _open_job_departments() -> list[str]:
	"""Departments that have an open job, for the table filters."""
	return sorted(
		name
		for name in frappe.get_list(
			JOB_OPENING,
			filters=[["status", "=", JOB_OPENING_OPEN], ["department", "is", "set"]],
			pluck="department",
			distinct=True,
			order_by=None,
		)
		if name
	)


def _metric(value, previous) -> dict:
	return {"value": value, "previous": previous}


def _average_days(hires: list[frappe._dict]) -> float | None:
	return _mean([hire.days for hire in hires])


def _mean(values: list[int]) -> float | None:
	return round(sum(values) / len(values), 1) if values else None
