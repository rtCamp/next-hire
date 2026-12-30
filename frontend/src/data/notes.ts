import type { RouteLocationRaw } from "vue-router";

/** A note (a Comment) on a record, as the notes APIs send it. */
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

/**
 * The record notes belong to, for `NoteItem`: replies are added to it, `api` is the module
 * with its `update_note` and `delete_note`, and `link` is the page that opens one note.
 */
export type NoteTarget = {
  doctype: string;
  name: string;
  api: string;
  link: (note: string) => RouteLocationRaw;
  /** What a note is called on the page; "note" when left out. */
  noun?: "note" | "comment";
};
