# Next Hire end-to-end tests (Playwright)

UI tests for every page of Next Hire, for every role, plus the real-life journeys that cross pages and roles. The layout follows the Next PMS suite (`tests/e2e` in `rtCamp/next-pms`): one Playwright project per role, page objects, helpers, API utilities and a global setup.

Roles: HR Manager, HR User and three Interviewers (Interviewer, Interviewer 2, Interviewer 3). The Administrator creates the records the other roles cannot and deletes test records.

## Prerequisites

1. Node.js 20 or later.
2. Install the packages and the browser. The repo uses `yarn`.
   ```bash
   cd tests/e2e
   yarn install
   npx playwright install chromium
   ```
3. Make your `.env`:
   ```bash
   cp .env.example .env
   ```

## Environment

- `BASE_URL` is the origin of the site under test, with no `/next-hire`. Use the staging site or a throwaway site. The tests create and delete records, so never use a site with real data.
- Each role has `_EMAIL`, `_PASS` and `_NAME` variables: `HR_MANAGER_*`, `HR_USER_*`, `INTERVIEWER_*`, `INTERVIEWER2_*`, `INTERVIEWER3_*`. Use dedicated automation users. A site keeps only a few sessions per user, and a run can sign a person out.
- Type each value between the quotes in `.env`. A `#` in an unquoted value cuts it short.
- `ADMIN_*` is the Administrator. A full run needs it: it creates Employees, leave and other records that the other roles cannot, and it deletes the test records. A test that needs it skips when it is missing.
- `yarn e2e:env` shows which roles are filled in. It never prints a value.
- `.env` is ignored by git. Never commit it.

## How to run

```bash
yarn e2e:tests                                # everything, in phases (see below)
yarn e2e:tests --project=hr-manager-chromium  # the mutating tests of one role
yarn e2e:tests --project=smoke-chromium       # the smoke tests only
yarn e2e:tests -g "H-01"                      # one test by its id
yarn e2e:tests --headed
yarn e2e:list                                 # list the tests
yarn e2e:pr                                   # only the tests tagged @pr (see "The @pr tag")
yarn e2e:env                                  # check .env
yarn e2e:coverage                             # compare the specs with the manual test list
yarn lint
yarn format
```

Give each run that overlaps with another one its own `--output=<folder>`. Two runs that share `test-results/` delete each other's files.

`.env` also sets `E2E_WORKERS` (default 4), `TEST_TIMEOUT_FACTOR` (default 2, 3 on CI), `SLOW_MO` (default 0), `E2E_TIMEZONE` and `E2E_BASELINE` (see "How a run works").

## Phases

One run has three phases. A phase starts when the one before it has passed.

| Phase | Projects | What runs |
| ----- | -------- | --------- |
| 1. Smoke | `smoke-chromium` | Every Setup page and its basics. If a page is broken, the run stops here. |
| 2. Read only | `<role>-readonly` | Tests tagged `@readonly`. They change nothing and compare numbers that cover the whole site (the Home and Dashboard tiles, the lists, the Analytics pages) with Desk. |
| 3. The rest | `<role>-chromium` | Every other test. Each one creates its own records and checks only those. |

A number that covers the whole site changes when any test creates a record. For this reason a test in phase 3 never asserts one. It asserts its own job, its own candidate and its own rows, found by their unique name. A test in phase 2 compares both sides (the page and Desk) inside `expect.poll`.

## The @pr tag

91 tests carry the `@pr` tag. They are the tests that should run on every pull request: the smoke tests, the main real-life flows, one page-wide comparison with Desk per page, the server-side permission checks, and the main create, move and bulk paths. The Automation Test List holds the reason for each one. The full suite runs when a run is asked for.

```
yarn e2e:pr                                                  # only the @pr tests, in the same three phases
yarn e2e:tests --grep @pr --config=playwright.ci.config.js --fail-on-flaky-tests   # the same on CI
```

