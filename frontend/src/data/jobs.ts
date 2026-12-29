import { call } from "frappe-ui";
import { useCachedCall } from "./call";
import { showError } from "./notify";
import { JobState, type JobStateName } from "../constants";
import type { Person } from "./people";
import type { DataTableColumn } from "../components/DataTable.vue";
import type { LayoutSetup } from "./layouts";

const API = "next_hire.api.jobs.";

/** Calls one Jobs endpoint, and again every time its params change. See `useCachedCall`. */
export function useJobsCall<T>(
  method: string,
  params: () => Record<string, unknown> = () => ({}),
  enabled?: () => boolean
) {
  return useCachedCall<T>(API + method, params, enabled);
}

/** The candidate numbers are null when the user cannot read the doctype they count. */
export type JobRow = {
  name: string;
  title: string;
  state: JobStateName;
  department: string | null;
  location: string | null;
  work_mode: string | null;
  employment_type: string | null;
  vacancies: number;
  days_open: number;
  last_activity: string | null;
  applied: number | null;
  active: number | null;
  filled: number | null;
  /** Candidates per active status. */
  status_counts: Record<string, number> | null;
  /** Candidates who applied within the New window of Next Hire Settings. */
  new: number | null;
  interviewed: number | null;
  offered: number | null;
  priority: string | null;
  job_type: string | null;
  hiring_managers: Person[];
  team: TeamMember[];
};

export type TeamMember = Person & { role: "manager" | "panel" };

export type Jobs = {
  has_more: boolean;
  statuses: string[];
  departments: string[];
  rows: JobRow[];
};

export type JobsSummary = {
  tabs: {
    all: number;
    open: number;
    closed: number;
    draft: number;
    approved: number;
  };
  openings: number;
  approval: boolean;
};

/** Candidates of all open jobs. Null when the user cannot read Job Applicant. */
export type CandidateTotals = {
  filled: number | null;
  active: number | null;
};

/** Where a job is: "Pune, India · Hybrid", "Remote", or the place alone. */
export function placeLabel(
  location: string | null | undefined,
  workMode: string | null | undefined
): string {
  return [location, workMode].filter(Boolean).join(" · ");
}

/** "Engineering · Pune, India · Hybrid · Full-time", from the parts that are set. */
export function jobMeta(job: JobRow, ...extra: string[]): string {
  return [
    job.department,
    placeLabel(job.location, job.work_mode),
    job.employment_type,
    ...extra,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The Job page of a Job Opening. */
/** What a delete takes with a job, and what keeps it (the Delete dialog). */
export const JOB_DELETE_NOTE =
  "A job that still has candidates, a staffing plan row or other linked records is kept: close it instead to stop applications.";

export function jobRoute(name: string) {
  return { name: "Job", params: { name } };
}

export const OPEN_JOBS_ROUTE = {
  name: "Jobs",
  query: { state: JobState.OPEN },
};

export type JobDates = Record<string, Record<string, string | null>>;

export function canMove(
  state: JobStateName,
  to: JobStateName,
  approval: boolean
): boolean {
  if (to === JobState.CLOSED) return state !== JobState.CLOSED;
  return state !== JobState.OPEN && (!approval || state === JobState.CLOSED);
}

/** Opens or closes jobs. Returns the jobs changed, the dates of the closed ones and the
 * status of those opened from Draft or Approved, for Undo */
export async function setJobsState(
  names: string[],
  state: JobStateName,
  restore?: JobDates
): Promise<{ changed: string[]; dates: JobDates }> {
  try {
    const result = await call<{
      changed: string[];
      failed: { name: string; error: string }[];
      dates: JobDates;
    }>(API + "set_state", { names, state, restore });
    if (result.failed.length) {
      showError(
        result.failed.map((row) => `${row.name}: ${row.error}`).join(" "),
        `Could not change ${result.failed.length} jobs`
      );
    }
    return { changed: result.changed, dates: result.dates ?? {} };
  } catch (error) {
    showError(error, "Could not change the jobs");
    return { changed: [], dates: {} };
  }
}
export const JOB_COLUMNS: DataTableColumn[] = [
  { key: "title", label: "Job Title", width: "minmax(10rem,1.6fr)" },
  { key: "state", label: "Status", width: "5.5rem" },
  { key: "priority", label: "Priority", width: "5rem" },
  { key: "openings", label: "Openings", width: "5.5rem", align: "right" },
  { key: "statuses", label: "Applicant status", width: "minmax(9.5rem,1.4fr)" },
  { key: "new", label: "New", width: "4rem", align: "right" },
  { key: "days_open", label: "Days open", width: "4.5rem", align: "right" },
  { key: "team", label: "Hiring team", width: "5.5rem" },
  { key: "last_activity", label: "Last activity", width: "minmax(6rem,0.6fr)" },
];

/** What a saved layout of the Jobs page keeps. */
export const JOBS_LAYOUT: LayoutSetup = {
  page: "Jobs",
  keys: ["state", "q", "department", "designation", "filters", "sort", "order"],
  columns: JOB_COLUMNS.map((column) => column.key),
  fixed: ["title"],
  storageKey: "jobs",
};
