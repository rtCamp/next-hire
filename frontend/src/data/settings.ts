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
  offer_letter_print_format: string | null;
  offer_approval: number | null;
  offer_approval_reminder_days: number | null;
  offer_approvers: OfferApprover[];
  default_rejection_reason: string | null;
  email_account: string | null;
  stage_email_mode: string | null;
  closed_statuses: string | null;
  feedback_alerts: number | null;
  default_pipeline_template: string | null;
  job_approval: number | null;
  job_self_approval: number | null;
  job_approval_reminder: number | null;
  job_approval_reminder_days: number | null;
  job_review_reminder: number | null;
  job_review_months: number | null;
  interview_day_start: string | null;
  interview_day_end: string | null;
  slot_interval: string | null;
  candidate_interview_template: string | null;
  booking_link_template: string | null;
  assignment_stage: string | null;
  assignment_status: string | null;
  assignment_missed_reason: string | null;
  careers_site_url: string | null;
  careers_job_path: string | null;
  referral_parameter: string | null;
};

export type OfferApprover = {
  step_name: string;
  approver_type: string;
  role: string | null;
  user: string | null;
};

export type ReminderValues = {
  interview_enabled: number;
  interview_template: string | null;
  remind_before: string | null;
  feedback_enabled: number;
  feedback_template: string | null;
};

export type FunnelStep = {
  step_name: string;
  stages: string[];
};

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

export async function saveSetting(
  method: string,
  params: Record<string, unknown>,
  done = "Saved",
  failed?: (message: string) => void
): Promise<boolean> {
  try {
    await call(method.includes(".") ? method : API + method, params);
    toast.success(done);
    refreshAll();
    return true;
  } catch (error) {
    if (failed) failed(errorMessage(error) || "Could not save");
    else showError(error, "Could not save");
    return false;
  }
}
