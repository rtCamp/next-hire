import { ref } from "vue";
import { call } from "frappe-ui";
import { refreshAll, useCachedCall } from "./call";
import { DESK_ROUTE } from "../constants";

// The user's Google Calendar, through Frappe's own Google integration. See
// `next_hire/api/integrations.py`.

const API = "next_hire.api.integrations.";

export type GoogleState = {
  /** The site's Google Settings are on, with an OAuth client. Set up in Desk. */
  configured: boolean;
  /** May set up Google Settings in Desk (System Manager). */
  can_set_up: boolean;
  /** Next Hire's sign-in callback: an authorised redirect URI of the OAuth client. */
  redirect_uri: string;
  /** The user's own Google Calendar record, once they connected (or tried to). */
  calendar: {
    name: string;
    connected: boolean;
    /** Connected, but Frappe Appointment's daily check found the sign-in no longer works. */
    needs_reauthorization: boolean;
    calendar_name: string;
    google_calendar_id: string | null;
    /** Google events come into Next Hire, so they count as busy. */
    pull: boolean;
    /** Interviews go out to Google, with their invites. */
    push: boolean;
    /** The last Sync now from Next Hire. */
    synced_at: string | null;
  } | null;
  email: string | null;
};

export function useGoogle() {
  // The redirect URI depends on the address the user works from (see `redirect_uri`).
  return useCachedCall<GoogleState>(API + "get_google", () => ({
    origin: window.location.origin,
  }));
}

/** Opens Google's consent page; Google sends the user back to this page. */
export async function connectGoogleCalendar(): Promise<void> {
  const { url } = (await call(API + "connect_google_calendar", {
    return_to: window.location.pathname + window.location.search,
    origin: window.location.origin,
  })) as { url: string };
  window.location.href = url;
}

// Each change below runs `refreshAll`: the Calendar and Schedule interview show
// what Google can do (busy times, invites, Meet) without a page reload.

export async function updateGoogleCalendar(
  pull: boolean,
  push: boolean
): Promise<void> {
  await call(API + "update_google_calendar", { pull, push });
  refreshAll();
}

export async function syncGoogleCalendar(): Promise<void> {
  await call(API + "sync_google_calendar");
  refreshAll();
}

export async function disconnectGoogleCalendar(): Promise<void> {
  await call(API + "disconnect_google_calendar");
  refreshAll();
}

export const GOOGLE_SETTINGS_DESK = `${DESK_ROUTE}/google-settings`;

export function googleCalendarDesk(name?: string): string {
  return `${DESK_ROUTE}/google-calendar${
    name ? `/${encodeURIComponent(name)}` : ""
  }`;
}

/** How the last Google sign-in ended (`?google=` on the page Google sent the user back to). */
export type GoogleResult = "connected" | "denied" | "expired" | "failed";
export const googleResult = ref<GoogleResult | null>(null);
