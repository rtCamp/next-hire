# Data a fresh Next Hire site needs before the E2E suite runs

`ci/seed.py` creates all of this on a new bench. Run it as described in its header. It is safe to run
again: every step checks first and makes a record only when it is missing.

The suite creates its own per-run records (jobs, candidates, interviews, offers) in `globalSetup`.
Do not create those by hand: the teardown would not clean them up.

## What the seed creates

| # | Area | Records | Why the suite needs it |
|---|---|---|---|
| 1 | Setup wizard | Company `Harbor Talent Pvt. Ltd.` (abbr HT), India, INR, Asia/Kolkata, calendar fiscal year | Everything links to the company. Without the wizard the site has no company |
| 2 | System Settings | Time zone Asia/Kolkata, week starts Monday | Dates and week views in the tests |
| 3 | Administrator | Password from `E2E_PASSWORD`, 10 sessions | The suite signs in as the Administrator for setup and cleanup |
| 4 | Holiday List | `E2E Holidays` (2020 to 2035), assigned to the company | HRMS 16 finds an employee's holiday list from assignments only; without this leave fails |
| 5 | Leave Type | `Paid Time off` | Each login has a leave balance for the time-off card |
| 6 | Email Templates | Job offer reminder, rejection, and the two HRMS reminders if missing | Offer and rejection mail, and the reminder buttons |
| 7 | Email Account | `E2E Mailpit` to localhost:1025, the default outgoing account | Mail goes to Mailpit, which the tests read |
| 8 | Custom permissions | Interviewer read and write on Job Applicant, Skill and Staffing Plan; HR User delete on Job Applicant and Designation; HR Manager on Email Template | Stock HRMS gives these roles too little for the screens |
| 9 | Logins | HR Manager, HR User, Interviewer, Interviewer 2, Interviewer 3 | The five roles the suite signs in as |
| 10 | Employees | One per login, with a leave allocation covering today | Home shows each user's time-off balance and the leave approver |
| 11 | Next Hire Settings | New window 1 working day, offer expiry 7 days, the offer reminder template, and the default Rejection Reason `E2E Reason`, whose Email Template is `E2E Rejection` (the rejection email) | The values the tests check against. The Reject dialog starts with the default reason, and without a reason email the preview and send tests skip |
| 12 | HR Settings | Interview reminder on, feedback reminder off | Reminder tests; an hourly feedback reminder would email panelists during the run |
| 13 | Masters (see below) | The fixed records of `helpers/masters.js` | The tests look these up by name |

### Masters (item 13)

| Doctype | Records |
|---|---|
| Branch | `E2E Branch` |
| Department | `E2E Department` for the company |
| Rejection Reason | `E2E Reason` (the default reason, with the `E2E Rejection` Email Template, set with the Settings in item 11); `E2E Talent Pool Reason` (keeps the candidate in the talent pool) |
| Leave Type | `E2E Leave` (without pay, counts holidays); `E2E Paid Leave` (counts holidays) |
| Skill | `E2E Skill`, `E2E Skill B` |
| Interview Question | `E2E Question A` (skill `E2E Skill`), `E2E Question B` (skill `E2E Skill B`) |
| Designation | `E2E Designation` with skill `E2E Skill` |
| Interview Type | `E2E Interview Type` (screening), `E2E Interview Type 2` (interview). Both carry both skills and both questions. No designation |
| Interview Stage | `E2E Applied`, `E2E Screening`, `E2E Interview`, `E2E Offer` |
| Interview Pipeline Template | `E2E Pipeline`: Applied, then Screening (type 1, 3 days), Interview (type 2, 5 days), Offer |
| Employee | `E2E Employee` (first name E2E, last name Employee), company HT, branch `E2E Branch` |

The Employee is made as the Administrator, since HR Manager cannot create one.

## What the suite creates itself (do not pre-create)

`globalSetup` creates these for each run and removes them after: jobs, candidates, applications,
interviews, feedback, offers, staffing plans, ToDos, leave applications, and extra Employees for the
tests that need them.

## `.env` keys the seed writes

```
BASE_URL
HR_MANAGER_EMAIL  HR_MANAGER_PASS  HR_MANAGER_NAME
HR_USER_EMAIL     HR_USER_PASS     HR_USER_NAME
INTERVIEWER_EMAIL INTERVIEWER_PASS INTERVIEWER_NAME
INTERVIEWER2_EMAIL INTERVIEWER2_PASS INTERVIEWER2_NAME
INTERVIEWER3_EMAIL INTERVIEWER3_PASS INTERVIEWER3_NAME
ADMIN_EMAIL=Administrator  ADMIN_PASS  ADMIN_NAME=Administrator
E2E_THROWAWAY_SITE=1  MAIL_CATCHER_URL  E2E_TIMEZONE
```

The seed does not write the optional logins (HR Recruiter, Interviewer with Salary Access). Their tests skip.

## Not in the seed

- HR Recruiter and Interviewer with Salary Access: roles of the team's own site. A bare install has
  neither, so those tests skip.
- Anything the Next Hire app ships with HRMS (for example the stock reminder templates); the seed
  only creates them when they are missing.
