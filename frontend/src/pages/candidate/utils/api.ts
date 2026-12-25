import { formatNumber } from "../../../data/format";
import { GOOD_MATCH } from "../../../data/candidates";
import { useCachedCall } from "../../../data/call";
import type { Person } from "../../../data/people";
import type { CandidateReply } from "../../../data/interviews";
import type { Verdict } from "../../../constants";

const API = "next_hire.api.candidate.";
export const GET_CANDIDATE = API + "get_candidate";
export const GET_OFFER_DEFAULTS = API + "get_offer_defaults";

/** Calls one Candidate page endpoint, and again every time its params change. See `useCachedCall`. */
export function useCandidateCall<T>(
  method: string,
  params: () => Record<string, unknown>,
  enabled?: () => boolean
) {
  return useCachedCall<T>(API + method, params, enabled);
}

export type Email = {
  kind: "email";
  on: string;
  by: string | null;
  sent: boolean;
  sender: string | null;
  sender_email: string | null;
  recipients: string | null;
  cc: string | null;
  subject: string | null;
  text: string | null;
  name: string;
  /** A reminder to the panel about one of the candidate's interviews, else null. */
  reminder: "feedback" | "interview" | null;
  html: string;
};

/** One email in full, for "Read more". `message` is sanitized HTML. */
export type FullEmail = {
  on: string;
  sent: boolean;
  sender: string | null;
  sender_email: string | null;
  recipients: string | null;
  subject: string | null;
  message: string;
};

export type Candidate = {
  name: string;
  applicant_name: string;
  email_id: string | null;
  phone_number: string | null;
  country: string | null;
  designation: string | null;
  /** The Job Opening name. */
  job_title: string | null;
  /** The candidate's job and company now (Add candidate fills them). */
  custom_nh_current_title: string | null;
  custom_nh_current_company: string | null;
  /** In weeks. */
  custom_nh_notice_period: number | null;
  status: string;
  source: string | null;
  source_name: string | null;
  /** The candidate's owner: the recruiter they are assigned to (their first open ToDo). */
  assignee: Person | null;
  /** Why the candidate was rejected; sent only to users who may edit them. */
  rejection_reason: string | null;
  /** When the take-home assignment is due, set on entering the assignment stage. */
  assignment_deadline: string | null;
  assignment: {
    deadline: string | null;
    links: string[];
  };
  previous_application: {
    name: string;
    job_title: string | null;
    applied_on: string;
  } | null;
  /** The other applications of the same email, newest first; `more` past the 20 listed. */
  other_applications: {
    count: number;
    more: boolean;
    rows: {
      name: string;
      applicant_name: string | null;
      job_title: string | null;
      job_title_label: string | null;
      status: string;
      stage: string | null;
      creation: string;
    }[];
  };
  answers: { question: string; answer: string }[];
  utm: Partial<
    Record<"source" | "medium" | "campaign" | "term" | "content", string>
  >;
  referrer: { employee: string; name: string; image: string | null } | null;
  employee_referral: string | null;
  cover_letter: string | null;
  resume_attachment: string | null;
  resume_link: string | null;
  currency: string | null;
  lower_range: number | null;
  upper_range: number | null;
  creation: string;
  modified: string;
  job: { name: string; title: string; salary_per: string | null } | null;
  journey: Journey;
  status_since: string;
  can_write: boolean;
  reading: boolean;
  /** The candidate's open Job Offer for this job and designation; null without one or
   * when the user cannot read offers. */
  offer: { name: string; status: string; docstatus: number } | null;
  /** The user may edit the candidate and create Job Offers. */
  can_create_offer: boolean;
  can_email: boolean;
  /** May read the salary fields (their permission level), as Desk shows them. */
  can_see_salary: boolean;
  /** The salary currency's number format (Frappe's), such as "#,##,###.##". */
  salary_format: string | null;
  /** Fields this user may edit in the profile panel (`EDITABLE_FIELDS` and the layout's). */
  editable: string[];
  layout: LayoutSection[];
  /** The candidate's current stage, one of `stages`. */
  stage: string | null;
  stage_since: string | null;
  /** The stages of the candidate's job, in order. Empty when the job has none. */
  stages: { stage: string; time_limit: number | null; has_email: boolean }[];
  /** The site's Job Applicant statuses, for Change status. */
  statuses: string[];
  /** Ask "Send the stage emails?" before moving to a stage with email. */
  ask_stage_emails: boolean;
  /** Skills found in the resume. */
  skills: string[];
  match: { score: number | null; providers: MatchResult[] };
  /** What `resume_check` found in the resume or cover letter. */
  resume_flags: ResumeFlag[];
};

/** Hidden text, invisible characters or words aimed at an AI. See next_hire/utils/resume_check.py. */
export type ResumeFlag = {
  kind: "hidden" | "invisible_chars" | "instruction";
  why: string;
  where: "resume" | "cover_letter";
  text: string;
};

