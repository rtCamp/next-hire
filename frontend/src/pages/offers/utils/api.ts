import type { DataTableColumn } from "../../../components/DataTable.vue";
import type { LayoutSetup } from "../../../data/layouts";
import type { StatusTheme } from "../../../data/status";
import type { SortOption } from "../../../data/sort";
import { formatMoneyRange } from "../../../data/format";
import { payBand } from "../../../data/pay";
import { OfferApprovalStatus } from "../../../constants";
import type { Person } from "../../offer/utils/api";

const API = "next_hire.api.offers.";

export const GET_OFFERS = API + "get_offers";
export const GET_OFFERS_COUNT = API + "get_offers_count";
export const GET_OFFERS_SUMMARY = API + "get_offers_summary";

export type OfferColumnKey =
  | "draft"
  | "ready"
  | "awaiting"
  | "accepted"
  | "rejected"
  | "cancelled";

export type OfferColumn = {
  key: OfferColumnKey;
  label: string;
  description: string;
  theme: StatusTheme;
};

export const OFFER_COLUMNS: OfferColumn[] = [
  {
    key: "draft",
    label: "Draft",
    description: "Being written or in approval",
    theme: "gray",
  },
  {
    key: "ready",
    label: "Ready to Send",
    description: "Approved, not sent yet",
    theme: "blue",
  },
  {
    key: "awaiting",
    label: "Awaiting Response",
    description: "Sent to the candidate",
    theme: "amber",
  },
  {
    key: "accepted",
    label: "Accepted",
    description: "The candidate said yes",
    theme: "green",
  },
  {
    key: "rejected",
    label: "Rejected",
    description: "Declined by the candidate",
    theme: "red",
  },
  {
    key: "cancelled",
    label: "Cancelled",
    description: "Withdrawn or cancelled",
    theme: "gray",
  },
];
export const COLUMN_KEYS = OFFER_COLUMNS.map((column) => column.key);
export const COLUMN_BY_KEY = Object.fromEntries(
  OFFER_COLUMNS.map((column) => [column.key, column])
) as Record<OfferColumnKey, OfferColumn>;

export const APPROVAL_OPTIONS = [
  { value: "", label: "Any approval" },
  { value: "not_asked", label: "Not sent for approval" },
  { value: "waiting", label: "Pending approval" },
  { value: "sent_back", label: "Sent back" },
  { value: "approved", label: "Approved" },
];
export const APPROVAL_KEYS = APPROVAL_OPTIONS.map((option) => option.value);

export const OFFER_SORTS: SortOption[] = [
  { value: "last_updated", label: "Last Updated On", order: "desc" },
  { value: "offer_date", label: "Offer Date", order: "desc" },
  { value: "joining", label: "Date of Joining", order: "asc" },
  { value: "ctc", label: "CTC", order: "desc" },
  { value: "candidate", label: "Applicant Name", order: "asc" },
];

export type PayRange = {
  lower: number | null;
  upper: number | null;
  currency: string | null;
  per: string | null;
  number_format: string;
};

export type OfferRow = {
  name: string;
  job_applicant: string | null;
  applicant_name: string;
  designation: string | null;
  department: string | null;
  status: string;
  docstatus: number;
  column: OfferColumnKey;
  approval_status: string | null;
  waiting_step: string | null;
  my_turn: boolean;
  ctc: number | null;
  currency: string | null;
  number_format: string;
  offer_date: string | null;
  date_of_joining: string | null;
  modified: string;
  owner: Person;
  job: string | null;
  pay_range: PayRange | null;
};

export type Offers = { has_more: boolean; rows: OfferRow[] };

export type OffersSummary = {
  columns: Record<OfferColumnKey, number>;
  approval_enabled: boolean;
  waiting_approval: number;
  waiting_for_me: number;
  ready: number;
  accepted: number;
  answered: number;
  acceptance_days: number;
};

export const OFFER_TABLE_COLUMNS: DataTableColumn[] = [
  { key: "candidate", label: "Candidate", width: "minmax(16rem, 2fr)" },
  { key: "status", label: "Status", width: "12rem" },
  { key: "ctc", label: "CTC / yr", width: "9rem", align: "right" },
  { key: "pay_range", label: "Job pay range", width: "13rem" },
  { key: "joining", label: "Joining", width: "8rem" },
  { key: "owner", label: "Owner", width: "11rem" },
  { key: "updated", label: "Updated", width: "8rem" },
];

export const OFFERS_LAYOUT: LayoutSetup = {
  page: "Offers",
  keys: [
    "view",
    "status",
    "approval",
    "q",
    "department",
    "designation",
    "filters",
    "sort",
    "order",
  ],
  columns: OFFER_TABLE_COLUMNS.map((column) => column.key),
  fixed: ["candidate"],
  storageKey: "offers",
};

/** The job's pay range of an offer row, with its period. */
export function payRangeLabel(row: OfferRow): string | null {
  const range = row.pay_range;
  return range
    ? formatMoneyRange(
        range.lower,
        range.upper,
        range.currency,
        range.number_format,
        range.per
      )
    : null;
}

export function bandCheck(
  row: OfferRow
): { label: string; theme: StatusTheme } | null {
  return row.pay_range ? payBand(row.ctc, row.currency, row.pay_range) : null;
}

export function approvalLabel(
  row: OfferRow
): { label: string; theme: StatusTheme } | null {
  if (row.docstatus !== 0) return null;
  if (row.my_turn) return { label: "Your approval", theme: "amber" };
  if (row.approval_status === OfferApprovalStatus.WAITING)
    return {
      label: row.waiting_step
        ? `Waiting: ${row.waiting_step}`
        : "Pending approval",
      theme: "amber",
    };
  if (row.approval_status === OfferApprovalStatus.SENT_BACK)
    return { label: "Sent back", theme: "red" };
  if (row.approval_status === OfferApprovalStatus.APPROVED)
    return { label: "Approved", theme: "green" };
  return null;
}

export function offerRoute(name: string) {
  return { name: "Offer", params: { name } };
}
