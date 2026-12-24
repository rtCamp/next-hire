# Calendar page

Route `/calendar`. Interviews in Day, Week, Month and Agenda views, with scheduling, rescheduling and cancelling. Rules for every page are in [docs/architecture.md](../../../../docs/architecture.md) and [docs/frontend.md](../../../../docs/frontend.md).

## What it shows

- Views: `WeekView` (Day and Week), `MonthView`, `AgendaView`. The view, date, filters, search and open interview stay in the URL.
- Left column (`CalendarSidebar`): month calendar, rounds with counts, and Needs your action.
- Side panel (`EventPanel`): the interview, its panel with replies and feedback, and actions (Join, Submit feedback, Reschedule, Remind, Email, Cancel).
- Schedule interview (`NewEventPanel`): opens from the header, by dragging on the grid, or from `?new=1&applicant=<name>`. It shows free times (`SlotPicker`) and the busy times of the picked people on the grid.
- Reschedule (`RescheduleDialog`) and Cancel end with a toast that has Undo.
- Scheduling links (`SchedulingLinksDialog`): interviews grouped as Needs a time, Waiting on panel, Declined and Confirmed.
- frappe-ui has no calendar component, so the grids are drawn here with frappe-ui tokens.

## Endpoints

All in `next_hire.api.calendar`, unless named.

- `GET get_events(from_date, to_date)`: interviews in a range, at most 42 days and 500 interviews.
- `GET get_actions`: Needs your action, at most 50 per list.
- `GET get_schedule_options(applicant)`: the job's stages with an Interview Type, and each undecided Interview and panel. Needs write on Interview and on the Job Applicant, like `schedule_interview`.
- `GET get_schedule_hours`: office hours and slot step from Next Hire Settings.
- `GET get_busy(users, from_date, to_date, applicant, exclude)`: busy times, at most 14 days and 12 people.
- `GET get_match_scores`: match scores for the candidate picker.
- `GET get_scheduling_setup`: which meetings can be made, and which candidate email templates exist.
- `GET get_tracker`: Scheduling links, at most 200 per group.
- `GET get_booking_panel_check`: the note when a booking page's members differ from the panel.
- `POST schedule_interview`, `reschedule_interview`, `cancel_interview`, `restore_interview`: change an interview. Restore undoes a cancel within 10 minutes.
- `POST remind_panel`: the HR Settings Interview Reminder to the panel.
- `POST send_booking_link`: email the candidate the round's booking link.
- `POST refresh_replies`, `respond_to_invite`: read and send Google invite replies.
- `next_hire.api.home.get_interview_days` and `remind_feedback`: shared with Home.
- `next_hire.api.candidates.search_candidates`: the candidate picker.

## Scheduling

```mermaid
flowchart TD
  P[Schedule interview panel] -->|schedule_interview| S[next_hire.utils.pipeline.stage_interview]
  S -->|candidate not in stage| M[Move to stage: Interview created, stage emails if asked]
  S -->|already in stage| U[Use the undecided Interview of that type]
  M --> T[Set date, times and panel]
  U --> T
  T --> E[Stock Event linked to the Interview]
  E -->|user's Google Calendar pushes| G[Google sends invites to the panel]
  T -->|email_candidate| C[next_hire.utils.interview_email: email with .ics]
```

- The panel members are Event participants. The candidate is not, so they never see other addresses.
- With the link left empty, Next Hire makes a Google Meet or Zoom meeting when the user's calendar can.
- A booked slot comes from frappe_appointment (`next_hire.utils.integrations.frappe_appointment`). It shows like any interview. frappe_appointment sends its emails and moves its meeting.

## Calculations

- Interviews in a view: `scheduled_on` in the range, not Cancelled and not docstatus 2.
- Round: the job's stage that uses the Interview Type, else the type. It sets the filter and the colors (`data/typeColors.ts`).
- Accepted: the interviewer is an Attending "Yes" participant on the interview's Event, or owns it with Attending "Yes". Google replies reach the Event every 10 minutes (`next_hire.tasks.invite_replies.sync_upcoming`) and when the interview opens.
- Free time: a start time within office hours on a working day when no panel member is busy (interview, Event or leave) and the candidate has no other interview.
- Feedback due: the user is on the panel of an ended, undecided interview of the last 30 days and has no submitted feedback.
- Not accepted: an interview in the next 7 days whose invites went to Google, with panel members who did not accept.
- Past and future use the site's clock and time zone, not the browser's. An interview without an end time lasts an hour.

## Rules

- Reads check read on Interview through `frappe.get_list`. A user without an HR role sees only the interviews they are on (`interview_scope` in `next_hire.utils`).
- Changes need write on the Interview. A user without an HR role must also be on its panel (`check_interview_change`, `check_on_panel`).
- Only Pending or Under Review interviews can be rescheduled or cancelled. Cancel runs `cancel` in `next_hire.utils.interviews`, which a rejection also runs.
- A start that has passed is refused, except the interview's own start: an interview under way can get a later end or a new panel.
- Cancel and its Undo email the panel. Undo does not when Google sends the panel a new invite.
- `get_busy` reads only times, so it skips the permissions of other people's interviews and Events.
- The candidate's email shows only to users with the email permission on Job Applicant.
- A pull from Google does not send an unchanged Event back (`next_hire.utils.integrations.calendar_push`), so nobody gets a second email.
- Remind the panel sends at most one reminder per person in 24 hours, never to the sender.
