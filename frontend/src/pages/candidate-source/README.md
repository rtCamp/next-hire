# Candidate source page

Route `/candidate-source`, under Analytics. It shows which channels bring applicants and which bring hires. Rules for every page are in [docs/architecture.md](../../../../docs/architecture.md) and [docs/frontend.md](../../../../docs/frontend.md).

## What it shows

- Tiles: applicants, hires, best hire rate, average match, fastest source.
- Each source's share of applicants and of hires, side by side.
- Applicants per week by source, over the last 12 weeks of the period.
- Source quality: the funnel and the outcome per source. Export downloads this table.

The header (`components/analytics/AnalyticsHeader.vue`) is shared by the three Analytics pages. It holds the period, department and hiring manager filters, which stay in the URL.

## Endpoint

- `GET next_hire.api.analytics.get_candidate_sources(from_date, to_date, department, hiring_manager)`: the whole page in one answer.

## Calculations

- The cohort is the candidates of the matching jobs who applied in the period.
- Source: the candidate's Source, else their UTM source, else "Not set". The 5 largest sources show by name, the rest as Other. A source named Other is counted with the rest. Rows carry a `key` ("other", "not_set" or the source name) and a translated label.
- Hire: an Employee links to the application and its date of joining is today or earlier.
- Best hire rate: the highest share of applicants hired, among sources with at least 5 applicants.
- Funnel steps: Applied, Screened (past the job's first stage), Interviewed, Offered, Hired.

## Rules

- The endpoint reads with the user's permissions. Interviewed and Offered show a dash for a user who cannot read Interview or Job Offer.
- The server caches the result for 10 minutes per user and filters.
- The "?" tips (`components/InfoTip.vue`) explain each number. Update them when a calculation in `api/analytics.py` changes.
