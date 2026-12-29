# Dashboard page

Route `/dashboard`. Hiring numbers for a date range: KPI tiles and one card per report. Rules for every page are in [docs/architecture.md](../../../../docs/architecture.md) and [docs/frontend.md](../../../../docs/frontend.md).

## What it shows

KPI tiles, Total applications, Recruitment funnel, Applicants by source, Sources of hire, Hires by department, Hiring plan vs actual, Average time to hire by department and the Job pipeline table.

Each card is a component in `components/`. It calls its own endpoint, and loads, fails and refreshes on its own.

```mermaid
flowchart LR
  Card[Dashboard card] -->|useDashboardCall| API[next_hire.api.dashboard]
  API -->|frappe.get_list / qb.get_query| DT[(Job Applicant, Job Opening, Employee, Interview, Job Offer, Staffing Plan, Stage Log)]
```

## Endpoints

All `GET` in `next_hire.api.dashboard`. Period cards take `from_date` and `to_date`.

- `get_summary`: the KPI tiles.
- `get_applications`: applications per day, week or month.
- `get_funnel`: the recruitment funnel.
- `get_applicant_sources`: applicants by source.
- `get_hire_sources`: hires and hire rate by source.
- `get_hires_by_department`: hires and open positions by department.
- `get_hiring_plan`: planned hires against actual hires per month.
- `get_time_to_hire`: average time to hire by department.
- `get_job_pipeline(search, department, limit, offset)`: open jobs with their candidates per stage. It ignores the date range.

## Calculations

- Hire: an Employee whose `job_applicant` links to the applicant, dated by `date_of_joining`. A joining date in the future is not a hire yet.
- Time to hire: days from the applicant's `creation` to `date_of_joining`.
- Posted date: `posted_on`, else `creation` (`posted_filters` in `next_hire.utils`).
- Funnel: the applicants created in the period. Steps are Applied, each Recruitment Funnel step in order, and Joined. A candidate counts in every step up to the furthest one reached (Stage Log or current stage).
- Source: `source`, else `custom_nh_utm_source` tagged "campaign", else "Not set".
- Hire rate: of the applicants from a source created in the period, the share who joined.
- Hiring plan: the `vacancies` of submitted Staffing Plans that overlap the period, split evenly over the plan's months.
- Hires by department: at most 7 rows; the rest go into "Others".
- Active candidate: every status except the Closed statuses of Next Hire Settings.
- Change figures compare with the period of the same length just before.

## Rules

- HR staff only: the route has `hrOnly` and every endpoint uses `requires_hr_staff`.
- Each endpoint checks read on the doctypes it counts. A tile is `null` when the user cannot read its doctype.
- Read through `frappe.get_list`, or `frappe.qb.get_query(..., ignore_permissions=False)` when `get_list` cannot express the query. Never use `frappe.get_all` or `frappe.qb.from_`: they skip permissions.
- Never read every applicant in a range. Group in SQL and keep every list bounded ([docs/performance.md](../../../../docs/performance.md)).
- The range is at most 366 days. The job table takes at most 100 rows per page.
- Put `v-if` on a card, not inside it, so a card the user cannot read makes no request.
- The charts are HTML and SVG with frappe-ui color tokens, not a chart library. `index.vue` imports `frappe-ui/charts` only for the `--chart-*` tokens.
- The answer cache (`useCachedCall` in `src/data/call.ts`) is in memory only, because it holds HR numbers.
