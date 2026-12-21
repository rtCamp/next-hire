# Home page

Route `/`. The user's day: greeting, KPI tiles, schedule, jobs, applicants to review, ToDos, offers, pending feedback, evaluations and time off. Rules for every page are in [docs/architecture.md](../../../../docs/architecture.md) and [docs/frontend.md](../../../../docs/frontend.md).

## What it shows

- Each card is a component in `components/`. `index.vue` puts `v-if` with `canRead` on each one, so a hidden card makes no call.
- The schedule has a month calendar (`components/MiniCalendar.vue`, shared with the Calendar page).
- With offer approval on, an approver first sees Waiting for your approval: up to 5 offers, oldest request first, each opening the Offer page. The card hides when nothing waits.
- Pending feedback and Evaluations show 5 rows. View all (`components/ViewAllDialog.vue`) pages through the rest, 20 at a time.
- A user without an HR role is a panel member. They see their own interviews, the feedback they owe, their evaluations, ToDos and time off. Hiring tiles, Jobs and Applicants to review are hidden, and so are Remind and Nudge. See [docs/access-control.md](../../../../docs/access-control.md).

## Endpoints

All in `next_hire.api.home`.

- `GET get_summary`: greeting line and KPI tiles. Each number checks its own doctype.
- `GET get_interviews(when, day)`: the schedule (today, week, past, or one day).
- `GET get_interview_days`: dots on the month calendar.
- `GET get_out_of_office`: panel members of today's interviews who are on approved leave.
- `GET get_applicants_to_review`: the newest applicants with status Open.
- `GET get_tasks`: the user's open hiring ToDos.
- `GET get_offers`: submitted offers waiting for a reply.
- `GET get_pending_feedback(limit, offset)`: panel members who owe feedback.
- `GET get_evaluations(limit, offset)`: held interviews with their feedback count.
- `GET get_time_off`: the user's leave balances (HRMS `get_leave_details`).
- `POST nudge_offer`: email the candidate the Job Offer Reminder Template.
- `GET next_hire.api.offers.get_waiting_offers`: Waiting for your approval, the offers whose waiting step the user may approve.
- `POST remind_feedback`: email a panel member the HR Settings feedback reminder.

## Calculations

- Open roles: Job Openings with status Open. The caption sums their `vacancies`.
- New applicants: created in the last 7 days, against the 7 days before.
- Interviews this week: scheduled Monday to Sunday, not cancelled, against last week.
- Offers out: submitted offers with status Awaiting Response.
- Joined: Employees linked to an applicant who joined in the last 30 days.
- Held interview: in the last 30 days, Pending or Under Review, and its end time has passed.
- Pending feedback: each panel member of a held interview without submitted feedback.
- Offer expiry: `offer_date` plus `offer_expiry_days` (Next Hire Settings).
- My ToDos: open ToDos of the user linked to a hiring doctype (`HIRING_DOCTYPES` in `next_hire.utils.constants`) or to no document. At most 50.
- Accepted check: the interviewer is an Attending "Yes" participant on the interview's Event.

## Rules

- Each endpoint checks read on its doctype. Leave is read without its permissions, only to show who is away.
- Nudge and Remind ask first (`components/ConfirmSend.vue`). Each sends at most one email a day per offer, or per person and interview.
- The server refuses a feedback reminder to oneself.
