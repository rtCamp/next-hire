# Time to hire page

Route `/time-to-hire`, under Analytics. It shows how long it takes to go from application to hire. Rules for every page are in [docs/architecture.md](../../../../docs/architecture.md) and [docs/frontend.md](../../../../docs/frontend.md).

## What it shows

- Tiles: average and median time to hire, average time to fill, offer acceptance, hires in the period.
- Weekly trend of the average and median over the last 13 weeks, with the target line.
- Where the time goes: the average days per Recruitment Funnel step, then "Offer and joining".
- Time to hire by department against the target. Export downloads this table.
- The 5 open jobs that are open longest.

The header (`components/analytics/AnalyticsHeader.vue`) is shared by the three Analytics pages. It holds the period, department and hiring manager filters, which stay in the URL.

## Endpoint

- `GET next_hire.api.analytics.get_time_to_hire(from_date, to_date, department, hiring_manager)`: the whole page in one answer.

## Calculations

- Time to hire: days from the application to the Employee's date of joining.
- Time to fill: days from the date the job last opened (Opened On) to joining. For a candidate who applied before the job was reopened, from its posted date.
- Where the time goes: each step's days are averaged over the hires that have stage moves. Hires without moves (for example, hired before Next Hire was installed) are left out.
- Offer acceptance: accepted offers out of the offers answered in the period.
- A step's target is the sum of the average time limits of its stages.
- Targets: 30 days to hire, 45 days open (`TIME_TO_HIRE_TARGET_DAYS`, `TIME_TO_FILL_TARGET_DAYS` in `next_hire.utils.constants`).

## Rules

- The endpoint reads with the user's permissions.
- The server caches the result for 10 minutes per user and filters.
- The "?" tips (`components/InfoTip.vue`) explain each number. Update them when a calculation in `api/analytics.py` changes.
