# Access control

Next Hire uses the standard Frappe doctype permissions. It has no role map of its own. To change who sees what, change the role permissions in the Role Permissions Manager, not the code.

## How a page load is checked

```mermaid
flowchart TD
  A[Browser opens /next-hire/...] --> B{Logged in?}
  B -- no --> L[302 to /login]
  B -- yes --> C{System User and reads Job Applicant or Interview?}
  C -- no --> P[Frappe permission error]
  C -- yes --> D[Page loads with boot data]
  D --> E{route.meta.doctype in can_read?}
  E -- no --> N[No access, same URL]
  E -- yes --> F[Page renders and calls its APIs]
  F --> G[Each API checks permission again on the server]
```

The UI checks only keep the screen clean. The real guard is on the server: any user can call an API directly.

## Boot data

`www/next_hire.py: get_boot` sends:

- the user (`user`, `full_name`, `first_name`, `user_image`) and the CSRF token,
- `can_read`, `can_write`, `can_create`, `can_delete`, `can_submit`, `can_cancel`: Frappe's own boot lists, cut down to `APP_DOCTYPES`,
- `hr_staff`: the user has an HR role (System Manager, HR Manager or HR User),
- `frappe_appointment`: the app is installed,
- `frappe_comment_xt`: the app is installed (replies to notes),
- `time_zone`: the site's time zone, which every interview time uses.

The frontend reads it through `src/data/boot.ts`: `canRead`, `canWrite`, `canCreate`, `canReadAll`. On the dev server, `main.ts` gets the same data from `get_context_for_dev` (developer mode only).

## Rules

- Hide a card with `v-if="canRead(DocType.X)"` when it shows another doctype, so it never calls its API.
- A user without an HR role is a panel member. Home shows them only the interviews they are on and the feedback they owe.
- Next Hire gives the Interviewer role level 0 read on Job Applicant and Job Opening (`install.make_permissions`), so a panel member opens the candidate and gives feedback in the app. It has no email permission, so Next Hire's pages and APIs hide email and phone; Frappe's standard REST API still returns them, as they are level 0 fields. A site that already has an Interviewer rule keeps its own.
- Next Hire gives the Interviewer role no permission level 1 rule, so panel members never see private job fields.
- A user without Job Opening read sees no Jobs pages, job links, Job filter or Top matches.
- Panel members see an interview's status. Only a System Manager, an HR Manager, the candidate's owner or a hiring manager of the job may set Cleared or Rejected (`utils/feedback.py`, `validate_decision`). In the app, only these users get the status menu.
- The Dashboard and the Analytics pages are for HR staff only (HR User, HR Manager, System Manager): the route has `hrOnly` and the endpoints use `requires_hr_staff`.
- A job's Timeline and Activity, with approval notes, need write permission on the job.
- Field permission levels apply. The Candidate page sends expected salary only to users who can read its level, and email and phone only to users with the email permission on the applicant.
- Add candidate, the talent pool and their reads need create on Job Applicant. Schedule interview and its options need write on Interview and on the Job Applicant.
- With frappe_comment_xt, a note or reply follows its visibility (everyone, mentioned users, or only the writer), as in Desk.
- Stage Log and Status Log follow their Job Applicant: a user reads a log only when they can read its applicant (`permissions.py`, `query_permissions.py`). They are deleted with the applicant.
- An Interview Notes record is read by HR staff, the interview's panel and the job's hiring managers only (`permissions.py`, `query_permissions.py`). Stock HRMS lets the Interviewer role read every Interview, so the rule does not follow the Interview. Only HR staff and the meeting organizer add the meeting notes (`can_add_meeting_notes`). With Settings > Interviews > Take interview notes off, every Interview Notes page and API answers Not found (`check_notes_enabled`). Records are deleted with their interview or applicant, and after the hiring decision once Settings > Interviews > Keep Interview Notes For passes (0 keeps them).
- Job Opening is not an entry doctype, because many sites give it Guest read for a job board.
- Job Applicant's `source_name` ignores user permissions, so HR can open candidates referred by any employee.

## Add a protected page

1. Add the doctype to `APP_DOCTYPES` in `next_hire/utils/constants.py` and to `DocType` in `frontend/src/constants.ts`, if it is not there.
2. Add the route in `frontend/src/router.ts` with `meta: { doctype: DocType.X }`. Add `nav: { label, icon }` for a sidebar item.
3. `App.vue` shows No access for any route whose doctype the user cannot read. Nothing else is needed.

## Add an API

Use the standard Frappe APIs for documents and lists when they can do the job. A custom API goes in `next_hire/api/<area>.py` and must:

1. Use `@frappe.whitelist(methods=["GET"])` for a read or `methods=["POST"]` for an action.
2. Check `frappe.has_permission(doctype, ptype, throw=True)` before it reads anything.
3. Read through `frappe.get_list`. A `frappe.qb` count or group-by skips permissions, so add the permission query conditions to it.
4. Return only the fields the page needs.

`get_context_for_dev` is the only guest API.

Tests: `test_boot.py` covers the page gates, `test_permissions.py` the panel member's candidates, `test_stage_log.py` and `test_status_log.py` the log permissions, `test_hooks.py` the whitelist rules.
