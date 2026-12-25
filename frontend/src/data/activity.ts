import type { Verdict } from "../constants";
import type { Person } from "./people";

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
  reminder: "feedback" | "interview" | null;
  html: string;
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
  | { kind: "offer"; on: string; by: string; status: string }
  | { kind: "created"; on: string; by: string }
  | {
      kind: "approval";
      on: string;
      by: string;
      event: "Requested" | "Approved" | "Sent back" | "Restarted" | "Withdrawn";
      step_name: string | null;
      note: string | null;
      changes: string | null;
    }
  | { kind: "submitted"; on: string; by: string }
  | {
      kind: "change";
      on: string;
      by: string;
      fields: { label: string; from: string | null; to: string | null }[];
      rows: {
        label: string;
        added: number;
        removed: number;
        changed: number;
      }[];
    };

export type Activity = {
  items: ActivityItem[];
  people: Record<string, Person>;
};

export type EmailReply = {
  email: Email;
  all: boolean;
};

export type ActivityCategories = Record<
  string,
  { label: string; kinds: ActivityItem["kind"][] }
>;

export const RESULT_THEMES: Record<string, "green" | "red" | "gray"> = {
  Cleared: "green",
  Rejected: "red",
};
