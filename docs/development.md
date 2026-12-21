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
