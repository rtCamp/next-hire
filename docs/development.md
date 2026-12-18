# Development

## Local bench

Any bench with Frappe, ERPNext and HRMS works. With Frappe Manager:

```
fm start <site>
docker exec -u frappe <frappe-container> bash -lc 'cd /workspace/frappe-bench && bench --site <site> <command>'
```

The web server does not reload Python files. Restart the site after a Python change.

## Frontend dev server

1. Copy `frontend/.env.example` to `frontend/.env` and set `VITE_SITE_NAME` and `VITE_SITE_PORT` (Frappe Manager: your site and `80`).
2. Run `yarn dev` from the repo root.
3. Open `http://<site>:5173/next-hire`.

Without `.env` the dev server has no API proxy and every call fails.

## Checks before a commit

```
uvx ruff check next_hire
uvx ruff format next_hire
cd frontend && yarn lint && yarn type-check && npx vite build
```

## Tests

The tests create users and records, so run them on a separate test site:

```
bench --site <test-site> run-tests --app next_hire
bench --site <test-site> run-tests --module next_hire.tests.test_hooks
```

Each test file names its own command in its first lines. `test_hooks.py` checks that every hook path resolves, every module imports, doc events follow the skeleton, and whitelisted methods live in `api/` with explicit HTTP methods.

## Known problems

- The app shows "cannot reach the server" and APIs return 417 "App next_hire is not installed": the site database was replaced. Run `bench --site <site> install-app next_hire`.
- A guest still sees the app after a change to `www/next_hire.py`: restart the site.
- The dev server prints `Could not run 'bench list-app-sites'`: frappe-ui's banner runs bench on the host. Ignore it.
- `Could not resolve "#utils/..."` from Vite: keep the frappe-ui subpaths excluded in `optimizeDeps` in `vite.config.ts`.
- A sidebar icon does not show: its `lucide-*` name is not a full string literal in `src/`.
- `yarn build` fails with `indexHtmlPath is required in buildConfig options`: the frappe-ui Vite plugin finds the app only inside a bench, at `<bench>/apps/next_hire`. Build from the bench copy of the app. The CI workflows do this.

## End-to-end tests

The Playwright suite is in `tests/e2e`. Its [README](../tests/e2e/README.md) explains the roles, the `.env` file and how to write a test.

Run it against a site you can throw away, because the tests create and delete records:

```
cd tests/e2e
yarn install
npx playwright install chromium
cp .env.example .env    # then fill it in
yarn e2e:tests
```

CI runs the suite on a new site, on GitHub-hosted runners. The job is in `.github/workflows/_e2e.yml`, and two workflows call it:

- `e2e-pr.yml` runs the tests tagged `@pr` on every pull request that is not a draft. A failed or flaky test fails the check.
- `e2e-full.yml` runs the whole suite. It is started by hand (Actions > E2E (full suite) > Run workflow) and takes an optional `grep`. Its daily schedule is commented out until the suite is green on develop.

The job:

1. A `lint` job runs ESLint, Prettier and the test id check on the suite.
2. The `E2E` job installs Frappe, ERPNext, HRMS and this app on the runner, builds the frontend inside the bench copy of the app, and creates the site `test_site`.
3. `tests/e2e/ci/seed.py` finishes the setup wizard and creates the logins, their Employee records, the mail account and the Settings values. It writes the variables of `.env` for the run.
4. The site runs with a web server, three workers, the scheduler and Mailpit. `tests/e2e/ci/mail_flush.py` sends the Email Queue every 2 seconds, so mail reaches Mailpit about 10 seconds after the app queues it.
5. The suite runs with `playwright.ci.config.js`, and stops 15 minutes before the job timeout so the report is always written. The run keeps the HTML report, with the screenshots and traces of the failures, as an artifact (`e2e-report-pr` or `e2e-report-full`). Open it with `npx playwright show-report <folder>`.

The versions of Frappe, ERPNext and HRMS are in the `env` block of `_e2e.yml` and `unit-tests.yml`. Change them together, and with the QA site. The seed values and the logins are written in the docstring of `seed.py`. The workflow needs no secrets, because the password of the run is made at the start of the job.

Change `seed.py` when the suite needs another baseline record, and change `_e2e.yml` when the setup of the app changes (a new required app, a new build step).
