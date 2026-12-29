# Frontend

Vue 3 `<script setup>` + TypeScript, frappe-ui and Tailwind. The design canvas sets layout and content. Where a board and a frappe-ui component differ, the component wins.

```mermaid
flowchart LR
  R[router.ts: routes, sidebar, guard] --> A[App.vue: shell, No access, error page]
  A --> P[pages/&lt;page&gt;/index.vue]
  P --> C[useCachedCall / usePagedCall in src/data]
  C --> API[next_hire.api.*]
```

## App shell

- `App.vue` wraps the app in `FrappeUIProvider` and `DesktopShell`, and keys each page by route name and params, so another record mounts a fresh page.
- `AppSidebar.vue` copies the CRM and Helpdesk sidebar. Route order is sidebar order.
- Records the hiring flow creates have no list page. An Interview opens on the Calendar, feedback on the candidate's Evaluation tab, a Job Offer in the record dialog.
- A route with `meta.layout: "blank"` has no sidebar. A route with `meta.fill` fills the height and scrolls its own parts (Jobs, Candidates).
- Every page works at 375px and 768px. On a phone the sidebar is a drawer. Use Tailwind breakpoints first, and `isPhone` / `isNarrow` from `data/screen.ts` only when the markup must change.
- A global error handler (`data/error.ts`) shows `ErrorPage.vue` for render and route errors. A failed API call shows a toast, not the error page.

## Page state in the URL

Every tab, filter, search, sort, date range and view lives in the URL query.

- Use `useQueryState(key, default, allowed?)` for a string and `useQueryJson(key, default, isValid?)` for structured values (`src/data/query.ts`). They use `router.replace` and leave defaults out.
- Never trust URL values: pass the allowed values or a shape check.
- A search box is `DebouncedInput.vue`: it writes the URL 300 ms after the last key.
- The page size (`?rows=`) is in the URL. Open menus, dialogs and loaded "Load More" pages are not.

## Wait states and errors

- A card or table with no data yet shows its skeleton (`DataState`, `DataTable`).
- New params over old data: the content dims under a spinner.
- "Load More" and action buttons use their `loading` prop.
- Bind `pending`, `refreshing` and `fetching` from `useCachedCall`; do not add a second loading flag.
- Every failed request goes through `showError` (`src/data/notify.ts`), which shows the server's message. An ended session shows one "Log in" toast.
- Never catch an error and do nothing.

## Filters

Every list page keeps its quick filters and has a Filter menu with every filter Desk's list view offers for that doctype.

- `get_filter_meta` sends the fields and Desk's operators. The menu rows go to the server as `conditions`, and the server checks each one again (`field_filters`).
- Negative operators keep empty values, as Desk does.
- Search text is literal: `%` and `_` are not wildcards.
- Pickers load the first 5 to 10 records and search the rest on the server.

## Tables

- Every data table uses `components/DataTable.vue` (frappe-ui `List`): sticky header, resizable columns, skeleton rows.
- Right-align numbers (counts, amounts, days). Center rating stars. Text and dates stay left.
- Show money in its currency's number format: the API sends `number_format`, and the page uses `formatNumber` (`data/format.ts`).
- Lists load page by page with `usePagedCall`. Totals show once: on the tabs and in the footer.
- Every list toolbar starts with a Refresh button.

## Border radius

frappe-ui uses `rounded-1` to `rounded-9`. The old names (`rounded`, `rounded-md`, `rounded-lg`) do not exist and render square.

- Cards, panels, rows and board cards use `rounded-4`. Small marks use `rounded-1` or `rounded-2`. `rounded-full` is for avatars and dots.
- Do not use `rounded-5` and above, or arbitrary values.

## Typography

- Use the frappe-ui scale as it ships: `text-xs` to `text-xl`, `font-medium`, `font-semibold`. No `leading-*`, `tracking-*` or `font-bold`.
- A doctype list page is named exactly as the doctype: "Branch", not "Branches".

## Other rules

- frappe-ui components first. Tailwind only for layout. Design tokens only, no hard-coded colors or spacing.
- Default button variant (subtle) everywhere. Only the page's main action is `solid`. No `outline`.
- Links to Desk open in a new tab. Build them with `deskUrl` (`src/data/desk.ts`).
- frappe-ui has no Kanban. The Candidates board copies CRM's `KanbanView`.
- Icons are `lucide-<name>` classes. Keep the names as full string literals in `src/`, so Tailwind generates them.
- `src/env.d.ts` must not declare `module '*.vue'`.
