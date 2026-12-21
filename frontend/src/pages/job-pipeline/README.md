# Job pipeline page

Route `/job-pipeline`, under Analytics. It shows how candidates move through every open job. Rules for every page are in [docs/architecture.md](../../../../docs/architecture.md) and [docs/frontend.md](../../../../docs/frontend.md).

## What it shows

- Tiles: open jobs, active candidates, average days open, overdue candidates, offers out.
- Pipeline by stage: Applied, each stage the open jobs use, then Hired, with the conversion from the step before.
- Days in stage against the stage time limit.
- Pipeline by job: one row per open job with its counts, days open and health. Export downloads this table.

The header (`components/analytics/AnalyticsHeader.vue`) is shared by the three Analytics pages. It holds the period, department and hiring manager filters, which stay in the URL.

## Endpoint

- `GET next_hire.api.analytics.get_job_pipeline(from_date, to_date, department, hiring_manager)`: the whole page in one answer.

## Calculations

- The cohort is the candidates of the matching jobs who applied in the period.
- A candidate reaches a stage when the Stage Log shows them entering it, or it is their stage now. Counts are a funnel: a later stage counts in every stage before it.
- Days in stage: from entering the stage to the next move, or to now.
- Overdue: in the stage longer than its time limit on the job.
- Offers out: submitted offers of the period. Job Offer links only the candidate, so offers match jobs through their candidates.
- Health: Stalled when candidates wait and nobody moved for 14 days; At risk when someone is overdue or the job is open past 45 days; else On track.

## Rules

- The endpoint reads with the user's permissions. A tile the user cannot read shows a dash.
- The server caches the result for 10 minutes per user and filters.
- The targets are constants in `next_hire.utils.constants` (`TIME_TO_HIRE_TARGET_DAYS`, `TIME_TO_FILL_TARGET_DAYS`).
- The "?" tips (`components/InfoTip.vue`) explain each number. Update them when a calculation in `api/analytics.py` changes.
