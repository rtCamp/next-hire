import { call, toast } from "frappe-ui";
import type { ActivityCategories } from "../../../data/activity";
import { OfferApprovalStatus } from "../../../constants";
import { refreshAll } from "../../../data/call";
import { showError } from "../../../data/notify";
import type { StatusTheme } from "../../../data/status";

const API = "next_hire.api.offers.";

export const GET_OFFER = API + "get_offer";
export const GET_OFFER_LETTER = API + "get_offer_letter";
export function letterPdfUrl(name: string): string {
  return `/api/method/${API}download_offer_letter?name=${encodeURIComponent(
    name
  )}`;
}

export type OfferLetter = {
  html: string | null;
  error: string | null;
  print_format: string;
};

export const GET_WAITING_OFFERS = API + "get_waiting_offers";

export type Person = {
  user: string;
  full_name: string;
  image: string | null;
  designation: string | null;
};

export type OfferFields = {
  name: string;
  amended_from: string | null;
  job_applicant: string | null;
  applicant_name: string;
  applicant_email: string;
  company: string;
  status: string;
  docstatus: number;
  offer_date: string | null;
  offer_valid_till: string | null;
  designation: string | null;
  department: string | null;
  grade: string | null;
  employment_type: string | null;
  branch: string | null;
  reports_to: string | null;
  reports_to_name: string | null;
  date_of_joining: string | null;
  currency: string | null;
  number_format: string;
  salary_structure: string | null;
  base: number | null;
  variable: number | null;
  ctc: number | null;
  gross: number | null;
  ctc_breakup: {
    fixed_components: string;
    per_cycle: number | null;
    yearly: number | null;
    is_summary: number;
  }[];
  probation_period_days: number | null;
  notice_period_during_probation: number | null;
  notice_number_of_days: number | null;
  working_hours: number | null;
  job_offer_term_template: string | null;
  select_terms: string | null;
  offer_terms: { offer_term: string; value: string | null }[];
  owner: string;
  creation: string;
  modified: string;
};

export type ApprovalState =
  | "Approved"
  | "Sent back"
  | "Waiting"
  | "Not asked"
  | "Not needed";

export type ApprovalStep = {
  index: number;
  step_name: string;
  approver_type: string;
  role: string | null;
  state: ApprovalState;
  people: (Person & { state: ApprovalState })[];
  /** People not listed. */
  more: number;
  decided_by: string | null;
  decided_on: string | null;
  note: string | null;
  /** The step waits but nobody may approve it. */
  nobody: boolean;
};

export type Approval = {
  enabled: boolean;
  status: string | null;
  step: number;
  steps: ApprovalStep[];
  asked_by: Person | null;
  asked_on: string | null;
  sent_back: boolean;
  can_request: boolean;
  can_decide: boolean;
  is_maker: boolean;
};

export const OFFER_ACTIVITY_CATEGORIES: ActivityCategories = {
  all: { label: "All", kinds: [] },
  progress: { label: "Progress", kinds: ["created", "approval", "submitted"] },
  changes: { label: "Changes", kinds: ["change"] },
  emails: { label: "Emails", kinds: ["email"] },
  notes: { label: "Notes", kinds: ["note"] },
};

export type OfferPage = {
  offer: OfferFields;
  owner: Person | null;
  can_see_pay: boolean;
  candidate: {
    name: string;
    applicant_name: string;
    lower_range: number | null;
    upper_range: number | null;
    currency: string | null;
    source: string | null;
    current: string | null;
    notice_period: number | null;
    interviews: number | null;
    average_rating: number | null;
    /** The verdict most of the panel gave (Strong yes, Yes, No, Strong no). */
    verdict: string | null;
    can_open: boolean;
  } | null;
  job: {
    name: string;
    job_title: string;
    lower_range: number | null;
    upper_range: number | null;
    currency: string | null;
    salary_per: string | null;
    number_format: string;
    can_open: boolean;
  } | null;
  approval: Approval | null;
  letter: { print_format: string; letter_head: string | null };
  can_email: boolean;
  can_edit: boolean;
  statuses: string[];
  can_withdraw: boolean;
  /** Withdrawn after it was sent (cancelled), not a discarded draft. */
  was_sent: boolean;
  can_revise: boolean;
  can_submit: boolean;
};

export type WaitingOffer = {
  name: string;
  applicant_name: string;
  designation: string | null;
  step_name: string;
  asked_by: string | null;
  since: string;
};

export const OFFER_TABS = [
  "overview",
  "details",
  "letter",
  "activity",
] as const;
export type OfferTab = typeof OFFER_TABS[number];

export const STATE_THEMES: Record<ApprovalState, StatusTheme> = {
  Approved: "green",
  "Sent back": "red",
  Waiting: "amber",
  "Not asked": "gray",
  "Not needed": "gray",
};

export function approvalBadge(
  approval: Approval | null
): { label: string; theme: StatusTheme } | null {
  if (!approval) return null;
  if (approval.status === OfferApprovalStatus.WAITING)
    return { label: "Pending approval", theme: "amber" };
  if (approval.status === OfferApprovalStatus.SENT_BACK)
    return { label: "Sent back", theme: "red" };
  if (approval.status === OfferApprovalStatus.APPROVED)
    return { label: "Approved", theme: "green" };
  return approval.enabled
    ? { label: "Not sent for approval", theme: "gray" }
    : null;
}

export async function offerAction(
  method:
    | "request_approval"
    | "approve"
    | "send_back"
    | "submit_offer"
    | "set_offer_status",
  params: Record<string, unknown>,
  done: string
): Promise<boolean> {
  try {
    await call(API + method, params);
    toast.success(done);
    refreshAll();
    return true;
  } catch (error) {
    showError(error, "Could not update the offer");
    return false;
  }
}
