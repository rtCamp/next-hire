import { reactive, ref } from "vue";
import { useCachedCall } from "./call";
import type { Person } from "./people";
import type { SortOption } from "./sort";
import type { StageKind } from "./status";
import type { DataTableColumn } from "../components/DataTable.vue";
import type { LayoutSetup } from "./layouts";

const API = "next_hire.api.candidates.";

/** Calls one Candidates endpoint, and again every time its params change. See `useCachedCall`. */
export function useCandidatesCall<T>(
  method: string,
  params: () => Record<string, unknown>,
  enabled?: () => boolean
) {
  return useCachedCall<T>(API + method, params, enabled);
}

export type NextStep = {
  kind: "interview" | "feedback" | "offer";
  label: string | null;
  date: string | null;
};

export type Candidate = {
  name: string;
  applicant_name: string;
  designation: string | null;
  /** The candidate's job and company now. */
  current_title: string | null;
  current_company: string | null;
  job_opening: string | null;
  job_title: string | null;
  status: string;
  source: string | null;
  /** The candidate's stage in their job's pipeline. */
  stage: string | null;
  /** What that stage is in the pipeline, for its badge color (`STAGE_THEMES`). */
  stage_kind: StageKind | null;
  /** How well the resume matches the job, 0 to 100; null when nothing could score it. */
  match_score: number | null;
  /** Days past the stage's time limit; null when in time or without a limit. */
  overdue_days: number | null;
  applied_on: string;
  last_activity: string;
  next_step: NextStep | null;
  owner: Person | null;
};

/** The line under a candidate's name: their job and company now ("Product Manager at
 * Acme"), else the designation they applied for. */
export function candidateSubtitle(
  row: Pick<Candidate, "current_title" | "current_company" | "designation">
): string | null {
  const { current_title: title, current_company: company } = row;
  if (title && company) return `${title} at ${company}`;
  return title || company || row.designation;
}

export type MatchTier = "green" | "blue" | "amber" | "gray";
export function matchTier(score: number): MatchTier {
  if (score >= 90) return "green";
  if (score >= 50) return "blue";
  return score >= 25 ? "amber" : "gray";
}

export const GOOD_MATCH = 70;

export type Candidates = { has_more: boolean; rows: Candidate[] };

export type Stages = {
  stages: { status: string; count: number }[];
  active: number;
  /** The Closed statuses of Next Hire Settings, in the order of `stages`. */
  closed: string[];
};

export type JobOptions = {
  total: number | null;
  jobs: { name: string; title: string }[];
};

export type SortValue =
  | "last_activity"
  | "applied"
  | "name"
  | "rating"
  | "match"
  | "status"
  | "stage"
  | "job";

export const SORTS: readonly SortOption<SortValue>[] = [
  { value: "last_activity", label: "Last Updated On", order: "desc" },
  { value: "applied", label: "Created On", order: "desc" },
  { value: "name", label: "Applicant Name", order: "asc" },
  { value: "rating", label: "Applicant Rating", order: "desc" },
  { value: "match", label: "Match Score", order: "desc" },
  { value: "status", label: "Status", order: "asc" },
  { value: "stage", label: "Stage", order: "asc" },
  { value: "job", label: "Job Opening", order: "asc" },
];

export type CandidateList = { params: Record<string, unknown>; index: number };

/** The `get_candidates` parameters a list passes to the candidate it opens (`?list=`). */
const LIST_PARAMS = [
  "job",
  "status",
  "search",
  "conditions",
  "sort",
  "order",
  "overdue",
  "all_jobs",
];

export function candidateRoute(
  name: string,
  list?: CandidateList
): { name: string; params: { name: string }; query?: Record<string, string> } {
  const route = { name: "Candidate", params: { name } };
  if (!list) return route;
  const params = Object.fromEntries(
    LIST_PARAMS.filter(
      (key) => list.params[key] != null && list.params[key] !== ""
    ).map((key) => [key, list.params[key]])
  );
  return {
    ...route,
    query: { list: rememberList(params), i: String(list.index) },
  };
}

// The list a candidate was opened from is kept in this browser, and the URL holds only
// its short key (`?list=k3f9a`), so the link stays readable. Someone without the key
// (another person, cleared storage) sees the candidate without Previous and Next.
const LISTS_KEY = "next-hire:candidate-lists";
const MAX_LISTS = 50;
/** Lists kept for this page load only, when storage refuses them. */
const sessionLists: Record<string, Record<string, unknown>> = {};

function readLists(): Record<string, Record<string, unknown>> {
  try {
    const saved = JSON.parse(localStorage.getItem(LISTS_KEY) ?? "null");
    if (saved && typeof saved === "object" && !Array.isArray(saved))
      return saved;
  } catch {
    // Blocked or broken storage: no list is known.
  }
  return {};
}

export function appliedRoute(from: string, to: string) {
  return {
    name: "Candidates",
    query: {
      scope: "all",
      filters: JSON.stringify([["creation", "between", `${from},${to}`]]),
    },
  };
}

/** A short key for a list's parameters: the same list always gets the same key. */
function listKey(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  // A letter first: an all-digit key would sort ahead of the others and break the order.
  return "l" + (hash >>> 0).toString(36);
}

/** Keep a list's parameters in this browser and return its key; the newest 50 are kept. */
export function rememberList(params: Record<string, unknown>): string {
  const key = listKey(JSON.stringify(params));
  const lists = readLists();
  delete lists[key];
  lists[key] = params;
  const keys = Object.keys(lists);
  for (const old of keys.slice(0, Math.max(0, keys.length - MAX_LISTS)))
    delete lists[old];
  try {
    localStorage.setItem(LISTS_KEY, JSON.stringify(lists));
  } catch {
    // Storage full or blocked: Previous and Next work until the page reloads.
    sessionLists[key] = params;
  }
  return key;
}

