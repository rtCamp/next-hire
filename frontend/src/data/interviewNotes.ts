import { call } from "frappe-ui";
import { refreshAll } from "./call";
import type { Note } from "./notes";
import type { Person } from "./people";

// An interview's Interview Notes: its call transcript, recording link, meeting notes and summary.
// See `next_hire/api/interview_notes.py`.

const API = "next_hire.api.interview_notes.";
export const GET_NOTES_LIST = API + "get_notes_list";
export const GET_NOTES_COUNT = API + "get_notes_count";
export const GET_INTERVIEW_NOTES = API + "get_interview_notes";

/** The interview a record belongs to: candidate, job, round and time. */
/** A panel member, with their reply to the calendar invite and whether Meet saw them in the call. */
export type PanelMember = Person & {
  reply?: "Yes" | "No" | "Maybe" | null;
  /** null until the call is copied. */
  joined?: boolean | null;
};

export type NotesInterview = {
  title: string | null;
  interview_type: string | null;
  date: string | null;
  from_time: string | null;
  to_time: string | null;
  status: string;
  job_applicant: string;
  applicant_name: string;
  job_title: string | null;
  panel: PanelMember[];
};

/** One row of the Interview Notes list. */
export type NotesRow = NotesInterview & {
  name: string;
  interview: string;
  provider: string | null;
  started_on: string | null;
  has_recording: boolean;
};

export type NotesList = {
  has_more: boolean;
  rows: NotesRow[];
  /** Days after the hiring decision that notes stay; 0 keeps them. */
  keep_days: number;
};

/** A line of the call: who spoke, seconds from the start, and what they said. */
export type TranscriptLine = { speaker: string; at: number; text: string };

export type InterviewNotes = {
  interview: NotesInterview & { name?: string };
  notes: {
    provider: string | null;
    recording_link: string | null;
    /** The meeting provider's notes document (Gemini's, for Google Meet). */
    meeting_notes_link: string | null;
    /** That document's text as sanitized HTML, when Google let Next Hire read it. */
    meeting_notes: string | null;
    /** Who added the meeting notes text, and when. */
    meeting_notes_by: Person | null;
    meeting_notes_on: string | null;
    started_on: string | null;
    ended_on: string | null;
    transcript: TranscriptLine[];
    /** The team's notes, newest first, with replies. */
    team_notes: Note[];
  } | null;
  /** Names and images of the people the page shows, by user. */
  people: Record<string, Person>;
  meeting_link: string | null;
  /** The interview has a Google Meet link from a connected calendar. */
  can_fetch: boolean;
  /** Google's file picker settings, for HR and the meeting's organizer. */
  picker: { client_id: string; app_id: string } | null;
};

export type FetchResult = {
  status: "saved" | "waiting" | "empty";
  message?: string;
};

/** Copy the call's transcript and recording link now, or again. The summary stays. */
export async function fetchInterviewNotes(
  interview: string
): Promise<FetchResult> {
  const result = (await call(API + "fetch_interview_notes", {
    interview,
  })) as FetchResult;
  if (result.status === "saved") refreshAll();
  return result;
}

/** Keep the meeting notes text the browser read from the provider. */
export async function saveMeetingNotes(interview: string, html: string) {
  await call(API + "save_meeting_notes", { interview, html });
}

/** The interview's notes page. */
export function notesRoute(interview: string) {
  return { name: "InterviewNote", params: { name: interview } };
}

/** "12:05" for 725 seconds; "1:02:05" past an hour. */
export function offset(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = String(seconds % 60).padStart(2, "0");
  return hours
    ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}`
    : `${minutes}:${rest}`;
}

/** The Google Drive player of a recording link, or null for any other link. */
export function drivePreview(link: string | null): string | null {
  const id = link?.match(/drive\.google\.com\/file\/d\/([^/?#]+)/)?.[1];
  return id ? `https://drive.google.com/file/d/${id}/preview` : null;
}

/** The link when it is http or https, else null: a link in an href must not run script. */
export function httpLink(link: string | null | undefined): string | null {
  return link && /^https?:\/\//i.test(link) ? link : null;
}