Playwright gives a project that sets its own `grep` (the read-only ones) that one, and not the `--grep` of the command line. `playwright.config.js` therefore reads `--grep` (or `-g`) from the command line and adds it to the read-only projects, so one `--grep` works in every phase. `yarn e2e:list --grep @pr` must list 91 tests. To tag a test, give it `{ tag: "@pr" }` (or add `"@pr"` to its tag list). A shared scenario in `helpers/` takes a `pr: true` option, so only the role that should run on a pull request is tagged.

## Test ids

A test title starts with the id of the manual test it automates: `H-01: Home loads without errors`. The ids come from the Next Hire Testing Report and are in `data/inventory.json`.

| Prefix | Page             | Prefix | Page             |
| ------ | ---------------- | ------ | ---------------- |
| `H`    | Home             | `PL`   | Job pipeline     |
| `D`    | Dashboard        | `SRC`  | Candidate source |
| `J`    | Jobs             | `TTH`  | Time to hire     |
| `JP`   | Job page         | `SU`   | Setup            |
| `C`    | Candidates       | `SET`  | Settings         |
| `CAL`  | Calendar         | `SP`   | Staffing plans   |
| `SM`   | Smoke            | `FL`   | Real-life flows  |

- An id with `-N` (`C-N84`, `JP-N56`) is a negative or edge test that the manual list did not have.
- One title can hold several ids when one check covers them: `JP-103, JP-123: ...`.

`yarn e2e:coverage` checks the titles against the inventory. Each manual test marked for automation needs one automated test. No id may repeat or be invented. `--strict` fails on a missing test. `--page home` lists the missing tests of a page.

## Directory structure

```
tests/e2e/
├── auth/            # Saved logins, git-ignored
├── ci/              # seed.py and mail_flush.py for the CI site
├── data/
│   ├── inventory.json   # Manual tests marked for automation
│   └── created/         # Records of the current run, git-ignored
├── globals/         # globalSetup (sign in, sweep, baseline), globalTeardown (clean up)
├── helpers/         # seeder, cleanupHelper, hiringData (builders), baseline, mail, masters,
│                    # storageStateHelper, and the test data of each page
├── pageObjects/     # Locators and actions of a page or dialog, no assertions
├── scripts/         # check-coverage.js, check-env.js
├── specs/           # smoke/, hr-manager/, hr-user/, interviewer/, interviewer2/, interviewer3/
├── utils/           # api/, dateUtils, gates, names, requests, roles, timeouts
├── playwright.config.js
├── playwright.ci.config.js
└── playwright.fixture.cjs   # `test` with the role's login, `api`, `seed` and `hiring`
```

A spec file is named after its page and topic (`jobsCreateNegative.spec.js`). A role's folder holds the tests that run as that role. A test that two roles share has its body in a helper, and each role's spec holds the title and the call.

## How a run works

1. Global setup signs in each role that has a login in `.env`, once for the browser and once for the API. It reuses a session the server still accepts. It then deletes the records that a crashed run left behind (a run that is still going is left alone), and builds the shared baseline.
2. The baseline is a small set of jobs, candidates, interviews, feedback, offers and ToDos that makes every site-wide number non-zero, so a test for a number checks something. It takes about 15 seconds. `E2E_BASELINE=off` skips it for a run in which no test reads it.
3. Each project runs its specs with its role's saved login.
4. A test that needs data builds it with the `hiring` fixture (a job, a candidate in any stage, an interview with a panel, feedback, an offer, a hire, a ToDo, leave, a staffing plan) or with `seed.create`. Every record is named `E2E <run id>.<worker>.<n> ...` and is deleted when the test ends.
5. Every created record goes to `data/created/<run id>.<pid>.ndjson` with its creation time. Global teardown deletes what is left, a few at a time, and tries again for a record that another one still points at. Frappe hands the number of a deleted record to the next one, so a delete is skipped when the record under that name was created at another time.

When a page shows a number that Desk also holds, the test reads both and compares them. It never types an expected count, because the data of a shared site changes.

