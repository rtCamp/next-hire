# Offers page

Route: `/offers`, for users with read on Job Offer. Follows the design's Offers List and Board (Alt B).

## API

`next_hire/api/offers.py`: `get_offers` and `get_offers_count` (with `column`, search, department, designation, approval, Desk filters, sort), `get_offers_summary` (column counts and tiles). Export uses `offer_page`.

| Column             | Offers                                     |
| ------------------ | ------------------------------------------ |
| Draft              | Not submitted, not approved, status not Ready to Send |
| Ready to Send      | Approved, or status Ready to Send |
| Awaiting Response  | Status Awaiting Response (set when the letter is emailed, or by hand) |
| Accepted, Rejected | The candidate's answer                     |
| Cancelled          | Withdrawn or cancelled                     |

Tiles: Waiting for approval (approval on), Ready to send, Awaiting response, Acceptance rate (offers dated in the last 90 days).

## Frontend

- Header: saved layouts (as Jobs) and New offer (`OfferFormDialog`).
- Toolbar: Refresh, search, Department, Designation, Status (list), Approval (approval on), Filter menu, Sort, Columns, Export, List/Board. All in the URL.
- List: Candidate, Status, CTC, Job pay range, Joining, Owner, Updated; checkboxes for bulk Delete (drafts only).
- Board: a column per stage, 10 cards at a time; cards do not drag.
