# Performance

These rules keep pages fast on a site with hundreds of thousands of applicants. Follow them for every new endpoint, list, menu and card.

```mermaid
sequenceDiagram
  participant Page
  participant API
  Page->>API: rows (limit + 1, offset)
  API-->>Page: rows, has_more
  Page->>API: count, only when has_more
  API-->>Page: count, capped at 1000
  Page->>API: next page on Load More
```

## Server

- Every list endpoint takes `limit` and `offset`, capped by `page_size` (100, or 2500 for Jobs and Candidates). It reads `limit + 1` rows and returns `has_more`, not a total.
- Sort and page in the database. End every sort on `name`, so pages never repeat or skip a row.
- The count is its own endpoint (`list_count`), stops at 1000 and the footer shows "1000+". The page asks for it only after the rows load and only when there is more than one page.
- A menu loads the top 10 to 20 records by a cheap column and searches the rest on the server. The selected record is always included. Menus show no counts.
- Count with one grouped query (`count`, `count_by` in `utils/__init__.py`), never one query per row. Read data beside the rows only for the names on the page.
- Filter applicants of open jobs with the `in_open_jobs` subquery.
- A `frappe.qb` query skips permissions: build it with `frappe.qb.get_query(..., ignore_permissions=False)` or add the conditions yourself.
- `INDEXES` in `install.py` lists the indexes on HRMS tables. Add one only for a query that runs on every page load, and check with `EXPLAIN` that the database uses it.
- One endpoint per card or per thing that changes on its own, so a filter reloads only its own card.
- Analytics endpoints cache their result in Redis for 10 minutes per user and filters. The permission check runs before the cache.

## Frontend

- `usePagedCall` loads one page at a time. Never grow a single request's `limit`.
- `useCachedCall` shows the last answer for the same params at once and refreshes in the background. Use its `enabled` option to load a slow number after the list.
- Watch plain values, not new arrays or objects, or every URL change sends the request again.
- Search waits 300 ms after the last key.
- Long tables pass `rowHeight` to `DataTable`, which renders only the visible rows.
- A card the user cannot read is not rendered, so it sends no request.

## Measure

Time a new endpoint on a large site with `bench --site <site> execute` before you ship it. Most endpoints should answer in under 0.3 s.
