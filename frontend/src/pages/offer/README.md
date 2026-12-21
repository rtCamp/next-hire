# Offer page

Route: `/offers/:name`. Opened from Offers, the Candidate page (View job offer), Home and notifications. Layout follows the design's "Offer · Alt B" boards.

## API

`next_hire/api/offers.py`. Access: read on the Job Offer, or an approver of it.

| Endpoint                                                | What it does                                                                                        |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `get_offer(name)`                                       | The offer, candidate card, job range, approval (null when approval is off), letter and permissions  |
| `get_activity(name, limit, kinds)`                      | Activity, in the Candidate page's shape                                                             |
| `get_offer_letter(name)`, `download_offer_letter(name)` | The letter as HTML or PDF: the offer's print format, else Settings > Offers, else Job Offer Classic |
| `request_approval`, `approve`, `send_back` (POST)       | The approval actions                                                                                |
| `submit_offer`, `set_offer_status` (POST)               | Submit (approved only), and the candidate's answer by hand                                          |
| `withdraw_offer`, `revise_offer` (POST)                 | Cancel an offer not accepted; make a new draft of it (Amend)                                        |

## Frontend

- Header: name (links to the candidate), status (on a sent offer, a menu of every Job Offer status: Draft disabled, Cancelled opens Withdraw), approval badge, facts, and progress steps (vertical on phones). Actions: the approval action, Email or Resend offer letter, Submit; "…" holds Revise, Withdraw and Open in Desk. Revise, Withdraw, Submit and marking Accepted or Rejected ask first.
- Tabs stick to the top on scroll. Details tab: every field of Desk's form (other apps' fields too); Desk's tabs listed on the left (`?section=`, a red count for required fields left empty), one at a time on the right, edited in place; Save and Discard sit at the top of the form card, Save active once a field changed; once sent, only the fields allowed after submit stay editable, as in Desk. New offer and Create job offer use `components/offers/OfferFormDialog.vue`: Desk's tabs as steps with a progress bar, a fixed height, errors in the dialog.
- Overview: Compensation, Candidate, Offer summary, Terms; Offer letter and Approval on the right. Fields other apps add show on the Details tab; empty read-only fields follow System Settings > Hide Empty Read-Only Fields, as in Desk.
- Offer letter tab: the letter in a sandboxed frame, PDF download.
- Activity: the shared `components/activity/ActivityFeed.vue`, the offer's audit trail: approval events, emails, notes, and every save's field changes from the Version history (Next Hire turns on Track Changes for Job Offer). Filters: Progress, Changes, Emails, Notes.
- Email offer letter works as Desk's (HRMS): subject, covering note and letter PDF, on a submitted offer only. Submit asks next whether to email the letter. Withdrawing an offer the candidate had opens an email to them.

## Who is told

The Job Offer events in `next_hire/doc_events/job_offer.py` run the same from Next Hire and from Desk. Each notice is in-app and by email.

- Request approval: step 1's approvers. Each approval: the next step's approvers, or the requester after the last step.
- Send back: the requester.
- Pay or terms changed on a waiting or approved offer (`on_update`): approval starts again at step 1, and step 1's approvers are told. The person who made the change cannot approve it.
- Withdraw, Desk Discard or Desk Cancel (`on_cancel`, `on_discard`): a Withdrawn log row, marked as sent for a cancel (the progress steps read it). A discarded draft gets no row when approval is off and it has no log; Revise's cancel gets none. If the offer was waiting, its approval ends and that step's approvers are told.
- Delete (`on_trash`): the approvers of a waiting step are told, without a link.
- Revise: nobody. The new draft waits for Request approval.
