"""Staffing Plans page endpoints: one page of plans, and their count.

A plan is the stock HRMS Staffing Plan: a company's planned hires per designation for
a period. Its form and Submit and Cancel come from `next_hire.api.records`.
"""

from collections import defaultdict

import frappe
from frappe import _
from frappe.utils import cint, flt

from next_hire.utils import (
	MAX_LIST_ROWS,
	check_read,
	field_filters,
	like_pattern,
	list_count,
	number_format,
	page_size,
	paged,
)
from next_hire.utils.constants import (
	DOCSTATUS_CANCELLED,
	DOCSTATUS_SUBMITTED,
	JOB_OPENING,
	STAFFING_PLAN,
	STAFFING_PLAN_DETAIL,
)

# The states of the status menu, by docstatus.
STATES = ("draft", "submitted", "cancelled")
DOCSTATUS = {"draft": 0, "submitted": DOCSTATUS_SUBMITTED, "cancelled": DOCSTATUS_CANCELLED}
FIELDS = [
	"name",
	"company",
	"department",
	"from_date",
	"to_date",
	"total_estimated_budget",
	"docstatus",
	"modified",
]


@frappe.whitelist(methods=["GET"])
def get_plans(
	state: str | None = None,
	search: str | None = None,
	conditions: str | list | None = None,
	limit: int = 20,
	offset: int = 0,
) -> dict:
	"""One page of staffing plans, latest period first, with their planned positions and
	the job openings that follow each plan. `conditions` are the Filter menu's rows,
	as in Desk."""
	check_read(STAFFING_PLAN)
	limit = page_size(limit, MAX_LIST_ROWS)
	rows = frappe.get_list(
		STAFFING_PLAN,
		fields=FIELDS,
		filters=_filters(state, conditions),
		or_filters=_search(search),
		order_by="to_date desc, name desc",
		start=max(cint(offset), 0),
		limit=limit + 1,
	)
	page = paged(rows, limit)
	return {**page, "rows": _rows(page["rows"])}


@frappe.whitelist(methods=["GET"])
def get_plans_count(
	state: str | None = None,
	search: str | None = None,
	conditions: str | list | None = None,
	exact: bool = False,
) -> dict:
	"""The number of plans `get_plans` lists with the same filters. See `list_count`."""
	check_read(STAFFING_PLAN)
	return list_count(STAFFING_PLAN, _filters(state, conditions), or_filters=_search(search), exact=exact)


def _filters(state: str | None, conditions: str | list | None = None) -> list:
	if state and state not in STATES:
		frappe.throw(_("Unknown state: {0}").format(state))
	filters = [["docstatus", "=", DOCSTATUS[state]]] if state else []
	rows = frappe.parse_json(conditions) if isinstance(conditions, str) else conditions
	return filters + field_filters(STAFFING_PLAN, rows)


def _search(search: str | None) -> list | None:
	if not search or not search.strip():
		return None
	pattern = like_pattern(search.strip())
	return [["name", "like", pattern], ["department", "like", pattern]]


def _rows(plans: list[frappe._dict]) -> list[dict]:
	names = [plan.name for plan in plans]
	positions, designations = defaultdict(int), defaultdict(list)
	if names:
		# The rows are part of each plan the user can read.
		for row in frappe.get_all(
			STAFFING_PLAN_DETAIL,
			fields=["parent", "designation", "vacancies"],
			filters={"parent": ["in", names], "parenttype": STAFFING_PLAN},
			order_by="idx asc",
		):
			positions[row.parent] += cint(row.vacancies)
			designations[row.parent].append(row.designation)
	jobs = defaultdict(int)
	if names and frappe.has_permission(JOB_OPENING, "read"):
		for row in frappe.get_list(
			JOB_OPENING,
			fields=["staffing_plan", {"COUNT": "*", "as": "count"}],
			filters=[["staffing_plan", "in", names]],
			group_by="staffing_plan",
			order_by=None,
		):
			jobs[row.staffing_plan] = cint(row.count)
	currency = {}
	for company in {plan.company for plan in plans if plan.company}:
		currency[company] = frappe.get_cached_value("Company", company, "default_currency")
	formats = {code: number_format(code) for code in {*currency.values(), None}}
	return [
		{
			"name": plan.name,
			"company": plan.company,
			"department": plan.department,
			"from_date": plan.from_date,
			"to_date": plan.to_date,
			"budget": flt(plan.total_estimated_budget),
			"currency": currency.get(plan.company),
			"number_format": formats[currency.get(plan.company)],
			"positions": positions[plan.name],
			"designations": designations[plan.name],
			"jobs": jobs[plan.name] if frappe.has_permission(JOB_OPENING, "read") else None,
			"state": next(state for state, value in DOCSTATUS.items() if value == plan.docstatus),
			"modified": plan.modified,
		}
		for plan in plans
	]
