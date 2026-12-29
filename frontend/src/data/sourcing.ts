import { call, FileUploadHandler } from "frappe-ui";
import { CAMPAIGN_SOURCE, EMPLOYEE_REFERRAL_SOURCE } from "../constants";
import { useCachedCall } from "./call";

export const SOURCING_API = "next_hire.api.sourcing.";

/** Rows one `add_candidates` call takes (`MAX_BATCH`). */
export const ADD_BATCH = 25;

export type StageInfo = {
  stage: string;
  candidate_email: string | null;
  team_email: string | null;
};

export type AddContext = {
  job: string;
  title: string;
  /** Only an open job takes candidates. */
  open: boolean;
  designation: string | null;
  stages: StageInfo[];
  careers_url: string | null;
  referral_parameter: string | null;
  employee: string | null;
  required_skills: string[];
};

export function useAddContext(job: () => string | null) {
  return useCachedCall<AddContext>(
    SOURCING_API + "get_add_context",
    () => ({ job: job() }),
    () => Boolean(job())
  );
}

/** Where new candidates go: the stage, source, owner and whether the stage emails go out. */
export type AddTarget = {
  job: string | null;
  stage: string | null;
  /** Empty takes the job's designation. */
  designation: string | null;
  source: string | null;
  /** The referring Employee, for the Employee Referral source. */
  sourceName: string | null;
  /** The campaign, for the Campaign source. */
  campaign: string | null;
  owner: string | null;
  sendEmails: boolean;
};

/** A target for the job, everything else empty. */
export function newTarget(
  job: string | null,
  stage: string | null = null
): AddTarget {
  return {
    job,
    stage,
    designation: null,
    source: null,
    sourceName: null,
    campaign: null,
    owner: null,
    sendEmails: true,
  };
}

export type CandidateRow = {
  first_name?: string;
  last_name?: string;
  full_name?: string;
  email: string;
  phone?: string;
  current_title?: string;
  current_company?: string;
  resume_link?: string;
  resume_url?: string | null;
  notes?: string;
  country?: string;
  source?: string;
};

/** A candidate already there for an email (`check_duplicates`, `parse_resume`). */
export type Duplicate = {
  in_job: { name: string; applicant_name: string; stage: string | null } | null;
  /** Titles of the other jobs the email applied for. */
  elsewhere: string[];
};

/** What a resume filled in (`parse_resume`). */
export type ParsedResume = {
  values: Partial<
    Record<
      | "first_name"
      | "last_name"
      | "email"
      | "phone"
      | "current_title"
      | "current_company",
      string
    >
  >;
  /** Fields that are a guess: the form asks to check them. */
  check: string[];
  readable: boolean;
  /** Every skill the resume names, in Skill order, hidden text left out. */
  skills: string[];
  /** Hidden text or words aimed at an AI found in the resume (`resume_check`). */
  flags: { kind: string; why: string; where: string; text: string }[];
  duplicate: Duplicate | null;
};

export type AddResult = {
  added: { index: number; name: string; applicant_name: string }[];
  skipped: { index: number; email: string; reason: string }[];
  failed: { index: number; email: string; error: string }[];
};

/** Upload a file as private, unattached; `add_candidates` attaches a resume to its candidate. */
export async function uploadPrivate(file: File): Promise<string> {
  const result = await new FileUploadHandler().upload(file, { private: true });
  return result.file_url as string;
}

export function parseResume(fileUrl: string, job: string | null) {
  return call<ParsedResume>(SOURCING_API + "parse_resume", {
    file_url: fileUrl,
    job,
  });
}

/**
 * Adds candidates in batches of ADD_BATCH and reports the progress after each. The
 * results' `index` is the row's place in `rows`.
 */
export async function addInBatches(
  target: AddTarget,
  rows: CandidateRow[],
  onProgress?: (done: number) => void
): Promise<AddResult> {
  const total: AddResult = { added: [], skipped: [], failed: [] };
  for (let start = 0; start < rows.length; start += ADD_BATCH) {
    const result = await call<AddResult>(SOURCING_API + "add_candidates", {
      job: target.job,
      rows: JSON.stringify(rows.slice(start, start + ADD_BATCH)),
      stage: target.stage,
      designation: target.designation,
      source: target.source,
      source_name:
        target.source === EMPLOYEE_REFERRAL_SOURCE ? target.sourceName : null,
      campaign: target.source === CAMPAIGN_SOURCE ? target.campaign : null,
      owner: target.owner,
      send_emails: target.sendEmails ? 1 : 0,
    });
    const shift = <T extends { index: number }>(list: T[]) =>
      list.map((row) => ({ ...row, index: row.index + start }));
    total.added.push(...shift(result.added));
    total.skipped.push(...shift(result.skipped));
    total.failed.push(...shift(result.failed));
    onProgress?.(Math.min(start + ADD_BATCH, rows.length));
  }
  return total;
}

/** "Jane Doe" split into first and last name. */
export function splitName(name: string): {
  first_name: string;
  last_name: string;
} {
  const [first, ...rest] = name.trim().split(/\s+/);
  return { first_name: first ?? "", last_name: rest.join(" ") };
}

/** Resume files the upload flows take. */
export const RESUME_TYPES = ".pdf,.docx,.txt";
export const MAX_RESUME_FILES = 50;
export const MAX_RESUME_BYTES = 10 * 1024 * 1024;
