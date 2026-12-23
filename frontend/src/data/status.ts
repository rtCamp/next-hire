import type { BadgeProps } from "frappe-ui";
import {
  DocType,
  JobState,
  type JobStateName,
  JobApplicantStatus,
  JobOfferStatus,
  JobOpeningStatus,
  InterviewStatus,
  type DocTypeName,
} from "../constants";

export type StatusTheme = NonNullable<BadgeProps["theme"]>;

export const THEME_DOTS: Record<string, string> = {
  gray: "bg-surface-gray-6",
  blue: "bg-surface-blue-6",
  green: "bg-surface-green-7",
  amber: "bg-surface-amber-6",
  red: "bg-surface-red-7",
  violet: "bg-surface-violet-6",
};

const THEMES: Partial<Record<DocTypeName, Record<string, StatusTheme>>> = {
  [DocType.JOB_APPLICANT]: {
    [JobApplicantStatus.OPEN]: "blue",
    [JobApplicantStatus.REPLIED]: "blue",
    [JobApplicantStatus.SHORTLISTED]: "violet",
    [JobApplicantStatus.HOLD]: "amber",
    [JobApplicantStatus.ACCEPTED]: "green",
    [JobApplicantStatus.REJECTED]: "red",
  },
  [DocType.JOB_OPENING]: {
    [JobOpeningStatus.OPEN]: "green",
    [JobOpeningStatus.CLOSED]: "gray",
  },
  [DocType.INTERVIEW]: {
    [InterviewStatus.PENDING]: "amber",
    [InterviewStatus.UNDER_REVIEW]: "blue",
    [InterviewStatus.CLEARED]: "green",
    [InterviewStatus.REJECTED]: "red",
  },
  [DocType.JOB_OFFER]: {
    [JobOfferStatus.DRAFT]: "gray",
    [JobOfferStatus.READY_TO_SEND]: "blue",
    [JobOfferStatus.AWAITING_RESPONSE]: "amber",
    [JobOfferStatus.ACCEPTED]: "green",
    [JobOfferStatus.REJECTED]: "red",
    [JobOfferStatus.CANCELLED]: "gray",
  },
};

export function statusTheme(
  doctype: DocTypeName,
  status: string | null | undefined
): StatusTheme {
  return (status && THEMES[doctype]?.[status]) || "gray";
}

export const JOB_STATES: Record<
  JobStateName,
  { label: string; theme: StatusTheme }
> = {
  [JobState.OPEN]: { label: "Open", theme: "green" },
  [JobState.CLOSED]: { label: "Closed", theme: "gray" },
  [JobState.DRAFT]: { label: "Draft", theme: "amber" },
  [JobState.APPROVED]: { label: "Approved", theme: "blue" },
};

export type StageKind = "first" | "step" | "interview";
export const STAGE_THEMES: Record<StageKind, StatusTheme> = {
  first: "gray",
  step: "blue",
  interview: "violet",
};

export const JOB_TYPES: Record<string, { theme: StatusTheme; icon: string }> = {
  Public: {
    theme: "blue",
    icon: "lucide-users",
  },
  Private: {
    theme: "violet",
    icon: "lucide-shield",
  },
};

export const JOB_PRIORITIES: Record<string, StatusTheme> = {
  Urgent: "red",
  High: "amber",
  Medium: "blue",
  Low: "gray",
};
