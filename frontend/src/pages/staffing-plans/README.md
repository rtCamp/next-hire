# Staffing Plans page

Route `/staffing-plans`, under Planning in the sidebar, for users who can read Staffing Plan. Rules for every page are in [docs/architecture.md](../../../../docs/architecture.md) and [docs/frontend.md](../../../../docs/frontend.md).

## What it shows

A paged list of the stock HRMS Staffing Plans: the positions a company plans to fill per designation for a period. A job follows a plan through its `staffing_plan` field. A row opens the plan in the shared record dialog (`components/setup/RecordDialog.vue`). `?open=<name>` opens a plan from a link.

## Endpoints

- `GET next_hire.api.staffing.get_plans(state, search, conditions, limit, offset)`: one page of plans, latest period first, with `has_more`.
- `GET next_hire.api.staffing.get_plans_count`: the count for the same filters, after the rows load.
- `next_hire.api.records` (`get_record_form`, `save_record`, `submit_record`, `cancel_record`): the form.
- `frappe.client.delete`: delete a draft.

## Calculations

- State: Draft, Submitted or Cancelled, from `docstatus`.
- Positions: the plan's vacancies, summed over its designations.
- Budget: the stock `total_estimated_budget`, in the company's default currency.
- Jobs: Job Openings that link to the plan. Empty when the user cannot read Job Opening.

## Rules

- Search matches part of the plan name or department. `%` and `_` match themselves.
- On save, each row gets the current employees and open jobs of its designation, as Desk does.
- A submitted plan is read only. Submit, Delete and Cancel ask first.
- A cancelled plan not yet replaced has Amend (`records.amend_record`): a draft copy named `<plan>-1` with the same rows.
