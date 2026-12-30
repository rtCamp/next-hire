# Candidate page

Route `/candidates/:name`, where `name` is the Job Applicant name. One candidate's profile, interviews, evaluations and activity. Rules for every page are in [docs/architecture.md](../../../../docs/architecture.md) and [docs/frontend.md](../../../../docs/frontend.md).

## What it shows

- Header: breadcrumbs, Previous and Next (when opened from a list), Refresh, Send email, Schedule interview, Create job offer and a "..." menu (copy link, download resume, Open in Desk, delete).
- Left panel: name, status, stage with days in stage, Move to stage, Change status and Reject. Then the user's own field sections, Campaign, and Skills and match.
- Candidate journey: the job's stages with the date the candidate last entered each.
- Tabs (`?tab=`):
  - Overview: next interview, AI summary, cover letter, application form answers and the resume.
  - Documents: attached files and assignment links.
  - Interview: the schedule, each round's verdicts, and each feedback.
  - Evaluation: overall score, recommendation, agreement, skill grid, and who still owes feedback.
  - Assignment: the deadline and the links the candidate sent.
  - Activity: status and stage changes, notes, emails, interviews, feedback and offers, by day. Notes support @mentions. With frappe_comment_xt installed, a note takes replies, nested up to 7 levels like the Desk timeline.
- Below 1024px the panel sections move to a Profile tab.

## Endpoints

In `next_hire.api.candidate`, unless named.

- `GET get_candidate(name)`: the profile, job, stage, journey, match, layout and the user's rights (`can_write`, `can_email`, `can_see_salary`, `editable`).
- `GET get_other_applications(name)`: other applications of the same email, newest 20.
- `GET get_interviews(name)`: interviews with panel, replies, reminders and feedback, at most 50. `null` when the user cannot read Interview.
- `GET get_documents(name)`: attached files, at most 100.
- `GET get_activity(name, limit, kinds)`: timeline items, at most 100.
- `GET get_email(name, communication)`: one email in full.
- `POST set_stage(name, stage, send_emails)`: move to a stage.
- `POST send_stage_emails_now(applicant, stage)`: send the stage emails after a move.
- `POST set_owner(name, user)`: make `user` the only open assignment.
- `POST update_note`, `delete_note`: edit or delete a note or reply. Deleting a note also deletes its replies.
- `GET get_email_options`, `search_email_addresses`, `render_email_template`: the Send email dialog.
- `GET get_offer_defaults(name)`: the values a new Job Offer starts with.
- `POST refresh_resume(name)`, `GET get_resume_reading(name)`: read the resume again, and poll until it ends.
- `next_hire.api.candidates.get_candidate_names`: Previous and Next.
- `next_hire.api.candidates.get_rejection_options` and `reject`: the Reject dialog.
- `next_hire.api.field_layout` (`get_field_layout`, `save_field_layout`, `reset_field_layout`): the user's panel sections.
- `next_hire.api.evaluation`: the Evaluate modal and form setup (see below).
- Field edits use `frappe.client.set_value`. Notes and replies use `frappe.desk.form.utils.add_comment`; a reply sends `custom_reply_to`, which frappe_comment_xt's override saves and uses to notify the thread. Its "replied in thread" notification also opens the reply (`#comment-<name>` in its Desk link, read by `set_page_link`). A mention's email and notification, and a note's Copy link, open `?tab=activity&activity=notes&note=<comment>`, and the Activity tab scrolls to that note, which blinks with a blue border and goes back to normal after 2.5 seconds. Emails send through `frappe.core.doctype.communication.email.make`.

## Stage move

```mermaid
flowchart TD
  M[Move to stage] -->|set_stage| S[Job Applicant save]
  S --> V[doc_events.job_applicant.validate: stage must be the job's]
  S --> U[doc_events.job_applicant.on_update]
  U --> L[Stage Log row]
  U --> I[Interview created if the stage has an Interview Type]
  U --> E[Stage emails, if asked or set in Settings]
  U --> R[Rejected: cancel Pending and Under Review interviews]
```

- When Next Hire Settings say Ask before sending, the page asks before it sends stage emails.
- With no outgoing Email Account, `set_stage` returns `emails_skipped` and the page warns.

## Evaluation

```mermaid
flowchart LR
  Panelist -->|get_evaluation| Form[Interview Type form: skills and questions]
  Form -->|submit_evaluation| IF[(Interview Feedback, submitted)]
  IF --> FB[doc_events.interview_feedback.on_submit: feedback alerts]
  IF --> Score[Score shown on Interview and Evaluation tabs]
```

`next_hire.api.evaluation`:

- `GET get_evaluation(interview)`: the form, the user's own evaluation, `blocker` (why they cannot submit) and `can_draft`: Comments shows **Draft from interview notes**, which calls `next_hire.api.interview_notes.get_feedback_draft` and fills an empty comment with the AI draft for the user to edit; the button shows only while Comments is empty.
- `POST submit_evaluation(interview, recommendation, answers, comment)`: creates and submits a stock Interview Feedback. A second evaluation cancels and amends the first.
- `GET get_form`, `get_skills`, `get_questions`, `POST save_form`: set up an Interview Type's form.

## Calculations

- Feedback score: the average points of the rated answers and the recommendation, out of 5 (`evaluation_score` in `next_hire.api.evaluation`). Strong no 1, No 2, Yes 4, Strong yes 5. Feedback from Desk has no answers, so it uses its stock ratings.
- Interview score: the average of the feedback the user can see.
- Match: `custom_nh_match_score`, or none when no provider scored the candidate. Strong from 70%, Partial from 40%, else Weak.
- Time in stage: days since `custom_nh_stage_since`, against the stage's time limit.
- Status history: from the Status Log, one row per status change.

## Rules

- Every endpoint checks read on the Job Applicant first.
- Email, phone and emails in Activity go only to users with the email permission (`can_email`).
- Expected salary goes only to users who can read its permission level (`can_see_salary`).
- A field is editable only with write on the candidate, its permission level, and select on a linked doctype (`editable`).
- Schedule interview shows only with write on Interview and on the candidate (`can_write`), the same as the Calendar.
- Field saves run one after another, so two saves never clash.
- `validate_applicant`, `validate_salary_range` and `validate_assignment_links` in `next_hire.utils.pipeline` run on every save, in the app and in Desk. The name is plain text.
- A legacy .doc resume cannot be read (`validate_resume_type` in `next_hire.utils.resume`).
- A second open offer for the same job and designation is refused (`validate_job_offer` in `next_hire.utils.offer`, on Job Offer `before_validate`).
- Feedback is read through `frappe.get_list`, so an interviewer sees only their own.
- Email bodies show in a sandboxed frame. Note and email HTML is sanitized on the server.
- A tagged user gets a Mention notification but no access to the candidate.
- With frappe_comment_xt, `get_activity` leaves out notes and replies the user may not see (`custom_visibility`). A reply under a hidden note is hidden too.
- Interview status changes need write on the draft interview, and the user must be a System Manager, have the hiring manager role of Next Hire Settings, be the candidate's owner or a hiring manager of the job.
