import { call } from "frappe-ui";
import { API as METHOD, useCachedCall } from "../../../data/call";
import type { Person } from "../../../data/people";
import type { CandidateReply } from "../../../data/interviews";
import { GOOGLE_LOGO, ZOOM_LOGO_PATH } from "../../../constants";

const API = "next_hire.api.calendar.";

export function useCalendarCall<T>(
  method: string,
  params: () => Record<string, unknown> = () => ({}),
  enabled: () => boolean = () => true
) {
  return useCachedCall<T>(API + method, params, enabled);
}

export type PanelMember = Person & {
  /** Accepted the calendar invite. */
  accepted: boolean;
  /** Submitted feedback for this interview. */
  submitted: boolean;
  /** Sent a feedback reminder in the last day (one a day at most). */
  reminded: boolean;
};

export type CalendarEvent = {
  name: string;
  job_applicant: string;
  applicant_name: string;
  /** The candidate's email, for Email candidate; null for users who may not email them. */
  email: string | null;
  stage: string | null;
  job_opening: string | null;
  job_title: string | null;
  interview_type: string | null;
  /** The job's stage that uses the Interview Type, else the type: the Calendar groups and colors by it. */
  round: string | null;
  /** The candidate's resume match, 0 to 100; null until it has been scored. */
  match: number | null;
  /** Feedback given on the candidate's other interviews. */
  past_feedback: number;
  status: string;
  /** YYYY-MM-DD. */
  date: string;
  /** HH:MM, or null for an interview without a time. */
  from_time: string | null;
  to_time: string | null;
  meeting_link: string | null;
  location: string | null;
  meeting_type: MeetingType | null;
  /**
   * Next Hire made the meeting (Google Meet with the invite, or Zoom through
   * frappe_appointment): Reschedule keeps it, an undone cancel makes a new one.
   */
  meeting_made: boolean;
  /** The invite went out: the interview's Event syncs to Google. */
  invited: boolean;
  /**
   * The candidate booked it on a frappe_appointment booking page: frappe_appointment
   * moves its meeting and sends the emails when it is rescheduled or cancelled.
   */
  booked: boolean;
  /** The candidate's answer to the invite; null without an invite. */
  candidate_reply: CandidateReply | null;
  panel: PanelMember[];
};

export type Events = {
  /** The range holds more interviews than the server sends. */
  truncated: boolean;
  /** The user has a Google Calendar that pushes to Google, so invites can go out. */
  google_calendar: boolean;
  /** HRMS emails a daily feedback reminder (HR Settings). */
  feedback_reminder: boolean;
  events: CalendarEvent[];
};

export type Action = {
  /** `feedback`: the user's feedback is due. `unconfirmed`: some of the panel has not accepted. */
  kind: "feedback" | "unconfirmed";
  name: string;
  applicant_name: string;
  interview_type: string | null;
  date: string;
  from_time: string | null;
  /** For `unconfirmed`: who has not accepted. */
  people: Person[];
};

export type Actions = { rows: Action[] };

/** What an undecided interview needs, in Scheduling links. */
export type TrackerGroup = "needs_time" | "waiting" | "declined" | "confirmed";

/** A panel member's reply to the calendar invite: Yes, No or Maybe; null without one. */
export type TrackerPerson = Person & { reply: "Yes" | "No" | "Maybe" | null };

export type TrackerRow = {
  name: string;
  job_applicant: string;
  applicant_name: string;
  job_opening: string | null;
  job_title: string | null;
  interview_type: string | null;
  round: string | null;
  group: TrackerGroup;
  /** YYYY-MM-DD; null until it is scheduled. */
  date: string | null;
  from_time: string | null;
  to_time: string | null;
  meeting_type: MeetingType | null;
  meeting_link: string | null;
  /** The calendar invite went out to the panel through Google. */
  invited: boolean;
  /** The candidate booked it on a frappe_appointment booking page. */
  booked: boolean;
  /** For an interview without a time: the round's booking link from its stage emails. */
  scheduler_link: string | null;
  /** When the candidate last moved to the round's stage, which sends its emails. */
  moved_on: string | null;
  panel: TrackerPerson[];
};

export type Tracker = {
  /** A list has more interviews than the server sends. */
  truncated: boolean;
  rows: TrackerRow[];
};

/** Where an interview happens: HR pastes the link for each. */
export type MeetingType = "google_meet" | "zoom" | "link";

export const MEETING_TYPES: {
  value: MeetingType;
  label: string;
  icon: string;
  /** The tool's logo, in place of the icon. */
  logo?: string;
  /** What the detail box asks for: HR pastes every meeting link. */
  detail: string | null;
  placeholder?: string;
}[] = [
  {
    value: "google_meet",
    label: "Google Meet",
    icon: "lucide-video",
    logo: GOOGLE_LOGO,
    detail: "Meeting link",
    placeholder: "https://meet.google.com/…",
  },
  {
    value: "zoom",
    label: "Zoom",
    icon: "lucide-video",
    logo: `${import.meta.env.BASE_URL}${ZOOM_LOGO_PATH}`,
    detail: "Meeting link",
    placeholder: "https://zoom.us/j/…",
  },
  {
    value: "link",
    label: "Other link",
    icon: "lucide-link",
    detail: "Meeting link",
    placeholder: "https://teams.microsoft.com/… or any meeting link",
  },
];

/** What scheduling offers the user (`get_scheduling_setup`). */
export type SchedulingSetup = {
  /** Next Hire makes the meeting when no link is pasted. */
  google_meet: boolean;
  zoom: boolean;
  /** Next Hire Settings has a Candidate Interview Email: scheduled, moved, cancelled. */
  candidate_email: boolean;
  /** Next Hire Settings has a Booking Link Email: Send in Scheduling links. */
  booking_link_email: boolean;
};

