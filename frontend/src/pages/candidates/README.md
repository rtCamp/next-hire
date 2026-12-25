# Candidates page

Route `/candidates`. The candidates of open jobs, as a list or a board. Rules for every page are in [docs/architecture.md](../../../../docs/architecture.md) and [docs/frontend.md](../../../../docs/frontend.md).

## What it shows

- List and Board views (`?view=board`). The board has one column per Job Applicant status, Rejected last.
- Header: the job or "All Candidates", with the active count and each Closed status count.
- Toolbar: search, job menu (All open jobs, All jobs, or one job), Overdue, Filter, Sort, Columns and Export.
- Top matches strip (`components/TopMatches.vue`): the four best-scored active candidates of a job, shown while scoring with AI is on.
- A row or card opens the Candidate page (`/candidates/:name`).
- Bulk bar (list view): edit stage or status, reject, schedule interviews, delete. At most 200 candidates at a time.
- Saved layouts (`components/LayoutMenu.vue`, `next_hire/api/layouts.py`) store the filters, view, sort and columns.

All filters, the view, sort and columns stay in the URL ([docs/frontend.md](../../../../docs/frontend.md#page-state-in-the-url)). The Job page's Candidates tab uses the same list and board components.

```mermaid
flowchart LR
  Page[Candidates page] -->|rows| GC[get_candidates]
  Page -->|after rows| GCC[get_candidates_count]
  Page -->|counts| GS[get_stages]
  Page -->|drag card| SV[frappe.client.set_value status]
  Page -->|bulk| BU[bulk_update / bulk_schedule / reject]
  GC --> JA[(Job Applicant)]
  SV --> JA
  BU --> JA
```

## Endpoints

All in `next_hire.api.candidates`, unless named.

- `GET get_candidates(job, status, search, conditions, sort, order, limit, offset, overdue, all_jobs)`: one page, with `has_more` and no total. The board calls it once per column.
- `GET get_candidates_count`: the count for the same filters, after the rows load.
- `GET get_stages`: the count per status, and the Closed status counts.
- `GET get_job_options`: the job menu. A short list, open jobs first, and a server search for the rest.
- `GET get_candidate_names`: the names of one page of the list, for Previous and Next on the Candidate page.
- `GET get_top_matches(job)`: the Top matches strip.
- `POST get_bulk_options`, `bulk_update`, `bulk_schedule`: bulk edit and bulk schedule.
- `GET get_rejection_options`, `POST reject`: the Reject dialog, for one or many candidates.
- `GET search_candidates`: the candidate picker used in other pages.
- `next_hire.api.exports` (`get_export_fields`, `export_list`, `get_export`): Export.

## Calculations

- Scope: without a job, candidates of open jobs. With All jobs, closed jobs too. A search looks through every job.
- Active: every status except the Closed statuses of Next Hire Settings.
- Overdue: in the stage (`custom_nh_stage_since`) longer than the stage's time limit on the job.
- Owner: the first user in the standard `_assign` column.
- Next step: feedback pending for a held interview, else the next interview, else an offer waiting for a reply.
- Match score: `custom_nh_match_score`. A score counts only when `custom_nh_match_details` is set, because a Percent field stores no score as 0.

## Rules

- Every endpoint checks read on Job Applicant.
- `get_job_options` and `get_top_matches` also need read on Job Opening. Without it the job menu offers only open or all jobs, Top matches is off, the Job filter is hidden and the job is plain text. Job titles are read on the server.
- Only users with write on Job Applicant can move cards. A move is optimistic and rolls back on error. A move to Rejected opens the Reject dialog first.
- Search matches name or email as typed: `%` and `_` are plain characters.
- Menus and filters show no counts: counting on every open is too slow.
- Export downloads up to 200 rows at once. A longer list (at most 50,000 rows) is written in the background and kept for 2 hours.
- Delete removes the candidate's Stage and Status Logs (`next_hire.doc_events.job_applicant.on_trash`). A candidate with an Interview, a Job Offer or an Employee Referral is kept.
- See [docs/performance.md](../../../../docs/performance.md) for paging and counts.
