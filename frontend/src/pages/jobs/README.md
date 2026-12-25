# Jobs page

Route `/jobs`. A paged list of Job Openings with their candidate numbers. Rules for every page are in [docs/architecture.md](../../../../docs/architecture.md) and [docs/frontend.md](../../../../docs/frontend.md).

## What it shows

- Header: the job totals, then search, department and designation pickers, the status menu (All, Open, Closed), Filter, Sort, Columns and Export.
- Columns: Job Title, Status, Priority, Openings, Applicant status, New, Days open, Hiring team, Last activity.
- A row opens the Job page (`/jobs/:name`).
- Bulk bar (`components/SelectionBar.vue`): Open, Close (with Undo) and Delete.
- Saved layouts (`components/LayoutMenu.vue`, `next_hire/api/layouts.py`) store the filters, sort and columns.

A job's state is its Job Opening status: Open or Closed, and Draft or Approved while job approval is on. All filters, sort and columns stay in the URL ([docs/frontend.md](../../../../docs/frontend.md#page-state-in-the-url)).

## Endpoints

All in `next_hire.api.jobs`.

- `GET get_jobs(state, search, department, designation, conditions, sort, order, limit, offset)`: one page of jobs with `has_more` and no total.
- `GET get_jobs_count`: the count for the same filters, after the rows load.
- `GET get_summary`: jobs per state and openings of open jobs. Reads Job Opening only.
- `GET get_candidate_totals`: filled and active applicants of open jobs. Loads after the list.
- `POST set_state(names, state)`: opens or closes up to 100 jobs.

## Calculations

- Openings: `vacancies`.
- Filled: applicants with status Accepted.
- Applicant status: applicants per status, except the Closed statuses of Next Hire Settings.
- New: applicants created within `fresh_days` working days (Next Hire Settings).
- Days open: from `custom_nh_opened_on` (set each time the job opens) to today, or to `closed_on` for a closed job. Draft and Approved jobs are not open: 0
- Last activity: the later of the job's last change and its newest application.
- Hiring team: the hiring managers, then each stage's team members, each once.

## Rules

- With job approval on, bulk Open makes a Closed job Draft, and only an approver opens an Approved job.
- Read endpoints check read on Job Opening. Candidate numbers are `null` when the user cannot read Job Applicant, Interview or Job Offer.
- Stage teams are on permission level 1 and are left out for users who cannot read that level.
- `set_state` saves each job as a document, so write permission, validation and hooks apply per job.
- Candidate numbers are read only for the jobs on the page, in grouped queries. Every sort ends on `name`, so pages never repeat a job. See [docs/performance.md](../../../../docs/performance.md).
- Delete keeps a job that has candidates or a staffing plan row.