## Writing a test

- Start from the manual test in the report. Use its title after the id.
- One behavior per test. No `if` in the test, and no test that needs another.
- Cover the real-life path, then what a careful person would try wrong: empty input, a repeat, a wrong format, a failed request, the wrong role.
- Use role, label or text locators. Add a `data-testid` to the app only when there is no accessible name.
- Use web-first assertions. Never use `waitForTimeout`. Use `expect.poll` for queued work and `scaleTimeout()` for an explicit timeout.
- Page objects return locators and values. The assertions stay in the test.
- Create records with `hiring` or `seed` and `uniqueName()`. Take dates from `utils/dateUtils.js`, in the site's time zone.
- Compare the page with Desk through `api`, as the role that sees the page.
- Never open a Desk page in a test: on CI it has no JavaScript. Check the link's address and target instead.
- Expect a toast only where the product doc asks for one: an error toast when a request fails, and the Undo toasts.
- Call `await allure.story("<Page>")` in `beforeEach`.
- A new test must pass 3 times in a row, alone and with its page's other tests.

### Several interviewers

A test runs as its project's role. It signs in as another panel member with `signedInAsRole`:

```js
import { signedInAsRole } from "../../helpers/storageStateHelper";
import { credentialsFor } from "../../utils/roles";

const second = await signedInAsRole(browser, "interviewer2");
const panel = [credentialsFor("interviewer").email, credentialsFor("interviewer2").email];
```

A test that changes one interviewer's own data goes in that interviewer's folder, so it never runs at the same time as another test on the same user.

### Tests that cannot run everywhere

A test that needs something a shared site may lack starts with a gate:

```js
test.skip(!gates.mail.ok, gates.mail.why);
```

| Gate              | Needs                                                      |
| ----------------- | ---------------------------------------------------------- |
| `gates.admin`     | `ADMIN_EMAIL` and `ADMIN_PASS`                             |
| `gates.mail`      | An outgoing mail account and `MAIL_CATCHER_URL` (Mailpit)  |
| `gates.throwaway` | `E2E_THROWAWAY_SITE=1`, because the test changes Settings |

- A test that waits for a team decision is `test.fixme("Q-C9: ...")` with the question id.
- A test for a known bug is `test.fail(true, "B-05: ...")`. It passes while the bug exists. It fails when the bug is fixed. Then remove the line.

## Keeping the tests in step with the app

The app changes several times a day, and each change can break tests that were right yesterday. A pull request that changes the UI updates the affected tests in the same pull request. These are the usual causes:

- A label or a landmark changed. A locator that used the old role finds nothing and the test waits for its whole timeout. Use `pageHeader(page)` for the page header and `shell.openSettings()` for Settings, not a hard-coded role or sidebar button.
- A number or a text changed on purpose. Change the test and the Desk-side calculation in `helpers/` together.
- A bug was fixed. A test marked `test.fail` now passes, and a test that passes unexpectedly fails the run. Remove the marker.

Rules that came out of the first runs:

- Run one suite at a time against a site. A second run changes the data that the `@readonly` tests compare with Desk, and both runs fail. A run now stops at the start, with a message, when another `playwright test` is going on the same machine (`utils/runGuard.js`). `E2E_ALLOW_PARALLEL=1` turns the check off.
- A page paints the numbers it saved last time and then replaces them. After a reload, wait until the requests end before reading a number (`trackRequests(page).settled()`).
- A list on the page is capped (for example 20 interviews on Home). Ask for the one day or the one record the test needs, not the whole week.
- A context made with `browser.newContext()` inherits the project's saved login. A logged-out test passes `storageState: { cookies: [], origins: [] }`.
- Give each run its own `--output=<folder>` when two runs overlap. Playwright empties the folder at the start.

## Reporting

- A failed test keeps a full-page screenshot, a trace and (locally) a video.
- Playwright report: `npx playwright show-report playwright-report/`. The screenshot of a failure is in the test's entry.
- Allure results go to `allure-results/`. `yarn allure:serve` needs Java.

