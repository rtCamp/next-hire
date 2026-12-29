import type { StageRow, TeamPerson } from "../../../data/jobForm";
import type { JobStateName } from "../../../constants";
import type { Person } from "../../../data/people";
import { formatNumber } from "../../../data/format";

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

/** Seats and pay of a job against its Staffing Plan row (job approval). */
export type PlanCheck = {
  /** The job's plan, or the amendment that replaced it. Null when the job has no plan, or the plan has no row for its designation. */
  plan: string | null;
  submitted?: boolean;
  seats?: {
    planned: number;
    /** Seats of the plan's other approved or open jobs for the designation. */
    taken: number;
    /** This job's vacancies, or 1. */
    needed: number;
    over: number;
  };
  /** Yearly amounts. Null when the job has no pay or the plan no pay band. */
  pay?: {
    job_currency: string | null;
    plan_currency: string | null;
    job_lower: number | null;
    job_upper: number | null;
    plan_lower: number | null;
    plan_upper: number | null;
    /** False when the job and the plan use different currencies. */
    comparable: boolean;
    over_by: number | null;
    under_by: number | null;
  } | null;
};

/** Job approval on the Job page. Null while it is off in Next Hire Settings. */
export type JobApproval = {
  /** Job approval is on. Off, only the still-needed reminder can be. */
  enabled: boolean;
  /** The role that approves jobs: HR Manager. */
  role: string;
  is_approver: boolean;
  /** An approver who did not create the job. */
  can_decide: boolean;
  /** The user asked for this approval (created, reopened or changed the job). */
  is_creator: boolean;
  self_approval: boolean;
  self_approved: boolean;
  previous_send_back: {
    person: Person | null;
    at: string;
    note: string | null;
  } | null;
  rejected: boolean;
  asked_by: Person | null;
  asked_on: string | null;
  decided_by: Person | null;
  decided_on: string | null;
  note: string | null;
  /** Null when the user cannot read Staffing Plan. */
  plan_check: PlanCheck | null;
  /** Why the job cannot be approved or opened: it must fit a submitted staffing plan. */
  blockers: string[];
  /** The still-needed reminder was sent and nobody has confirmed since. */
  review_due: boolean;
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
  opened_on: string | null;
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
  /** Write permission on this job, which its Timeline and Activity need. */
  can_write: boolean;
  approval: JobApproval | null;
};

export const JOB_TABS = ["candidates", "plan", "posting", "activity"] as const;
export type JobTab = typeof JOB_TABS[number];

/** "INR 24,00,000 – 30,00,000 / year", or null without a range. Grouped as the
 * currency writes numbers. */
export function salaryRange(job: Job): string | null {
  const amounts = [job.lower_range, job.upper_range].filter(
    (value): value is number => Boolean(value)
  );
  if (!amounts.length) return null;
  const range = amounts
    .map((value) => formatNumber(value, job.salary_format))
    .join(" – ");
  const period = job.salary_per ? ` / ${job.salary_per.toLowerCase()}` : "";
  return `${job.currency ?? ""} ${range}${period}`.trim();
}

/** One stage of a job on the Hiring plan (`get_job_stages`): its row, and who is in it. */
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

export type TimelineStep = {
  key: "created" | "asked" | "decision" | "changes" | "live" | "closed";
  title: string;
  /** done, the step waiting now, still to come, sent back or rejected. */
  state: "done" | "current" | "upcoming" | "sent_back" | "rejected";
  person: Person | null;
  at: string | null;
  /** Why the round started, the decision's note, or what the step waits for. */
  note?: string | null;
};

/** One event of the job's audit trail */
export type HistoryEntry = {
  name: string;
  event:
    | "Requested"
    | "Sent back"
    | "Approved"
    | "Rejected"
    | "Opened"
    | "Closed"
    | "Reopened"
    | "Asked if still needed"
    | "Confirmed still needed";
  title: string;
  note: string | null;
  person: Person | null;
  at: string;
};

export type JobTimeline = {
  steps: TimelineStep[];
  history: HistoryEntry[];
  /** Who acts next. Null for a job that never went through approval. */
  next: string | null;
};

export const JOB_ACTIVITY_CATEGORIES = {
  all: { label: "All", kind: undefined },
  approval: { label: "Approval", kind: "approval" },
  changes: { label: "Changes", kind: "change" },
} as const;
export type JobActivityCategory = keyof typeof JOB_ACTIVITY_CATEGORIES;

export type JobActivityItem =
  | { kind: "created"; on: string; by: string | null }
  | {
      kind: "approval";
      on: string;
      by: string | null;
      event: HistoryEntry["event"];
      title: string;
      note: string | null;
    }
  | {
      kind: "change";
      on: string;
      by: string | null;
      fields: { label: string; from: string | null; to: string | null }[];
    };

export type JobActivity = {
  items: JobActivityItem[];
  people: Record<string, Person>;
  tracks_changes: boolean;
};
