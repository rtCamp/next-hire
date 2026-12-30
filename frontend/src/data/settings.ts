import { ref } from "vue";
import { call, toast } from "frappe-ui";
import { refreshAll, useCachedCall } from "./call";
import { usePagedCall } from "./paged";
import { errorMessage, showError } from "./notify";

const API = "next_hire.api.settings.";

export type SettingsValues = {
  fresh_days: number | null;
  offer_expiry_days: number | null;
  offer_reminder_template: string | null;
  /** The Rejection Reason of a candidate rejected without one (automated jobs, Desk). */
  default_rejection_reason: string | null;
  email_account: string | null;
  stage_email_mode: string | null;
  closed_statuses: string | null;
  feedback_alerts: number | null;
  /** A new job without stages gets the stages of this Interview Pipeline Template. */
  default_pipeline_template: string | null;
  job_approval: number | null;
  job_self_approval: number | null;
  job_approval_reminder: number | null;
  job_approval_reminder_days: number | null;
  job_review_reminder: number | null;
  job_review_months: number | null;
  /** The first start time Schedule interview offers, "HH:MM:SS". */
  interview_day_start: string | null;
  /** Interviews end by this time, "HH:MM:SS". */
  interview_day_end: string | null;
  /** Minutes between the start times offered: "15", "30" or "60". */
  slot_interval: string | null;
  /** The Email Template of the candidate's interview emails; empty sends the built-in one. */
  candidate_interview_template: string | null;
  /** The Email Template Send in Scheduling links sends; empty sends the built-in one. */
  booking_link_template: string | null;
  interview_transcripts: number | null;
  interview_notes_keep_days: number | null;
  /** Entering this Interview Stage starts the job's assignment. */
  assignment_stage: string | null;
  /** The Job Applicant status a candidate gets on entering the assignment stage. */
  assignment_status: string | null;
  /** The Rejection Reason for a candidate still in the assignment stage after their deadline. */
  assignment_missed_reason: string | null;
  /** https://careers.example.com, without a trailing slash. Empty hides the careers links. */
  careers_site_url: string | null;
  /** "/job/{name}/": {name} is the Job Opening ID, {route} its route. */
  careers_job_path: string | null;
  /** The query parameter of a referral link, such as "ref". */
  referral_parameter: string | null;
};

export type ReminderValues = {
  interview_enabled: number;
  interview_template: string | null;
  /** HH:MM:SS. */
  remind_before: string | null;
  feedback_enabled: number;
  feedback_template: string | null;
};

/** One step of the Recruitment Funnel, in funnel order. */
export type FunnelStep = {
  step_name: string;
  stages: string[];
};

/** A part is null when the user cannot read its doctype. */
export type Settings = {
  settings: SettingsValues;
  can_write: boolean;
  /** The stock HRMS interview and feedback reminders, from HR Settings. */
  reminders: (ReminderValues & { can_write: boolean }) | null;
  stages: {
    /** Every Interview Stage. The rows come a page at a time from `useStages`. */
    total: number;
    can_create: boolean;
    can_write: boolean;
    can_delete: boolean;
  } | null;
  funnel: { rows: FunnelStep[]; can_write: boolean } | null;
  /** The site's Job Applicant statuses, for the Assignment status and Closed statuses pickers. */
  applicant_statuses: string[];
};

export type Stage = { name: string; description: string | null };

/** Stages a list or menu loads at a time. The rest load on Show more or come from a search. */
export const STAGE_PAGE = 20;

/** GET only: `search`, `limit`, `offset`. Answers `{ total, rows: Stage[] }`. */
export const GET_STAGES = API + "get_stages";

/** Interview Stages that match `search`, a page at a time, in the order they were added. */
export function useStages(search: () => string) {
  return usePagedCall<{ total: number; rows: Stage[] }>(
    GET_STAGES,
    () => ({ search: search() }),
    ref(STAGE_PAGE)
  );
}

export function useSettings(enabled: () => boolean = () => true) {
  return useCachedCall<Settings>(API + "get_settings", () => ({}), enabled);
}

/** Runs a settings write, with a success toast. Returns false when it fails, and gives the
 * error to `failed` (shown in the dialog) or else as a toast. */
export async function saveSetting(
  method: string,
  params: Record<string, unknown>,
  done = "Saved",
  failed?: (message: string) => void
): Promise<boolean> {
  try {
    await call(method.includes(".") ? method : API + method, params);
    toast.success(done);
    // Every page on screen shows the new setting, without a reload.
    refreshAll();
    return true;
  } catch (error) {
    if (failed) failed(errorMessage(error) || "Could not save");
    else showError(error, "Could not save");
    return false;
  }
}