## Not covered

The phone and tablet layouts are manual notes in the report. Google sign-in, Google Calendar and booking links need a real Google account and stay manual. Real email delivery is checked only through the mail catcher.

## Running in CI

Every pull request runs the whole suite on a new site. The workflow is `.github/workflows/e2e-tests.yml`. The site is seeded by `ci/seed.py`.

### What is verified, and what is not

Verified before the first CI run (no bench was available, so nothing here ran on a bench):

- The workflow is valid YAML, and every `run` block passes `bash -n`.
- `ci/seed.py` and `ci/mail_flush.py` compile and pass `ruff check` and `ruff format --check` with the repo rules.
- Each doctype the seed creates was created on the QA site through the REST API, with the same fields, and deleted again: User, Employee, Leave Allocation (submitted, and the balance read through `get_leave_details`), Holiday List, Holiday List Assignment (submitted), Leave Type, Email Template (and rendered with the Job Offer fields) and Email Account (with outgoing switched off). Nothing was left behind except Frappe's own logs.
- The two-step role set works. On the QA site a new User lost its roles after the insert (a hook replaced them). The second step restored them exactly. The users then read Interview, Job Applicant and Interview Feedback, and opened `/next-hire` with status 200.
- The field names of Next Hire Settings, HR Settings, System Settings and Custom DocPerm exist on the QA site. They were only read.
- Frappe, ERPNext and HRMS are the exact versions of the QA site (v16.56.0, v16.55.0 and v16.53.2).
- The frontend builds inside a `<bench>/apps/next_hire` folder and writes `public/frontend` and `www/next-hire.html`. It fails in a plain checkout.
- The Summary step (`jq`) works on a `results.json`, and `yarn install --frozen-lockfile` works for this folder.

Only the first CI run can verify:

- `bench init`, `get-app`, `new-site` and `install-app` with these versions and flags, and the MariaDB 11.8 and Mailpit service containers.
- The setup wizard call in `seed.py` on a new site. Its arguments come from reading the Frappe and ERPNext source of those versions.
- That saving the Email Account connects to Mailpit, and that the mail flush loop sends to it (the "Check mail delivery" step tests exactly this).
- The permission rows of `seed.py`. They were not run on the QA site, because that would change its permissions.
- The suite itself on stock permissions. See "Differences from the QA site".
- Timing: four workers on the runner, and the 90 minute limit.

### What a run does

1. `lint` job: `yarn lint`, `yarn format:check` and `node scripts/check-coverage.js` (no `--strict`). The `E2E` job starts only when it passes.
2. `E2E` job: service containers for MariaDB 11.8, two Redis and Mailpit. Python 3.14 and Node 24. `bench init` with Frappe, then `get-app` for ERPNext, HRMS and this app, `yarn build` in the bench copy, `new-site`, `install-app`.
3. `ci/seed.py` finishes the setup wizard and writes the variables of `.env` to a file. The workflow adds the file to the job environment, so no `.env` is needed. The password is made at the start of the job (`openssl rand`) and masked in the log.
4. The web server, realtime, three workers, the scheduler and `ci/mail_flush.py` start. The "Check mail delivery" step queues one mail and waits up to 90 seconds for it in Mailpit.
5. `yarn e2e:tests --config=playwright.ci.config.js --fail-on-flaky-tests` with `E2E_WORKERS=4`. A test that needed its retry fails the run.
6. The summary on the run page lists the passed, failed, flaky and skipped counts and the failed and flaky tests.

Artifacts: `e2e-html-report` (open `index.html`, it holds the screenshots and traces of failures), `e2e-allure-results` and, when the job fails, `e2e-server-logs`. The CI config sets `video: "off"`. A failed test keeps a full-page screenshot and a trace in the HTML report and in the Allure results.

The workflow needs no repository secrets or variables.

### What the seed creates

