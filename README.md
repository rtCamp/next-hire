<div align="center">
	<img src="frontend/public/images/logo.svg" height="80px" width="80px" alt="Next Hire Logo">
	<h2>Next Hire</h2>
	<p>Open-source recruitment app for Frappe HR</p>
</div>

<div align="center">
	<img src=".github/assets/banner.png" alt="Next Hire Calendar scheduling an interview, with the Dashboard, a job's candidate board and the Job pipeline report"/>
</div>

<div align="center">
	<a href="https://github.com/rtCamp/next-hire/wiki">User Manual</a>
	-
	<a href="https://github.com/rtCamp/next-hire/wiki/Demo-Videos">Demo Videos</a>
	-
	<a href="docs/README.md">Developer Docs</a>
</div>

## Next Hire

Next Hire gives HR one app at `/next-hire` for the whole hiring flow: jobs, candidates, interviews, feedback, emails and offers. It uses the recruitment doctypes of Frappe HR, so nobody has to open Desk to hire.

## Key Features

- **Stages per job**: each job has its own stages, team, required skills, application questions and reminder template. A stage can send emails and set the candidate's status.
- **Candidate page**: stage, status log, resume, application answers, documents, interviews, feedback, emails and the job offer on one page. Candidates also show as a list or as a board.
- **Interview scheduling**: the Calendar shows the panel's free time. Schedule, reschedule and cancel interviews with Google Calendar invites and replies.
- **Feedback and evaluation**: evaluation forms score each question asked. The panel gets feedback reminders, and the job owner gets an alert when feedback is late.
- **Emails**: stage emails, and an email composer on the Candidate page.
- **Match scoring**: a skills match against the job, and an optional AI assessment with Claude or an OpenAI-compatible API.
- **Job offer**: create the Job Offer from the Candidate page.
- **Dashboard and Analytics**: hiring numbers per job, stage and period.
- **Staffing plans**: plan hires per designation; the Dashboard compares the plan with actual hires.
- **Notes and notifications**: notes with @mentions on the Candidate page, and a Notifications panel in the app.
- **Links into Next Hire**: notification emails, calendar invites and Desk forms open the record in Next Hire.
- **Roles**: each user sees only the pages that their roles allow.

<details open>

<summary>View Screenshots</summary>
	<img src=".github/assets/jobs.png" alt="Jobs"/>
	<img src=".github/assets/job-board.png" alt="Job page with the candidate board"/>
	<img src=".github/assets/candidates.png" alt="Candidates"/>
	<img src=".github/assets/candidate.png" alt="Candidate page with interview feedback"/>
	<img src=".github/assets/calendar.png" alt="Calendar"/>
</details>

## Installation

Install [ERPNext](https://github.com/frappe/erpnext) and [Frappe HR](https://github.com/frappe/hrms) on your site first. [Frappe Appointment](https://github.com/rtCamp/frappe-appointment) is optional: it adds booking links that let candidates pick their interview slot.

Run these commands from your bench folder:

```bash
bench get-app https://github.com/rtCamp/next-hire.git --branch version-16
bench --site [site-name] install-app next_hire
bench --site [site-name] migrate
bench build --app next_hire
bench restart
```

Open `/next-hire` on your site. Desk users who can read Job Applicant or Interview can sign in: by default the HR Manager, HR User and Interviewer roles.

## Development Setup

1. Install the app as shown in [Installation](#installation).
2. Copy `frontend/.env.example` to `frontend/.env`, and set your site name and port.
3. From the app folder, run `yarn dev`.
4. Open `http://[site-name]:5173/next-hire`.

[docs/development.md](docs/development.md) has the full setup, the checks and the tests.

## Learning

The [User Manual](https://github.com/rtCamp/next-hire/wiki) in the GitHub wiki explains each page:

1. [Start Here](https://github.com/rtCamp/next-hire/wiki): sign in, the sidebar and what each role can do
2. [Jobs](https://github.com/rtCamp/next-hire/wiki/Jobs) and [Job Page](https://github.com/rtCamp/next-hire/wiki/Job-Page): create jobs, set their stages and add candidates
3. [Candidates](https://github.com/rtCamp/next-hire/wiki/Candidates) and [Candidate Page](https://github.com/rtCamp/next-hire/wiki/Candidate-Page): move, reject, email and read candidates
4. [Calendar and Scheduling](https://github.com/rtCamp/next-hire/wiki/Calendar-and-Scheduling) and [Booking Links](https://github.com/rtCamp/next-hire/wiki/Booking-Links): schedule interviews
5. [Feedback and Evaluation](https://github.com/rtCamp/next-hire/wiki/Feedback-and-Evaluation): give and read the panel's feedback
6. [Emails and Reminders](https://github.com/rtCamp/next-hire/wiki/Emails-and-Reminders) and [Offers and Joining](https://github.com/rtCamp/next-hire/wiki/Offers-and-Joining): what Next Hire sends, and the job offer
7. [Dashboard and Analytics](https://github.com/rtCamp/next-hire/wiki/Dashboard-and-Analytics): the hiring numbers
8. [Settings](https://github.com/rtCamp/next-hire/wiki/Settings) and [Setup](https://github.com/rtCamp/next-hire/wiki/Setup): configure Next Hire
9. [Common Problems](https://github.com/rtCamp/next-hire/wiki/Common-Problems) and [Demo Videos](https://github.com/rtCamp/next-hire/wiki/Demo-Videos)

Developers read [docs/](docs/README.md). Each page also has a `README.md` in its folder under `frontend/src/pages/`.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) before you open an issue or a pull request. It explains how to:

- report a bug or ask for a feature with the issue templates
- install pre-commit, which every contributor must turn on
- name branches, write commit messages and fill in the pull request template

Report security problems as [SECURITY.md](SECURITY.md) says, not in a public issue.

## License

[AGPL-3.0](license.txt)
