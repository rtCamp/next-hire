# Next Hire — AI agents guide

Entry point for AI coding agents (Claude Code, Copilot, Cursor, Codex, Zed, Aider, etc.). `CLAUDE.md` is a symlink to this file.

Opensource recruitment / ATS built on top of **Frappe HRMS** and **ERPNext**. Backend is a Frappe app (`next_hire`); frontend is a Vue 3 + frappe-ui SPA mounted at `/next-hire`.

**Read [docs/](docs/README.md) before you start.** It records the architecture, access control, frontend status and local setup. Update it in the same PR when you change any of those. Each page also has a `README.md` in its folder (`frontend/src/pages/<page>/`) with its endpoints and calculations; put page details there, not in `docs/architecture.md`.

---

## 1. Repo layout

```
next_hire/
├── next_hire/              # Frappe app (Python), rtCamp frappe-skeleton layout
│   ├── hooks.py            # app registration; paths point into the folders below
│   ├── install.py          # after_install, custom fields, property setters, indexes
│   ├── migrate.py          # after_migrate
│   ├── permissions.py      # has_permission hooks
│   ├── query_permissions.py # permission_query_conditions hooks
│   ├── api/                # whitelisted endpoints, one file per area
│   ├── doc_events/         # one file per doctype, functions named after the event
│   ├── tasks/              # scheduled jobs
│   ├── utils/              # shared logic; utils/constants.py, utils/integrations/
│   ├── next_hire/doctype/  # Next Hire's own doctypes
│   ├── patches/            # DB migration patches
│   ├── public/js/          # Desk form scripts
│   ├── www/                # the /next-hire page
│   └── tests/              # Python integration tests
├── frontend/               # Vue 3 SPA (frappe-ui, Vite, TS)
│   └── src/                # main.ts, router.ts, pages/, components/, data/
├── docs/                   # architecture, access control, frontend, performance, setup — read first
├── .claude/skills/         # symlinks to .agents/skills (Frappe skills)
├── .agents/skills/         # Frappe/skills + anything else we install
├── skills-lock.json        # pinned skill versions
└── pyproject.toml          # Python/ruff config (Python 3.14, Frappe 16)
```

Required apps (declared in `next_hire/hooks.py`): `frappe/erpnext`, `frappe/hrms`.

## 2. Dev commands

Backend (Python, from a `frappe-bench`):
```
bench --site <site> install-app next_hire
bench --site <site> migrate
bench --site <site> console
bench run-tests --app next_hire
```

Frontend (from the repo root):
```
yarn dev              # Vite dev server
yarn build            # production build
yarn lint             # ESLint
cd frontend && yarn type-check
```

Lint / format Python:
```
ruff check next_hire
ruff format next_hire
```

Pre-commit is wired up (`.pre-commit-config.yaml`): file checks, ruff, prettier and eslint. Install once with `pre-commit install`.

## 3. Skills available in this repo

Installed via `npx skills add frappe/skills` (see `skills-lock.json`). All symlinked under `.claude/skills/`:

| Skill | When to use |
|---|---|
| `frappe-app-dev` | **Default for all backend work** — DocTypes, controllers, APIs, hooks, permissions, background jobs, caching, testing, Vue/frappe-ui frontend. |
| `code-style` | Any code edit — baseline conventions (prefer `frappe-app-dev` for Frappe-specific). |
| `frappe-code-review` | Before opening a PR; also runs on `/code-review`. |
| `ui-design` | Vue component layout, visual polish, spacing/typography. |
| `technical-writing` | Commit messages, PR descriptions, release notes, docs edits. |

Add a skill: `npx skills add frappe/skills --skill <name>` from the repo root.

## 4. Do

