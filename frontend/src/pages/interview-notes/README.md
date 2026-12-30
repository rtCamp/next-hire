# Interview Notes

The list of Interview Notes records the user may see: one per interview, with the Google Meet transcript and recording link copied after the call. A row opens the interview's notes page (`../interview-note/`).

## Endpoints (`next_hire/api/interview_notes.py`)

- `GET get_notes_list(search, conditions, limit, offset)`: one page, newest call first. Each row has the interview's candidate, job, round, date and time, panel, provider, and whether it has a recording and a summary. `search` matches a candidate's name or ID, or the interview ID. `conditions` are the Filter menu's rows on Interview Notes fields.
- `GET get_notes_count(search, conditions, exact)`: the count for the table footer.

## Rules

- Lists follow the Interview Notes permission rule: HR staff see all; anyone else only interviews they are on the panel of, or jobs they are a hiring manager of (`permissions.py`, `query_permissions.py`).
- Search, filters and page length are in the URL (`q`, filter rows), and a row's link keeps them.
