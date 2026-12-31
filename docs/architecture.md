# Architecture

Next Hire is a Frappe app on top of ERPNext and HRMS. The UI is a Vue 3 + frappe-ui app served at `/next-hire`.

```mermaid
flowchart LR
  UI[Vue app /next-hire] -->|documents and lists| STD[Frappe REST: get_list, /api/resource]
  UI -->|aggregates, actions| API[next_hire.api.*]
  API --> UTILS[next_hire.utils.*]
  HOOKS[hooks.py] --> DE[next_hire.doc_events.*]
  HOOKS --> TASKS[next_hire.tasks.*]
  DE --> UTILS
  TASKS --> UTILS
  STD --> DB[(Frappe, ERPNext, HRMS and Next Hire doctypes)]
  UTILS --> DB
```

## Backend layout

The app follows the rtCamp frappe-skeleton layout.

```
next_hire/
├── hooks.py              # app config; every path points into the folders below
├── install.py            # after_install, and the custom fields, property setters, permissions and indexes
├── migrate.py            # after_migrate
├── permissions.py        # has_permission hooks
├── query_permissions.py  # permission_query_conditions hooks
├── api/                  # whitelisted endpoints, one file per area (jobs, candidates, calendar, ...)
├── doc_events/           # one file per doctype; functions are named after the event
├── overrides/            # Override<DocType> classes (only Job Opening today)
├── tasks/                # scheduled jobs
├── utils/                # shared logic: pipeline, resume, matching, ai, email, feedback, offer, ...
│   ├── constants.py      # doctype names, routes, fixed values
│   └── integrations/     # frappe_appointment, frappe_comment_xt, Google Calendar push and invite replies
├── next_hire/doctype/    # Next Hire's own doctypes
├── patches/              # data patches
├── custom_fields.json    # custom fields on Frappe, ERPNext and HRMS doctypes
├── public/js/            # Desk form scripts
├── www/next_hire.py      # the /next-hire page: login redirect, app access check, boot data
└── tests/
```

Rules:

- Only `api/` has whitelisted methods. Each one names its HTTP methods and checks permission first. `tests/test_hooks.py` checks this.
- `doc_events/<doctype>.py` has one function per event (`validate`, `on_update`, ...). It calls the logic in `utils/`. `hooks.py` points only there.
- Scheduled jobs live in `tasks/`.
- A class override is named `Override<DocType>` and lives in `overrides/<doctype>.py`.
- Put an endpoint's own queries below it in its `api/` file. Move a helper to `utils/` only when a second file needs it.
- `www/next_hire.py` keeps its underscore and the name `get_context`. Frappe maps `/next-hire` to that file.

## Document events

```mermaid
flowchart TD
  JA[Job Applicant saved] --> V[validate: stage is one of the job's stages, plain-text name, open job]
  V --> U[on_update]
  U --> L[Status Log and Stage Log rows]
  U --> I[stage Interview created]
  U --> H[next_hire_stage_changed hook]
  U --> E[stage emails queued]
  U --> R[resume read and match queued]
  U --> C[open interviews cancelled when Rejected]
```

- Job Opening: plain-text title, unique title per company, stages from the pipeline template, required skills from the designation, staffing plan check. A change of required skills or of AI-scored fields matches its candidates again. With job approval on, it also starts as Draft, checks status moves and guarded fields, and writes the Job Approval Log.
- Job Applicant: see the diagram. After insert it also creates a draft Employee Referral for a referral.
- Job Offer: refuses a second open offer for the same job and designation.
- Interview Feedback: on submit, emails the candidate's owner when the whole panel is in.
- Employee: logs HRMS's Accepted status on hire.
- Notification Log: marks Next Hire mentions with `app = next_hire`. Every notification on a hiring record (mention, assignment, share, alert) gets a Next Hire link, which its email uses too. An interview, feedback, offer or appointment letter links to its candidate's page.
- Event: links a frappe_appointment booking to its Interview, holds unchanged Google pushes, deletes a dropped Zoom meeting.

## Background work

```mermaid
flowchart LR
  SAVE[Applicant save] --> Q[applicant_jobs: one job, steps in order]
  Q --> S1[stage emails] --> S2[resume read and skills match] --> S3[AI score on the long queue]
```

- Steps for one applicant never run side by side, so MariaDB snapshot errors do not happen.
- Scheduled jobs (`tasks/`): overdue stage reminders (daily), feedback reminders and old export cleanup (hourly), Google invite replies (every 10 minutes), missed assignment rejection (4 AM), job approval and job review reminders (9:30 AM).

## Job approval

Off until Settings > Jobs > Approval > Approve jobs before they open (`job_approval`). The logic is in `utils/job_approval.py`; its reminders are in `tasks/job_approval.py`.

