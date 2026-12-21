# Contributing to Next Hire

Thank you for helping. This page explains how to report a problem, set up your machine, and send a pull request.

## Report a bug or ask for a feature

1. Search the [open issues](https://github.com/rtCamp/next-hire/issues) first. Add to an issue that already exists instead of opening a new one.
2. Open a [new issue](https://github.com/rtCamp/next-hire/issues/new/choose) and choose a template:
   - **Bug report**: the steps to reproduce, what you expected, what happened, and screenshots.
   - **Feature request**: the problem it solves, mockups or references, and the acceptance criteria.
3. Give your versions of Frappe, ERPNext, Frappe HR and Next Hire.

Do not report a security problem in a public issue. Follow [SECURITY.md](SECURITY.md).

## Set up your machine

1. Install Next Hire on a bench with ERPNext and Frappe HR. See [Install the app](README.md#install-the-app).
2. Start the frontend dev server. See [docs/development.md](docs/development.md#frontend-dev-server).
3. Read [docs/](docs/README.md) before you change the app. It has the architecture, access control and frontend rules.

### Install pre-commit

Every contributor must turn on pre-commit. It checks and formats each commit before Git records it.

1. Install pre-commit:

   ```bash
   pip install pre-commit
   ```

   On macOS you can use `brew install pre-commit` instead.

2. Turn it on for this repository:

   ```bash
   cd apps/next_hire
   pre-commit install
   ```

3. Run it once on all files to check your setup:

   ```bash
   pre-commit run --all-files
   ```

Pre-commit runs these hooks:

- File checks: trailing whitespace, merge conflict markers, and valid Python, JSON, TOML and YAML
- ruff: Python lint and format
- prettier: frontend format
- eslint: frontend lint

If a hook changes a file, add the file again and commit again. Do not skip the hooks with `--no-verify`.

### Checks before you push

```bash
cd frontend && yarn lint && yarn type-check
bench --site [site-name] run-tests --app next_hire
```

## Make your change

1. Fork the repository, or make a branch if you have write access.
2. Branch off the latest `develop`:

   ```bash
   git fetch upstream
   git checkout -b feat/short-name upstream/develop
   ```

3. Name the branch `feat/<slug>`, `fix/<slug>`, `chore/<slug>` or `docs/<slug>`.
4. Keep one concern per branch.

### Commit messages

Use [Conventional Commits](https://www.conventionalcommits.org/): `<type>(<scope>): <description>`. The scope is optional.

| Type | Use for |
|---|---|
| `feat` | A new feature |
| `fix` | A bug fix |
| `docs` | Documentation only |
| `refactor` | A code change that does not change behavior |
| `perf` | A speed improvement |
| `test` | Tests only |
| `style` | Formatting only |
| `build`, `ci`, `chore` | Build, CI and upkeep |

Examples:

```
feat: add a board view to the Candidates page
fix(calendar): keep the picked day after a reschedule
```

For a breaking change, add `!` after the type, or a `BREAKING CHANGE:` footer.

Sign your commits: `git commit -S`. Set it once with `git config commit.gpgsign true`.

## Open a pull request

1. Push your branch and open a pull request against `develop`.
2. Write the title as a Conventional Commit. A check fails the pull request if it is not.
3. Fill in every section of the [pull request template](.github/PULL_REQUEST_TEMPLATE.md):
   - **Description**: what the change does and why.
   - **Relevant Technical Choices**: what reviewers must know about the code.
   - **Testing Instructions**: the steps that QA follows to test the change.
   - **Additional Information**: links and other context.
   - **Screenshot/Screencast**: required for a UI change.
   - **Checklist**: tick each item, or write NA.
4. Link the issue: `Fixes #123` or `Partially addresses #123`.
5. Update the docs in the same pull request when you change the architecture, access control or a page. Each page has a `README.md` in `frontend/src/pages/<page>/`.

A maintainer reviews the pull request. Push new commits to answer review comments. Do not force-push or amend commits that a reviewer has already seen.

## AI coding agents

Agents read [AGENTS.md](AGENTS.md). It has the same rules as this page, and the repository conventions.
