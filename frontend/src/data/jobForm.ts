import { defineAsyncComponent, ref } from "vue";
import type { Person } from "./people";
import { showError } from "./notify";

const API = "next_hire.api.jobs.";
export const GET_JOB_FORM = API + "get_job_form";
export const UPDATE_JOB = API + "update_job";
export const CREATE_JOB = API + "create_job";
export const GET_DESIGNATION_SKILLS = API + "get_designation_skills";
export const GET_PIPELINE_TEMPLATE = API + "get_pipeline_template";

export type JobFormTab =
  | "details"
  | "description"
  | "stages"
  | "application"
  | "assignment";

export type StageRow = {
  name?: string;
  stage: string | null;
  time_limit: number | null;
  interview_type: string | null;
  team: string | null;
  candidate_email_template: string | null;
  team_email_template: string | null;
};

export type TeamPerson = {
  email: string;
  name?: string;
  image?: string | null;
  kind?: "user" | "employee";
};

/** The time limits a stage offers, in days (0 is none), as on the Job Detail board. */
export const TIME_LIMITS = [0, 3, 5, 7, 14, 21];

/** "5 days", or "No time limit". */
export function timeLimitLabel(days: number | null): string {
  if (!days) return "No time limit";
  return days === 1 ? "1 day" : `${days} days`;
}

export const QUESTION_TYPES = [
  "Text",
  "URL",
  "Text Area",
  "Radio Button",
  "Link",
  "Check Box",
  "Select",
  "Section Break",
  "H1",
  "H2",
] as const;

/** Types that are a heading or a divider, not a question: they take no answer. */
export const LAYOUT_TYPES = ["Section Break", "H1", "H2"];

/** Types that offer choices: they need their options. */
export const CHOICE_TYPES = ["Select", "Radio Button"];

/** One question of the job's application form (Application Form Field). */
export type QuestionRow = {
  name?: string;
  label: string | null;
  fieldtype: string;
  required: number;
  placeholder: string | null;
  /** The choices of Select and Radio Button, one per line. */
  options: string | null;
  /** Help text under the field. */
  description: string | null;
  /** A regular expression the answer must match. */
  pattern: string | null;
  link_doctype: string | null;
  /** The Job Applicant field the answer is saved to. */
  applicant_field: string | null;
  read_only: number;
};

/**
 * Why a question cannot be saved, or null: every question needs a name, and a Select
 * or Radio Button question at least one option. The server refuses the same.
 */
export function questionProblem(row: QuestionRow): string | null {
  if (!row.label?.trim())
    return LAYOUT_TYPES.includes(row.fieldtype)
      ? "The heading needs a name."
      : "The question needs a name.";
  if (CHOICE_TYPES.includes(row.fieldtype) && !row.options?.trim())
    return `A ${row.fieldtype} question needs at least one option.`;
  return null;
}

/** The values of the job form, by Job Opening field name. Extra fields a site adds are in it too. */
export type JobFormValues = {
  job_title: string;
  /** Open or Closed. A new job starts Open. */
  status: string;
  designation: string | null;
  department: string | null;
  location: string | null;
  custom_nh_work_mode: string | null;
  employment_type: string | null;
  /** Public or Private, or a type a site adds. */
  custom_nh_job_type: string | null;
  vacancies: number | null;
  /** A submitted Staffing Plan of the company with a row for the designation. */
  staffing_plan: string | null;
  closes_on: string | null;
  custom_nh_priority: string | null;
  /** The job's hiring managers, one user per row. */
  custom_nh_hiring_managers: { user: string }[];
  /** What the job asks for (rows of Designation Skill), filled from the designation. */
  custom_nh_required_skills: { skill: string }[];
  currency: string | null;
  lower_range: number | null;
  upper_range: number | null;
  /** 1 shows the salary range on the job post (careers site). */
  publish_salary_range: number;
  salary_per: string | null;
  description: string | null;
  custom_nh_summary: string | null;
  custom_nh_benefits: string | null;
  custom_nh_assignment_required: number;
  custom_nh_assignment_instructions: string | null;
  custom_nh_assignment_link: string | null;
  custom_nh_assignment_days: number | null;
  /** The Interview Pipeline Template the stages were filled from. */
  custom_nh_pipeline_template: string | null;
  custom_nh_stages: StageRow[];
  /** Sent to a stage's team about a candidate past the stage's time limit. */
  custom_nh_reminder_email_template: string | null;
  custom_nh_application_form: QuestionRow[];
  [fieldname: string]: unknown;
};

export type JobFormField = {
  label: string;
  reqd: boolean;
  /** Read only in the doctype, or the user cannot write its permission level. */
  read_only: boolean;
  /** The choices of a Select field. */
  options: string[] | null;
};

/** A required field that a site adds to Job Opening, drawn from its type. */
export type ExtraField = JobFormField & {
  fieldname: string;
  fieldtype: string;
  /** The linked doctype of a Link field. */
  doctype: string | null;
};

/** `get_job_form`: a field the doctype does not have, or hides, is left out of `fields`. */
export type JobForm = {
  values: JobFormValues;
  fields: Partial<Record<string, JobFormField>>;
  extra: ExtraField[];
  /** Labels of required tables the form cannot fill. A new job has to copy a job that has them. */
  missing_tables: string[];
  /** Job Applicant fields an answer can be saved to. */
  applicant_fields: { fieldname: string; label: string }[];
  company: string | null;
  modified: string | null;
  /** The hiring managers' names and photos, by user. */
  hiring_managers: Record<string, Person>;
  job_approval: boolean;
};

/**
 * The job form dialog, loaded on first use: it carries the rich text editor (about 1 MB).
 * Render `component` while `loaded` is true, bind `open` and pass `tab` as `initial-tab`. A chunk that fails to load
 * shows an error and closes the dialog.
 */
export function useJobFormDialog() {
  const open = ref(false);
  const loaded = ref(false);
  const tab = ref<JobFormTab>("details");
  const component = defineAsyncComponent({
    loader: () => import("../components/jobs/JobFormDialog.vue"),
    onError(error, _retry, fail) {
      open.value = false;
      loaded.value = false;
      showError(
        error,
        "Could not open the job form. Reload the page and try again."
      );
      fail();
    },
  });
  function show(startTab: JobFormTab = "details") {
    tab.value = startTab;
    loaded.value = true;
    open.value = true;
  }
  return { open, loaded, tab, component, show };
}