/** The badge of a resume flag kind. */
export const FLAG_LABELS: Record<ResumeFlag["kind"], string> = {
  hidden: "Hidden text",
  invisible_chars: "Invisible characters",
  instruction: "Speaks to an AI",
};

/**
 * The candidate journey: the job's stages in order, each once. `on` is when the
 * candidate last entered the stage; null for a stage not reached. Empty when the
 * job has no stages.
 */
export type Journey = {
  name: string;
  on: string | null;
  state: "done" | "current" | "upcoming";
}[];

// Under this percent a match reads as weak; from GOOD_MATCH up, as strong.
const PARTIAL_MATCH = 40;

/** How a match score reads: "Strong match" (green), "Partial match" or "Weak match". */
export function matchLevel(score: number | null): {
  label: string;
  theme: "green" | "amber" | "gray";
} {
  if (score == null) return { label: "No score", theme: "gray" };
  if (score >= GOOD_MATCH) return { label: "Strong match", theme: "green" };
  if (score >= PARTIAL_MATCH) return { label: "Partial match", theme: "amber" };
  return { label: "Weak match", theme: "gray" };
}

/** One match provider's result. See next_hire/utils/matching.py. */
export type MatchResult = {
  provider: string;
  label: string;
  score: number;
  weight: number;
  matched?: string[];
  missing?: string[];
  /** The quote behind a matched requirement (scoring with AI). */
  evidence?: Record<string, string>;
  /** Why HR should look before trusting the score (scoring with AI): hidden text, or words aimed at an AI. */
  check?: string[];
  /** One sentence on why (scoring with AI). */
  reason?: string;
  /** A short summary of the candidate (scoring with AI). */
  summary?: string;
};

export const AI_PROVIDER = "ai";
export const AI_LABEL = "AI assessment";

export function aiResult(match: Candidate["match"]): MatchResult | null {
  return (
    match.providers.find((result) => result.provider === AI_PROVIDER) ?? null
  );
}