/** Where HR sets the candidate's emails, for the notes that say they are off. */
export const CANDIDATE_EMAIL_SETTING =
  "Settings > Interviews > Interview scheduling";

/**
 * What is wrong with the meeting: every type needs a link starting with https://,
 * unless Next Hire makes it (`auto`: the types it makes for this interview).
 */
export function meetingProblem(
  type: MeetingType | null,
  detail: string,
  auto: MeetingType[] = []
): string | null {
  if (!type) return null;
  if (!detail.trim() && auto.includes(type)) return null;
  return /^https?:\/\//i.test(detail.trim())
    ? null
    : "Add appropriate meeting link";
}

export type ScheduleStage = {
  stage: string;
  interview_type: string;
  /** Its undecided Interview, when the candidate has one. */
  interview: string | null;
  scheduled_on: string | null;
  panel: Person[];
  /** The stage sends the candidate an email when they move into it. */
  candidate_email: boolean;
};

export type ScheduleOptions = {
  applicant: {
    name: string;
    applicant_name: string;
    job_opening: string | null;
    job_title: string | null;
    stage: string | null;
    email: string | null;
  };
  stages: ScheduleStage[];
  default_stage: string | null;
  /** The user has a Google Calendar in Desk, so invites can go out. */
  google_calendar: boolean;
};

export type Block = {
  date: string;
  from: string;
  to: string;
  title?: string | null;
};

export type Busy = {
  busy: Record<string, Block[]>;
  /** Days of approved leave, per user. */
  away: Record<string, string[]>;
  candidate: Block[];
  /** Per user: their Google Calendar is connected, so their Google meetings count as busy. */
  calendars: Record<string, boolean>;
};

export function scheduleInterview(params: {
  applicant: string;
  stage: string;
  scheduled_on: string;
  from_time: string;
  to_time: string;
  interviewers: string[];
  meeting_type: MeetingType | null;
  location: string | null;
  send_invites: boolean;
  email_candidate: boolean;
}): Promise<{ interview: string; date: string }> {
  return call(API + "schedule_interview", {
    ...params,
    interviewers: JSON.stringify(params.interviewers),
  });
}

export function rescheduleInterview(params: {
  interview: string;
  scheduled_on: string;
  from_time: string;
  to_time: string;
  interviewers: string[];
  reason: string;
  note: string | null;
  notify: boolean;
  meeting_type: MeetingType | null;
  location: string | null;
}): Promise<{ interview: string; date: string; moved: boolean }> {
  return call(API + "reschedule_interview", {
    ...params,
    interviewers: JSON.stringify(params.interviewers),
  });
}

export function cancelInterview(
  interview: string,
  reason: string,
  emailCandidate: boolean
): Promise<void> {
  return call(API + "cancel_interview", {
    interview,
    reason,
    email_candidate: emailCandidate,
  });
}

/**
 * The link to send back for an interview: none for a meeting Next Hire made (it keeps
 * or makes it again), else the pasted link (an older Google Meet interview has its
 * link as `meeting_link`).
 */
function pastedLink(event: CalendarEvent): string | null {
  return event.meeting_made ? null : event.location ?? event.meeting_link;
}

/** Put a rescheduled interview back where it was (`before` is it as it was shown). */
export function undoReschedule(before: CalendarEvent, notify: boolean) {
  return rescheduleInterview({
    interview: before.name,
    scheduled_on: before.date,
    from_time: before.from_time ?? "",
    to_time: before.to_time ?? "",
    interviewers: before.panel.map((person) => person.user),
    reason: "Reschedule undone",
    note: null,
    notify,
    meeting_type: before.meeting_type,
    location: pastedLink(before),
  });
}

/**
 * Undo a cancel: its status, place and invites come back (within minutes of it). The
 * candidate is emailed again when the cancel emailed them (`emailCandidate`).
 */
export function restoreInterview(
  before: CalendarEvent,
  emailCandidate: boolean
): Promise<void> {
  return call(API + "restore_interview", {
    interview: before.name,
    status: before.status,
    meeting_type: before.meeting_type,
    location: pastedLink(before),
    invite: before.invited,
    email_candidate: emailCandidate,
  });
}

/** Email the candidate their round's booking link again (Scheduling links). */
export function sendBookingLink(interview: string): Promise<{ sent: boolean }> {
  return call(API + "send_booking_link", { interview });
}

/** Resume match scores (0 to 100, or null until scored) of the given candidates. */
export async function getMatchScores(
  applicants: string[]
): Promise<Record<string, number | null>> {
  // A GET, as the endpoint allows only GET (frappe-ui's `call` always POSTs).
  const params = new URLSearchParams({
    applicants: JSON.stringify(applicants),
  });
  const response = await fetch(`${METHOD}${API}get_match_scores?${params}`, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new Error("Could not load the match scores");
  return ((await response.json()).data ?? {}) as Record<string, number | null>;
}

export function remindPanel(interview: string): Promise<{ reminded: number }> {
  return call(API + "remind_panel", { interview });
}

/** Reads who accepted the interview's invite from Google now. */
export function refreshReplies(
  interview: string
): Promise<{ changed: boolean }> {
  return call(API + "refresh_replies", { interview });
}

/** The user's own reply to the interview's invite; `google` is false when Google did not get it. */
export function respondToInvite(
  interview: string,
  attending: "Yes" | "No" | "Maybe" = "Yes"
): Promise<{ attending: string; google: boolean }> {
  return call(API + "respond_to_invite", { interview, attending });
}