- **Use the installed skills.** `frappe-app-dev` for backend, `ui-design` for frontend polish, `frappe-code-review` before PRs, `technical-writing` for prose.
- **Reuse before building.** Check stock ERPNext/HRMS first — consulting-driven, not development-driven.
- **Install cleanly on bare HRMS.** The app must work on any `erpnext` + `hrms` bench.
- **Permission-check every whitelisted API.** `@frappe.whitelist()` + `frappe.has_permission(...)` — don't bypass with raw SQL.
- **Run tests before finishing a change.** `bench run-tests --app next_hire` and `cd frontend && yarn type-check`.
- **Follow the skeleton layout.** Whitelisted methods only in `api/`, doc events in `doc_events/<doctype>.py`, scheduled jobs in `tasks/`, shared logic in `utils/`. See [docs/architecture.md](docs/architecture.md#backend-layout).
- **Keep pipeline stages dynamic per Job Opening.**
- **Attribute candidate activity to the real Website User**, not "Guest" / "Administrator".
- **Compute derived scores**, don't let users enter both overall and per-question.
- **Use frappe-ui components and design tokens.** No hardcoded colors/spacing in Vue.
- **Use frappe-ui components as they ship.** Where a design and a component differ, the component wins. frappe-ui has no Kanban, so boards copy CRM's KanbanView. Corners stay at `rounded-4` or less, and text stays on the frappe-ui scale (no `leading-*`, `tracking-*` or `font-bold`). See [docs/frontend.md](docs/frontend.md#border-radius).
- **Right-align every number in a table.** Counts, amounts, days and sizes take `align: "right"`. Rating stars take `"center"`. Text and dates stay left. See [docs/frontend.md](docs/frontend.md#tables).
- **Keep page state in the URL.** Tabs, filters, search, sort, date ranges and views use `useQueryState` / `useQueryJson`, so every view can be shared. See [docs/frontend.md](docs/frontend.md#page-state-in-the-url).
- **Keep every list bounded.** Paged lists, menus that load the top 10 and search the rest, grouped queries. See [docs/performance.md](docs/performance.md).
- **Show every wait and every error.** A loading state gets a skeleton, a spinner or a button's `loading`. A failed request shows a toast through `showError`. See [docs/frontend.md](docs/frontend.md#wait-states-and-errors).

## 5. Don't

- Don't edit **Frappe / ERPNext / HRMS core** files — override via hooks / doctype customization.
- Don't commit `site_config.json`, `.env`, API keys, or any secrets.
- Don't change **migrations or fixtures** without review.
- Don't add a hard dependency on apps outside `frappe`, `erpnext`, `hrms`. A plain Python package from PyPI is fine when it is imported only where it is used, so the app installs and runs without it being set up (for example the `anthropic` SDK, imported only when Match scoring calls Claude).
- Don't depend on private or company-specific apps. Optional integrations use open-source apps only (for example `frappe_appointment`), behind a `frappe.get_installed_apps()` check.
- Don't short-circuit permissions with raw SQL or `ignore_permissions=True` without justification.
- Don't hardcode interview stages, roles, or workflow states anywhere in UI or API.

## 6. Conventions

- Python 3.14, Frappe 16, tabs for Python indentation (ruff format), double quotes.
- Frontend: Vue 3 `<script setup>` + TS, frappe-ui components first, Tailwind for custom layout.
- Frontend folders: `src/components/` holds only components that more than one page uses. A page with its own parts is a folder, `src/pages/<page>/index.vue`, with its `components/` and `utils/` beside it (see `src/pages/dashboard/`). Move code to the shared folders only when a second page needs it. See [docs/architecture.md](docs/architecture.md#where-frontend-code-goes).
- Constants (doctype names, routes, fixed values) live in `next_hire/utils/constants.py` and `frontend/src/constants.ts`. Import them; do not repeat the literal string. See [docs/architecture.md](docs/architecture.md#constants).
- Naming: custom fields on Frappe, ERPNext or HRMS doctypes use the `custom_nh_` prefix. Next Hire's own doctypes and their fields use plain names (`Stage Log`, `stage`, `email`, `type`). See [docs/architecture.md](docs/architecture.md#naming).
- Commit messages: Conventional-ish (`feat:`, `fix:`, `chore:`). pre-commit will stop you otherwise.

## 7. Git & PR rules

**Before starting work**
- Run `git status` first — never discard uncommitted changes without stashing (`git stash -u`).
- `git fetch upstream` and branch off the latest `main` (or the active feature trunk, e.g. `feat/redesign`).

**Branches**
- `feat/<slug>`, `fix/<slug>`, `chore/<slug>`, `docs/<slug>`. Keep slugs short and kebab-case.

**Commits — Conventional Commits (enforced on PR title via [.github/workflows/pr-title.yml](.github/workflows/pr-title.yml))**
- Format: `<type>(<scope>)?: <description>` — scope optional.
- Types: `feat`, `fix`, `docs`, `refactor`, `style`, `perf`, `test`, `build`, `ci`, `chore`.
- Breaking change: append `!` after type/scope and/or add a `BREAKING CHANGE:` footer.
- Sign commits: `git commit -S` (set once: `git config commit.gpgsign true`).
- Never `--no-verify` or `--amend` published commits.

**Pull Requests**
- Fill in every section of [.github/PULL_REQUEST_TEMPLATE.md](.github/PULL_REQUEST_TEMPLATE.md): Description, Relevant Technical Choices, Testing Instructions, Screenshot/Screencast (for UI), Checklist.
- Link the issue: `Fixes #<n>` / `Partially addresses #<n>`.
- Keep PRs focused — one concern per PR.
- Run `/code-review` (invokes `frappe-code-review`) before requesting review.

**Hygiene**
- Don't commit stray lockfiles. This repo uses `yarn` at the root; a stray `package-lock.json` or `pnpm-lock.yaml` is not part of the build.
- Don't commit `site_config.json`, `.env`, API keys, or build artifacts.

## 8. API conventions

- One file per functional area in `next_hire/api/`. Not one file per doctype.
- Decorate with `@frappe.whitelist()`. Use `allow_guest=False` by default — guest access must be a conscious choice.
- Permissions: let Frappe's doctype permissions enforce access. Don't short-circuit with raw SQL unless you've validated access via `frappe.has_permission(...)`.
- Return plain dicts/lists. Keep response shape stable; version via a new endpoint, not a breaking change.
- Translate user-facing strings with `_("…")`.