export function matchRequirements(match: Candidate["match"]): {
  matched: string[];
  missing: string[];
} {
  const seen = new Set<string>();
  const unique = (items: string[]) =>
    items.filter((item) => {
      const key = item.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  const matched = unique(
    match.providers.flatMap((result) => result.matched ?? [])
  );
  const missing = unique(
    match.providers.flatMap((result) => result.missing ?? [])
  );
  return { matched, missing };
}

/** The feedback reminders a panel member got about one interview. */
export type Reminders = {
  count: number;
  last: string;
  /** The last reminder's Communication; null when the user cannot read the candidate's emails. */
  email: string | null;
  /** Sent in the last 24 hours, so the next one waits. */
  recent: boolean;
};

export type PanelMember = Person & {
  submitted: boolean;
  accepted: boolean;
  reminders: Reminders | null;
};

export type Feedback = {
  name: string;
  interviewer: Person;
  result: string | null;
  /** The 4-level verdict of Next Hire's form; null for feedback given in Desk. */
  recommendation: Verdict | null;
  /** The form's answers, in order; empty for feedback given in Desk. */
  answers: {
    question: string | null;
    skill: string;
    verdict: Verdict;
    note: string | null;
  }[];
  rating: number | null;
  comment: string | null;
  /** When the feedback was first submitted. */
  submitted_on: string;
  /** When it was last edited, or null when it was never changed after submitting. */
  edited_on: string | null;
  skills: { skill: string; rating: number | null }[];
};

export type Interview = {
  name: string;
  /** The round: the job's stage that uses the Interview Type, else the type. */
  title: string | null;
  /** The Interview Type, which holds the evaluation form. */
  interview_type: string | null;
  /** The round's place among the job's stages, when the type is a stage's. */
  round: number | null;
  date: string | null;
  from_time: string | null;
  to_time: string | null;
  status: string;
  /** The user may change the stock status (a draft interview they may edit). */
  can_set_status: boolean;
  upcoming: boolean;
  /** It has ended, so feedback is due. */
  ended: boolean;
  /** The user is on the panel and may evaluate it now. */
  can_evaluate: boolean;
  rating: number | null;
  candidate_reply: CandidateReply | null;
  panel: PanelMember[];
  feedback: Feedback[];
};

/** Null when the user cannot read the doctype. */
export type Interviews = {
  interviews: Interview[] | null;
  /** The candidate's round types whose evaluation form is still empty. */
  empty_forms: string[];
  /** May edit Interview Types, so set up their evaluation forms. */
  can_edit_forms: boolean;
};

export type Document = {
  name: string;
  file_name: string;
  file_url: string;
  size: number;
  is_private: number;
  added_on: string;
  is_resume: boolean;
};

export type Documents = {
  assignment_links: string[];
  rows: Document[];
};

export type Note = {
  kind: "note";
  /** The Comment. */
  name: string;
  on: string;
  by: string;
  text: string | null;
  /** The note as saved, with its @ mentions; sanitized on the server. */
  html: string;
  edited: boolean;
  /** Only the writer edits a note; the writer or a System Manager deletes it. */
  can_edit: boolean;
  can_delete: boolean;
  /** Oldest first; only with frappe_comment_xt. */
  replies?: Note[];
};

export type ActivityItem =
  | { kind: "applied"; on: string; by: string }
  | { kind: "status"; on: string; by: string; from: string; to: string }
  | { kind: "stage"; on: string; by: string; from: string; to: string }
  | Note
  | Email
  | {
      kind: "interview";
      on: string;
      by: string;
      title: string | null;
      date: string | null;
      from_time: string | null;
      status: string;
    }
  | {
      kind: "feedback";
      on: string;
      by: string;
      title: string | null;
      result: string | null;
      recommendation: Verdict | null;
      rating: number | null;
      text: string | null;
    }
  | { kind: "offer"; on: string; by: string; status: string };

export type Activity = {
  items: ActivityItem[];
  people: Record<string, Person>;
};

export const CANDIDATE_TABS = [
  "profile",
  "overview",
  "documents",
  "interview",
  "evaluation",
  "assignment",
  "activity",
] as const;

/** Reply or Reply all to an email in Activity: the dialog fills the addresses from it. */
export type EmailReply = {
  email: Email;
  all: boolean;
};

export type ActivityCategory =
  | "all"
  | "emails"
  | "notes"
  | "progress"
  | "interviews"
  | "offers";
export const ACTIVITY_CATEGORIES: Record<
  ActivityCategory,
  { label: string; kinds: ActivityItem["kind"][] }
> = {
  all: { label: "All", kinds: [] },
  emails: { label: "Emails", kinds: ["email"] },
  notes: { label: "Notes", kinds: ["note"] },
  progress: {
    label: "Stage and status",
    kinds: ["applied", "stage", "status"],
  },
  interviews: { label: "Interviews", kinds: ["interview", "feedback"] },
  offers: { label: "Offers", kinds: ["offer"] },
};
export type CandidateTab = typeof CANDIDATE_TABS[number];

/** The next interview that waits for a decision, today or later, soonest first. */
export function nextInterview(interviews: Interview[] | null | undefined) {
  return (
    [...(interviews ?? [])]
      .filter((row) => row.upcoming && row.date)
      .sort((a, b) =>
        `${a.date} ${a.from_time ?? ""}`.localeCompare(
          `${b.date} ${b.from_time ?? ""}`
        )
      )[0] ?? null
  );
}

/**
 * "INR 30,000 – 40,000 / month" (one amount when only one is set), or null without an
 * amount. The period is the job's, since a Job Applicant has no pay period of its own.
 */
export function expectedSalary(candidate: Candidate): string | null {
  const amounts = [candidate.lower_range, candidate.upper_range].filter(
    (value): value is number => Boolean(value)
  );
  if (!amounts.length) return null;
  // Grouped as the currency writes numbers: INR as 1,20,000.
  const range = amounts
    .map((value) => formatNumber(value, candidate.salary_format ?? undefined))
    .join(" – ");
  const period = candidate.job?.salary_per
    ? ` / ${candidate.job.salary_per.toLowerCase()}`
    : "";
  return `${candidate.currency ?? ""} ${range}${period}`.trim();
}

/** "182 KB". */
export function fileSize(bytes: number): string {
  if (!bytes) return "—";
  const units = ["B", "KB", "MB", "GB"];
  let size = bytes;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit++;
  }
  return `${size.toFixed(unit && size < 10 ? 1 : 0)} ${units[unit]}`;
}

/** Interview Feedback result colors. */
export const RESULT_THEMES: Record<string, "green" | "red" | "gray"> = {
  Cleared: "green",
  Rejected: "red",
};

export type LayoutField = {
  key: string;
  label: string;
  fieldtype: string | null;
  options?: string | string[] | null;
  value?: string | number | null;
};
export type LayoutSection = { label: string; fields: LayoutField[] };

export type FieldLayout = {
  sections: { label: string; fields: string[] }[];
  is_default: boolean;
  /** The sections a user without a layout sees, for Reset to default. */
  default_sections: { label: string; fields: string[] }[];
  fields: { key: string; label: string; fieldtype: string | null }[];
};

export type FieldEdit = {
  field: string;
  kind:
    | "text"
    | "email"
    | "phone"
    | "number"
    | "link"
    | "select"
    | "date"
    | "check"
    | "textarea";
  value: string | number | null;
  /** For a link: the doctype it picks from, and the label of the current value. */
  doctype?: string;
  valueLabel?: string | null;
  /** For a person link: the photo of the current value. */
  valueImage?: string | null;
  /** For a user link: holders of an HRMS hiring role first. */
  hiringFirst?: boolean;
  /** For a number: the unit shown after it, such as "weeks". */
  unit?: string;
  /** For a number: whole numbers only. */
  integer?: boolean;
  options?: string[];
  /** Saves the value itself, for a value that is not a field (the owner). */
  save?: (value: string | number | null) => Promise<unknown>;
};