```mermaid
stateDiagram-v2
  [*] --> Draft: created
  Draft --> Draft: send back to the requester
  Draft --> Approved: approve
  Draft --> Closed: reject
  Approved --> Open: open
  Approved --> Draft: seats or pay changed
  Open --> Draft: seats or pay changed
  Approved --> Closed: close
  Open --> Closed: close
  Closed --> Draft: reopen
```

- A property setter adds Draft and Approved to the Job Opening status. Only Open jobs take candidates.
- HR Managers decide. The requester cannot approve their own job unless `job_self_approval` is on.
- A job is approved and opened only inside a submitted Staffing Plan row for its designation: its seats and yearly pay band (`blockers`). Pay above the band's upper end or below its lower end blocks; a job with only one end of its range is checked on that end; a band in another currency is shown, not compared.
- Opened On is set when a job opens and kept through a re-approval. A job that never opened has none and 0 days open. With approval off, Draft, Approved and Closed jobs get Open job; with it on, only a Closed job reopens (as Draft). Every job that is not Closed gets Close job. Undo of a close opens the job (approval off) or sends it to Draft (approval on).
- Only an approver changes the guarded fields (seats, designation, department, plan, pay) of an Approved or Open job, and the change sends it back to Draft.
- Every request, decision and status change is a Job Approval Log row. The approval state and the Job page Timeline are read from it. The log keeps events and notes only, what a save changed, from what to what, is in its Version row (Track Changes).
- Reminders are in-app only: approvers about jobs waiting for approval, and about open jobs to confirm they are still needed.
- `OverrideJobOpening` skips HRMS's seat limit while approval is on, because the plan check above runs at approval.

## Match score

The score is the weighted mean of the functions in the `next_hire_match_providers` hook. Next Hire ships two:

- `utils.matching.skill_match`: the share of the job's required skills found in the resume.
- `utils.ai.ai_match`: a language model scores the fit. Off until it is turned on in Settings > Match scoring. It runs only in background jobs, reuses a stored answer while its input hash is the same, and respects a daily call limit. Resumes with hidden text or text aimed at an AI are flagged (`utils.resume_check`) and their AI score counts half.

The score only advises. Nothing moves or rejects a candidate on it.

## Hooks for other apps

- `next_hire_stage_changed`: `fn(applicant, from_stage, to_stage)`, inside the save.
- `next_hire_email_context`: `fn(applicant, stage_row, context)` returns more template values.
- `next_hire_email_options`: `fn(email_template, context)` returns `sender` and `send_after`.
- `next_hire_booking_link`: `fn(interview, link)` returns the candidate's booking link.
- `next_hire_match_providers`: `fn(applicant)` returns `{provider, label, score, weight?, matched?, missing?, reason?, summary?}` or None.
- `next_hire_resume_parsers`: `fn(text, file_url)` returns more fields read from a resume.

## Doctypes

Next Hire's own doctypes: Next Hire Settings, Interview Stage, Job Opening Stage, Interview Pipeline Template, Interview Question, Interview Type Question, Interview Feedback Answer, Job Hiring Manager, Application Form Field, Candidate Field Layout, List Layout, Rejection Reason, Recruitment Funnel and its steps, Stage Log and Status Log. Field details are in each doctype's JSON.

Custom fields on other apps' doctypes are in `custom_fields.json`. `install.make_custom_fields` creates them on install and every migrate. Job Opening's pipeline, team and hiring manager fields are on permission level 1, because many sites give Guest read on Job Opening.

## Where frontend code goes

- `src/components/` and `src/data/` hold only what more than one page uses.
- A page is a folder, `src/pages/<page>/index.vue`, with its own `components/`, `utils/` and `README.md`.
- Move code to the shared folders only when a second page needs it.

## Constants

Doctype names, routes and fixed values live in `next_hire/utils/constants.py` and `frontend/src/constants.ts`. Import them by name; do not repeat the string. The two files are copies: change both. `APP_ROUTE` must match in both.

## Naming

- A custom field on a Frappe, ERPNext or HRMS doctype starts with `custom_nh_`.
- Next Hire's own doctypes and their fields use plain names (`Stage Log`, `stage`).
- Check that no other app has a doctype with the same name before you add one.

## Dependencies

- Next Hire must install and run on a bare Frappe + ERPNext + HRMS bench.
- Use an optional open-source app (for example `frappe_appointment`) only after `frappe.get_installed_apps()` lists it.
- Use `doc_events` rather than `override_doctype_class` on ERPNext or HRMS doctypes; other apps override them too. The one exception is `OverrideJobOpening`, which skips HRMS's seat limit while job approval is on.
- Read a field Next Hire does not own only after `frappe.get_meta(doctype).has_field(fieldname)`.
- A PyPI package is fine when it is imported only where it is used (for example `anthropic`).
