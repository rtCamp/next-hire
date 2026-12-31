import { ref } from "vue";
import { call } from "frappe-ui";
import { getCall } from "./call";
import type { Person } from "./people";

const API = "next_hire.api.notifications.";
export const GET_NOTIFICATIONS = API + "get_notifications";

export type NotificationTab = "all" | "unread" | "mention";

export type JourneyStep = {
  name: string;
  on: string | null;
  state: "done" | "current" | "upcoming";
};

/** A Notification Log row of the signed-in user, on a hiring record. */
export type AppNotification = {
  name: string;
  /** The Notification Type: Mention, Assignment, Share, Alert, Energy Point. */
  type: string;
  read: boolean;
  on: string;
  by: string | null;
  doctype: string | null;
  docname: string | null;
  /** The candidate's name or the job's title, else the record's name. */
  title: string | null;
  /** The candidate's job and current status, for users who may read the candidate. */
  subtitle: string | null;
  /** The candidate's stages in order, with when they entered each; null when the
   * user may not read the candidate. Empty when the job has no stages. */
  journey: JourneyStep[] | null;
  /** Frappe's subject, as plain text. */
  text: string;
  /** A mention's note, as plain text. */
  quote: string | null;
  /** The Next Hire page of the record (`/next-hire/...`), or null. */
  path: string | null;
  /** A frappe_comment_xt "replied in thread" notice (type Mention). */
  reply: boolean;
};

export type Notifications = {
  items: AppNotification[];
  has_more: boolean;
  people: Record<string, Person>;
  unread: number;
};

/** The unread count in the sidebar, shared by the sidebar and the sheet. */
export const unreadCount = ref(0);

/** Bumped when a notification opens the page already shown, so its note is shown again. */
export const reopened = ref(0);

// No realtime socket in the app: the count refreshes every minute while the tab is
// visible, when the window gets focus, and after each read or unread.
const POLL_MS = 60_000;
const FOCUS_GAP_MS = 15_000;
let polling = false;
let refreshedAt = 0;

async function refreshUnread() {
  if (document.visibilityState !== "visible") return;
  refreshedAt = Date.now();
  try {
    unreadCount.value = await getCall<number>(API + "get_unread_count");
  } catch {
    // A missed refresh keeps the last count; the next one tries again.
  }
}

export function startUnreadPolling(): void {
  if (polling) return;
  polling = true;
  void refreshUnread();
  window.setInterval(refreshUnread, POLL_MS);
  window.addEventListener("focus", () => {
    if (Date.now() - refreshedAt >= FOCUS_GAP_MS) void refreshUnread();
  });
}

/** Marks notifications read (or unread). Without `names`, all the unread ones. */
export async function markRead(names?: string[], read = true): Promise<void> {
  unreadCount.value = await call(API + "mark_read", {
    names: names ? JSON.stringify(names) : undefined,
    read: read ? 1 : 0,
  });
}
