# Setup pages

Route `/setup/<path>`, under Setup in the sidebar. One list page per record a job needs: Branch, Skill, Designation, Interview Type, Interview Question, Interview Pipeline Template, Email Template and Rejection Reason. With frappe_appointment installed, Appointment Group and User Appointment Availability show too. Rules for every page are in [docs/architecture.md](../../../../docs/architecture.md) and [docs/frontend.md](../../../../docs/frontend.md).

## What it shows

- One `index.vue` serves every page. The route's `meta.setup` names the doctype, and `SETUP_PAGES` in `src/data/setup.ts` lists them.
- Each page has the doctype's exact name everywhere: sidebar, title, New button, empty state and dialog.
- Columns: the name, up to 4 In List View fields, and Last updated.
- Search, Filter and Sort stay in the URL ([docs/frontend.md](../../../../docs/frontend.md#filters)).
- A row opens the record in `components/setup/RecordDialog.vue`. `?open=<name>` opens it from a link.
- Interview Type has an Evaluation form button that opens `components/evaluation/FormSetupDialog.vue`.

## Endpoints

- `GET next_hire.api.records.get_records(doctype, search, conditions, sort, order, limit, offset)`: one page of records.
- `GET next_hire.api.records.get_records_count`: the count for the same filters, after the rows load.
- `GET next_hire.api.records.get_record_form` and `POST save_record`, `submit_record`, `cancel_record`: the record dialog.
- `POST frappe.desk.reportview.delete_items`: bulk delete, in batches of 10.
- `GET next_hire.api.calendar.get_booking_panel_check`: the note on an Interview Type whose booking page members differ from its interviewers.

## Rules

- A page shows only for users who can read its doctype (`APP_DOCTYPES` in the boot data).
- The boot data sends `can_read`, `can_write`, `can_create`, `can_delete`, `can_submit` and `can_cancel` per doctype. The New button and bulk actions follow them.
- Bulk delete checks each record's permission and runs its hooks. Records still linked to others stay selected, and a toast names them.
- The field a doctype is named after is read only on a saved record: a save would not rename it.
- `openRecord(doctype, name)` in `data/recordDialog.ts` opens the same dialog from other pages, for records with no page of their own.