// The page each list was last shown on (its URL, with the filters, page size and view),
// by list key, for this page load: the Candidate page's breadcrumb goes back to it.
const listOrigins = new Map<string, string>();

export function rememberListOrigin(key: string, path: string): void {
  listOrigins.set(key, path);
}

export function listOrigin(key: string): string | undefined {
  return listOrigins.get(key);
}

/**
 * The list parameters behind `?list=`: a key kept in this browser, or the JSON that older
 * links carry. Null when neither is known.
 */
export function recallList(value: string): Record<string, unknown> | null {
  if (value.startsWith("{")) {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? parsed
        : null;
    } catch {
      return null;
    }
  }
  return readLists()[value] ?? sessionLists[value] ?? null;
}

/** GET a list's parameters, `start` and `limit`: a page of its candidates, names only. */
export const GET_CANDIDATE_NAMES = API + "get_candidate_names";

/** A candidate's name in a page of a list, for Previous and Next. */
export type CandidateNameRow = { name: string; applicant_name: string };

// The Candidate page's Previous and Next read the list it was opened from 20 names at a
// time (`pages/candidate/utils/neighbors.ts`). The pages are kept here, by
// "<list params>|<page number>", so any change to a candidate can drop them.
export const candidateNamePages = reactive(
  new Map<string, CandidateNameRow[]>()
);
/** Bumped each time the pages are dropped, so an open Candidate page reads its page again. */
export const candidateListsVersion = ref(0);

/** Drop every list's names: a candidate changed or a list reloaded, so the order may have. */
export function forgetCandidateLists(): void {
  candidateNamePages.clear();
  candidateListsVersion.value++;
}

/**
 * Where a panelist evaluates an interview: the candidate's Evaluation tab with the
 * Evaluate modal open (`evaluate`). The scorecard link copies it.
 */
export function evaluateRoute(applicant: string, interview: string) {
  return {
    ...candidateRoute(applicant),
    query: { tab: "evaluation", evaluate: interview },
  };
}

/** POST `names`: the stages and statuses the bulk dialogs offer for those candidates. */
export const GET_BULK_OPTIONS = API + "get_bulk_options";
/** POST `names`, `field` (status or custom_nh_stage), `value`, `send_emails`. */
export const BULK_UPDATE = API + "bulk_update";
/** POST `names`, `stage`, `scheduled_on`, `from_time`, `to_time`, `send_emails`. */
export const BULK_SCHEDULE = API + "bulk_schedule";
/** GET with `reason` its email template, and with `name` too the email that candidate gets. */
export const GET_REJECTION_OPTIONS = API + "get_rejection_options";
/** POST `names`, `reason`, `send_email`: status Rejected with the reason. */
export const REJECT = API + "reject";

export type RejectionOptions = {
  /** Any rejection reason exists; the picker searches them itself. */
  has_reasons: boolean;
  /** Next Hire Settings' Default Rejection Reason: the dialog starts with it, when set. */
  default_reason: string | null;
  /** The reason this answer is for. */
  reason: string | null;
  /** The reason's email template, else the Default Rejection Reason's of Next Hire Settings. */
  template: string | null;
  /** The user may email candidates: the email preview and "Reject and email". */
  can_email: boolean;
  email: {
    /** The reason this preview is for. */
    reason: string;
    to: string | null;
    template: string;
    subject: string;
    message: string;
  } | null;
  email_error: string | null;
};
export type RejectResult = BulkResult & {
  changed: string[];
  /** Already rejected: left as they were, with no second email. */
  skipped: string[];
  emailed: number;
};

/** At most this many candidates in one bulk action (`MAX_BULK_CANDIDATES`). */
export const MAX_BULK_CANDIDATES = 200;

/** What a delete takes with a candidate, and what keeps them (the Delete dialog). */
export const CANDIDATE_DELETE_NOTE =
  "Their stage history and notes go with them. A candidate who still has an interview, a job offer or a referral is kept: delete or cancel those first.";

export type BulkOptions = {
  /** The stages of the candidates' jobs, in pipeline order. */
  stages: {
    stage: string;
    candidates: number;
    interview_types: string[];
    /** A job's row for the stage has a candidate or team email template. */
    has_email: boolean;
  }[];
  statuses: string[];
  total: number;
};

/** What a bulk action did. `failed` lists each candidate it could not change, with why. */
export type BulkResult = { failed: { name: string; error: string }[] };

/** The candidate list's columns, in the default order. */
export const CANDIDATE_COLUMNS: DataTableColumn[] = [
  { key: "candidate", label: "Candidate", width: "minmax(11rem,1.7fr)" },
  { key: "role", label: "Role", width: "minmax(9.375rem,1.2fr)" },
  { key: "stage", label: "Stage", width: "8rem" },
  { key: "status", label: "Status", width: "7.5rem" },
  { key: "source", label: "Source", width: "7rem" },
  { key: "applied", label: "Applied", width: "6rem" },
  { key: "next_step", label: "Next step", width: "minmax(10rem,1.5fr)" },
  { key: "last_activity", label: "Last activity", width: "6.5rem" },
  { key: "owner", label: "Owner", width: "8rem" },
];

/** What a saved layout of the Candidates page keeps. */
export const CANDIDATES_LAYOUT: LayoutSetup = {
  page: "Candidates",
  keys: ["job", "scope", "overdue", "view", "q", "filters", "sort", "order"],
  columns: CANDIDATE_COLUMNS.map((column) => column.key),
  fixed: ["candidate"],
  storageKey: "candidates",
};
