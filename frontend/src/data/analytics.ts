import { computed } from "vue";
import { toast } from "frappe-ui";
import { copyText } from "./clipboard";
import { isoDate, parseDate, siteToday } from "./format";
import { useQueryJson, useQueryState } from "./query";
import type { Person } from "./people";

// The Analytics pages (Job pipeline, Candidate source, Time to hire) share their filters:
// the period, departments and a hiring manager (one of the job's Hiring Managers). All are in
// the URL, so a view can be shared. `next_hire/api/analytics.py`.

export const ANALYTICS_API = "next_hire.api.analytics.";

export const PERIODS = [
  { label: "30 days", value: "30" },
  { label: "90 days", value: "90" },
  { label: "This year", value: "year" },
] as const;
export type AnalyticsPeriod = typeof PERIODS[number]["value"];

export function useAnalyticsFilters() {
  const period = useQueryState<AnalyticsPeriod>(
    "period",
    "90",
    PERIODS.map((item) => item.value)
  );
  // Departments: a multi-select, a list in the URL.
  const department = useQueryJson<string[]>(
    "department",
    [],
    (value): value is string[] =>
      Array.isArray(value) && value.every((item) => typeof item === "string")
  );
  const hiringManager = useQueryState("hiring_manager");
  const params = computed(() => {
    const today = siteToday();
    const from =
      period.value === "year"
        ? `${today.slice(0, 4)}-01-01`
        : isoDate(
            new Date(
              parseDate(today).getTime() -
                (Number(period.value) - 1) * 86_400_000
            )
          );
    return {
      from_date: from,
      to_date: today,
      department: department.value.length
        ? JSON.stringify(department.value)
        : undefined,
      hiring_manager: hiringManager.value || undefined,
    };
  });
  // "last 90 days", "this year": the end of each page's description.
  const periodLabel = computed(() =>
    period.value === "year" ? "this year" : `last ${period.value} days`
  );
  return { period, department, hiringManager, params, periodLabel };
}

/** Copies the page's link, with its filters, for Share. */
export async function shareLink() {
  if (await copyText(window.location.href)) toast.success("Link copied");
}

/** "+12%" against the previous period, or null without one. */
export function changePercent(
  value: number | null,
  previous: number | null
): number | null {
  if (value == null || !previous) return null;
  return Math.round((100 * (value - previous)) / previous);
}

export type JobPipelineAnalytics = {
  summary: {
    open_jobs: number;
    new_jobs: number;
    active: number;
    applied: number;
    avg_days_open: number | null;
    days_open_target: number;
    overdue: number;
    offers: number | null;
    offers_awaiting: number | null;
  };
  funnel: { stage: string; count: number; conversion?: number | null }[];
  stage_times: { stage: string; avg_days: number; time_limit: number | null }[];
  stages: string[];
  rows: {
    name: string;
    title: string;
    department: string | null;
    /** The job's hiring managers, by user. */
    hiring_managers: string[];
    applied: number;
    stages: Record<string, number>;
    hired: number;
    days_open: number;
    overdue: number;
    health: "stalled" | "at_risk" | "on_track";
  }[];
  hiring_managers: Record<string, Person>;
};

export type SourceRow = {
  key: string;
  source: string;
  applied: number;
  screened: number;
  /** Null when the user cannot read Interview. */
  interviewed: number | null;
  /** Null when the user cannot read Job Offer. */
  offered: number | null;
  hired: number;
  hire_rate: number | null;
  avg_match: number | null;
  avg_days_to_hire: number | null;
};

export type CandidateSourceAnalytics = {
  summary: {
    applicants: number;
    previous_applicants: number;
    hires: number;
    previous_hires: number;
    best_source: { key: string; source: string; hire_rate: number } | null;
    avg_match: number | null;
    fastest_source: { key: string; source: string; days: number } | null;
  };
  rows: SourceRow[];
  totals: Omit<SourceRow, "key" | "source">;
  weeks: { week: string; counts: Record<string, number> }[];
  hiring_managers: Record<string, Person>;
};

export type TimeToHireAnalytics = {
  summary: {
    avg_days: number | null;
    previous_avg_days: number | null;
    median_days: number | null;
    previous_median_days: number | null;
    avg_fill_days: number | null;
    previous_avg_fill_days: number | null;
    acceptance: number | null;
    offers_accepted: number | null;
    offers_answered: number | null;
    hires: number;
    previous_hires: number;
    target_days: number;
  };
  trend: { week: string; average: number | null; median: number | null }[];
  steps: { step: string; avg_days: number; target_days: number | null }[];
  departments: {
    department: string | null;
    hires: number;
    avg_days: number | null;
  }[];
  slowest: {
    name: string;
    title: string;
    department: string | null;
    days_open: number;
    stuck_in: string | null;
    overdue: number;
  }[];
  fill_target_days: number;
  hiring_managers: Record<string, Person>;
};