| Login | Variables | Name | Roles |
| ----- | --------- | ---- | ----- |
| HR Manager | `HR_MANAGER_*` | Maya Whitfield | HR Manager, Leave Approver, Employee |
| HR User | `HR_USER_*` | Owen Carter | HR User, Leave Approver, Employee |
| Interviewer | `INTERVIEWER_*` | Nora Bennett | Interviewer, Employee |
| Interviewer 2 | `INTERVIEWER2_*` | Felix Hartmann | Interviewer, Employee |
| Interviewer 3 | `INTERVIEWER3_*` | Isla Romero | Interviewer, Employee |
| Administrator | `ADMIN_*` | Administrator | |

- Every user has an `@example.com` email, one shared password, `simultaneous_sessions` 10, an Employee record (with the Employee and Company user permissions of stock HRMS) and 12 days of `Paid Time off` for the current calendar year.
- `HR Recruiter` and `Interviewer with Salary Access` are roles of the QA site only. A bare install has neither, so `RECRUITER_*` and `INTERVIEWER_SALARY_*` are not written and their tests skip.
- The switches are `E2E_THROWAWAY_SITE=1`, `MAIL_CATCHER_URL=http://localhost:8025`, `E2E_TIMEZONE=Asia/Kolkata`. `BASE_URL` is `http://localhost:8000`.
- Site: company `Harbor Talent Pvt. Ltd.`, India, INR, time zone Asia/Kolkata, first day of the week Monday, a company holiday list and its assignment (HRMS 16 needs it for a Leave Application).
- Mail: Email Account `E2E Mailpit` (`localhost:1025`, no login) is the default outgoing account. Emails are not muted.
- Next Hire Settings: New for 1 working day, offer expiry 7 days, job offer reminder template `E2E Job Offer Reminder`, default Rejection Reason `E2E Reason`, whose Email Template is `E2E Rejection` (the rejection email).
- HR Settings: the stock interview reminder on, the stock feedback reminder template set, and the hourly feedback reminder off (as on the QA site, so it cannot email a panel member in the middle of a test).
- Permissions copied from the QA site, because stock HRMS lacks them: Interviewer reads and writes Job Applicant, Skill and Staffing Plan, HR User can delete a Job Applicant and a Designation, HR Manager has full rights on Email Template.

### Mail

Next Hire queues its mail with `frappe.sendmail`. Frappe sends the queue from its scheduler, every 4 minutes by default, and only rows older than 10 seconds. `ci/mail_flush.py` runs the flush every 2 seconds, so a test sees its mail in Mailpit about 10 to 12 seconds after the app queued it. A mail test must poll with a timeout of at least 30 seconds, not the default expect timeout.

### Differences from the QA site

The suite was written against the QA site, which has permissions and records that a bare install lacks. These are the likely causes of a first failure:

- Stock permissions. The seed copies the rows listed above. Any other row that the QA site customised (Custom DocPerm) is missing, for example more rights for HR User or HR Manager on a doctype. A test that gets a 403 for a role is the sign.
- User Permissions. The QA site has Employee and Company user permissions on its logins, and so does the seed. It does not copy any other user permission.
- Stock data. The QA site has its own Designations, Departments, Skills and templates, and the tests do not use them (each test makes its own). A fresh site has the ERPNext defaults.
- Leave approver is mandatory in HR Settings, as on the QA site. The seed gives each Employee a leave approver.

### When a run fails

1. Open the run summary, then download `e2e-html-report` and run `npx playwright show-report <folder>` to see the trace of a failed test.
2. A seed failure names the user, role or doctype. The roles check and the access check in `seed.py` fail on purpose with a clear message.
3. A mail failure: read `mail-flush.log` and the worker logs in `e2e-server-logs`.
4. To try the workflow locally, build a bench with the same versions, run the seed with `E2E_PASSWORD` and `E2E_ENV_OUT` set (see the top of `ci/seed.py`), and copy the written file to `.env`.
