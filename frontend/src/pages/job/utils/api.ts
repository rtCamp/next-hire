import type { StageRow, TeamPerson } from "../../../data/jobForm";
import type { JobStateName } from "../../../constants";
import type { Person } from "../../../data/people";
import { formatMoneyRange } from "../../../data/format";

/** The numbers of the summary strip. Null when the user cannot read the doctype counted. */
export type JobSummary = {
  active: number | null;
  /** Applicants within the New window of Next Hire Settings. */
  new: number | null;
  filled: number | null;
  /** Candidates with an interview that waits for a decision. */
  in_interviews: number | null;
  interviews_this_week: number | null;
  offers_out: number | null;
};

/** The job's post on the careers site of Next Hire Settings. */
export type JobCareers = {
  url: string;
  /** The query parameter of a referral link; null makes no referral links. */
  referral_parameter: string | null;
  /** The user's own active Employee, the default referrer. */
  employee: string | null;
};

export type Job = {
  name: string;
  title: string;
  job_title: string;
  state: JobStateName;
  status: string;
  priority: string | null;
  hiring_managers: Person[];
  required_skills: string[];
  department: string | null;
  location: string | null;
  work_mode: string | null;
  employment_type: string | null;
  job_type: string | null;
  designation: string | null;
  company: string | null;
  vacancies: number;
  planned_vacancies: number | null;
  staffing_plan: string | null;
  posted_on: string;
  /** When the job last opened (created, or set back to Open): days open count from here. */
  opened_on: string;
  closes_on: string | null;
  closed_on: string | null;
  days_open: number;
  currency: string | null;
  lower_range: number | null;
  upper_range: number | null;
  salary_per: string | null;
  /** How the currency writes numbers (Frappe's), such as "#,##,###.##" for INR. */
  salary_format: string;
  /** Sanitized HTML. */
  description: string | null;
  /** The job's own short text for listings (`custom_nh_summary`). */
  short_summary: string | null;
  /** Sanitized HTML of what the job offers on top of pay. */
  benefits: string | null;
  /** The take-home assignment of the job. HTML is sanitized. */
  assignment: {
    required: boolean;
    instructions: string | null;
    link: string | null;
    days: number | null;
  };
  /** The application questions, in order. */
  application_form: { label: string; fieldtype: string; required: number }[];
  summary: JobSummary;
  /** Null when Next Hire Settings has no careers site. */
  careers: JobCareers | null;
};

export const JOB_TABS = ["candidates", "plan", "posting"] as const;
export type JobTab = typeof JOB_TABS[number];

export function salaryRange(job: Job): string | null {
  return formatMoneyRange(
    job.lower_range,
    job.upper_range,
    job.currency,
    job.salary_format,
    job.salary_per
  );
}

export type JobStage = StageRow & {
  stage: string;
  /** Each Team address with the User or Employee behind it; just `email` for neither. */
  team_people: TeamPerson[];
  /** Active candidates in the stage now; null when none or not readable. */
  candidates: number | null;
  /** Of those, how many are past the time limit. */
  overdue: number | null;
};

export type JobStages = {
  stages: JobStage[];
  /** Write on the job and on the stages' permission level. */
  can_edit: boolean;
  /** The user cannot read the stages' permission level. */
  hidden: boolean;
};

export { TIME_LIMITS, timeLimitLabel } from "../../../data/jobForm";

/** One member of a job's hiring team (`get_job_team`), for the Hiring plan's Hiring team card. */
export type TeamMember = {
  /** The User, when the person has one. */
  user: string | null;
  email?: string;
  full_name: string;
  image: string | null;
  role: "manager" | "panel";
  designation: string | null;
  /** The stages whose Team lists them. */
  rounds: string[];
  /** Interviews of this job waiting for their feedback. */
  pending: number;
  /** A User or an Employee; null for an address that is neither. */
  kind: "user" | "employee" | null;
};
