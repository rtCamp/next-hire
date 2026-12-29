# Job page

Route `/jobs/:name`, where `name` is the Job Opening name. Rules for every page are in [docs/architecture.md](../../../../docs/architecture.md) and [docs/frontend.md](../../../../docs/frontend.md).

## What it shows

- Header: Careers link, Edit, menu (Open, Reopen, Close, Copy referral link, Delete) and Add candidate. Close applies to any non-Closed job. Open applies to Draft, Approved or Closed jobs when approval is off; with approval on, Closed jobs can be reopened to Draft, while Draft and Approved jobs use the approval banner. Undo restores the previous state, except closing with approval on returns to Draft. Bulk Open/Close follows the same `canMove` rules
- Tabs (`?tab=`):
  - Candidates (default): summary tiles, then the job's candidates as a board or list by status. It uses the same components and endpoints as the Candidates page.
  - Hiring plan: openings and dates, role and budget, hiring team, stages and time limits, required skills.
  - Posting: the description, the assignment, the application form questions and, with job approval, the Timeline card (the latest approval round and who acts next).
  - Activity (`?activity=`): the job's creation, approval events and saved edits. Field values come from the Version rows only; an approval event shows its note ("Changed Upper Range"), not the values. The Edit form sends only the fields the user changed.
- With job approval on: an approval banner on a Draft or Approved job (waiting, sent back, approved, with Approve, Send back and Reject for approvers), and a Still needed banner on an open job after the review reminder.
- Edit opens the shared job form (`components/jobs/JobFormDialog.vue`). `?edit=<tab>` opens it on a tab.
- If a save renames the job, the page moves to the new name and keeps the query string.

## Endpoints

In `next_hire.api.jobs`, unless named.

- `GET get_job(name)`: the job fields, state, days open and `summary` numbers, and `approval` (who asked, the decision, `blockers`, `plan_check`, `review_due`; None while approval and the review reminder are off). The description is cleaned with `sanitize_html`.
- `POST decide_job(name, decision, note)`: approve, send back or reject (send back and reject need a note). `POST ask_job_approval(name)`: ask again after a send back. `POST confirm_job_needed(name)`: confirm an open job is still needed.
- `GET get_job_timeline(name)`, `GET get_job_activity(name, kind, limit)`: the Timeline card and the Activity tab. Both need write permission on the job; `get_job` returns it as `can_write`, which shows or hides them.
- `GET get_job_form`, `POST update_job`: the job form.
- `GET get_job_stages(name)`, `POST update_job_stage(name, stage, time_limit, interview_type)`: Stages and time limits.
- `GET get_job_team(name)`: hiring managers and stage panel members, with their pending feedback.
- `GET get_designation_skills`: fill required skills from the designation.
- `POST set_state(names, state)`: close or reopen.
- `next_hire.api.candidates.get_stages` and `get_candidates` with `job`: the Candidates tab.

## Calculations

- Active candidates: every status except the Closed statuses of Next Hire Settings.
- New: created within the New window of Next Hire Settings.
- Openings filled: applicants with status Accepted, out of `vacancies`.
- In interviews: applicants with a Pending or Under Review interview.
- Interviews this week: those interviews from today to 6 days ahead.
- Offers out: submitted Job Offers awaiting a response.
- Days open: as on the Jobs page.

A number is `null` when the user cannot read its doctype (Job Applicant, Interview or Job Offer).

## Adding candidates

`components/candidates/add/AddCandidateMenu.vue` and `next_hire.api.sourcing`. Every flow ends in `add_candidates`, which creates one stock Job Applicant per row. So the stage, Stage Log, stage Interview and stage emails run as for any new applicant.

```mermaid
flowchart LR
  A[Add a candidate] --> PR[parse_resume]
  U[Upload resumes] --> PR
  I[Import spreadsheet] --> RS[read_spreadsheet] --> CD[check_duplicates]
  PR --> AC[add_candidates]
  CD --> AC
  T[Talent pool] --> TP[get_talent_pool] --> AP[add_from_pool]
  AC --> JA[(Job Applicant)]
  AP --> JA
  JA --> H[doc_events.job_applicant: Stage Log, Interview, stage emails]
```

The endpoints below, except the referral ones, need create permission on Job Applicant.

- `GET get_add_context(job)`: the job's title, open state, stages and careers post. No stages for a user who cannot read permission level 1 of the job.
- `POST parse_resume`: read a resume and fill the fields, with its skills and flags.
- `POST read_spreadsheet`, `POST check_duplicates`: spreadsheet import, at most 500 rows.
- `POST add_candidates(job, rows, stage, source, owner, send_emails)`: add rows. The page sends at most 25 rows per call.
- `GET get_talent_pool`, `POST add_from_pool`: past applicants and pending referrals. Search matches the start of the name or email.
- `GET count_referral_recipients`, `POST send_referral_request`: email employees their referral link, at most 500 people.

## Rules

- `get_job` checks read on the Job Opening.
- Stages and stage teams are on permission level 1. A user who cannot read that level does not see them or the Hiring team card; one who cannot write it cannot edit them.
- A stage time limit must be a whole number of days, 1 or more. `update_job` and `update_job_stage` refuse any other value.
- A job that is not open takes no new candidates. `add_candidates` and `validate_applicant` in `next_hire.utils.pipeline` refuse them.
- A row whose email is already in the job is skipped. A failed row is reported; the others still go in.
- The job title is plain text. Tags are dropped on save (`next_hire.doc_events.job_opening.before_insert` and `validate`).
- Delete uses `frappe.client.delete`. A job with candidates is kept.
- Every save calls `refreshAll`.
