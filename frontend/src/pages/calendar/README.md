# Calendar page

Route `/calendar`. Interviews in Day, Week, Month and Agenda views, with scheduling, rescheduling and cancelling. Rules for every page are in [docs/architecture.md](../../../../docs/architecture.md) and [docs/frontend.md](../../../../docs/frontend.md).

## What it shows

- Views: `WeekView` (Day and Week), `MonthView`, `AgendaView`. The view, date, filters, search and open interview stay in the URL.
- The Day and Week grid spans the interview hours of Settings > Interviews (Day starts to Day ends), widened for an interview outside them; its body scrolls when the hours do not fit.
- Left column (`CalendarSidebar`): month calendar, rounds with counts, and Needs your action.
- Side panel (`EventPanel`): the interview, its panel with replies and feedback, and actions (Join, Submit feedback, Reschedule, Remind, Email, Cancel).
- Schedule interview (`NewEventPanel`): opens from the header, by dragging on the grid, or from `?new=1&applicant=<name>`. It shows free times (`SlotPicker`) and the busy times of the picked people on the grid.
- Reschedule (`RescheduleDialog`) and Cancel end with a toast that has Undo. A reschedule at the same time (`moved` is false) shows "Interview updated".
- Panel members without a connected Google Calendar are named under the free times, not in a toast.
- Scheduling links (`SchedulingLinksDialog`): interviews grouped as Needs a time, Waiting on panel, Declined and Confirmed. Needs a time shows the round's booking link to copy or send.
- frappe-ui has no calendar component, so the grids are drawn here with frappe-ui tokens.

## Endpoints

All in `next_hire.api.calendar`, unless named.

- `GET get_events(from_date, to_date)`: interviews in a range, at most 42 days and 500 interviews.
- `GET get_actions`: Needs your action, at most 50 per list.
- `GET get_schedule_options(applicant)`: the job's stages with an Interview Type, and each undecided Interview and panel. Needs write on Interview and on the Job Applicant, like `schedule_interview`.
- `GET get_schedule_hours`: office hours and slot step from Next Hire Settings.
- `GET get_busy(users, from_date, to_date, applicant, exclude)`: busy times, at most 14 days and 12 people. Each block has a `title`: an Event's subject when it is the viewer's own Event or a Public one, "Busy" for anyone else's private Event, and "Interview" for an interview.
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
- Every interview Event, scheduled or booked, starts its description with links to the candidate and the interview in Next Hire (`feedback.event_links`). A booking gets them in Event `before_insert`, before frappe_appointment sends it to Google.
- With the link left empty, Next Hire makes a Google Meet or Zoom meeting when the user's calendar can.
- A booked slot comes from frappe_appointment (`next_hire.utils.integrations.frappe_appointment`). It shows like any interview. frappe_appointment sends its emails and moves its meeting.
- A booking from an interview's link (its `interview_token`) is refused once the interview is cancelled or decided: the guest sees "This interview is no longer open for booking".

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
- Cancel and its Undo email the panel, except when Google does. For an Event in Google whose calendar is still signed in (also with its sync turned off), Cancel tells Google to email the panel (`sendUpdates="all"`) once the cancel is committed. The candidate, when an older Event invited them, is taken off quietly first; every other guest (panel, booking group) gets Google's cancellation. When the calendar is not signed in, Next Hire emails the panel. Undo sends a new Google invite when the interview had one.
- Reschedule sends a change to Google only for an Event already in Google. An interview scheduled without invites stays out of Google.
- When Google sends no invite, Schedule emails the panel, and Reschedule emails a new time or a new meeting link to the panel it keeps and the interview to members it adds. The candidate hears only of a new time or link. The Reschedule dialog names who gets what, and its button and checkbox say what changed: "Reschedule and notify" for a new time, "Save and notify" for a new link or added members, "Save" with no checkbox when nothing is sent.
- Panel emails show the time as the candidate's do ("Mon, 28 Dec 2026, 13:00 to 14:00 (Asia/Kolkata)"), with the meeting link as a link (http or https only) and an "Open in Next Hire" link to the candidate's Interview tab.
- The candidate's .ics for a cancel or a replaced time is `METHOD:CANCEL` with the same UID, the sender as ORGANIZER and the candidate as ATTENDEE, so calendar apps remove it.
- `get_busy` reads only times, so it skips the permissions of other people's interviews and Events. A repeating Event counts on each of its days: Daily, Weekly on its weekdays, and Monthly, Quarterly, Half Yearly or Yearly on its start's day of the month. A busy band on the grid and in the panel timeline shows whose time it is, what it is (its `title`, or "On leave") and when, on hover; a picked time that clashes names it too ("Harish (Townhall) is busy at this time"). All-day Events never count as busy, as in Google, where they are free by default: Google's working locations, birthdays and reminders come in as all-day Events. Leave is counted on its own.
- The candidate's email shows only to users with the email permission on Job Applicant.
- A pull from Google does not send an unchanged Event back (`next_hire.utils.integrations.calendar_push`), so nobody gets a second email.
- Remind the panel sends at most one reminder per person in 24 hours, never to the sender.
