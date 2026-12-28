import { toast } from "frappe-ui";
import { GUEST, LOGIN_ROUTE } from "../constants";

export const SESSION_ENDED_MESSAGE = "Your session has ended. Log in again.";
export const SESSION_CHANGED_MESSAGE =
  "You logged in again since this page opened. Reload the page.";
const SESSION_TOAST_ID = "session-ended";

type ServerError = { exc_type?: string; type?: string; status?: number };

export function isSessionEnded(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { exc_type, type, status } = error as ServerError;
  const kind = exc_type ?? type;
  if (kind === "SessionExpired") return true;
  return (kind === "PermissionError" || status === 403) && !cookieUser();
}

// The page's CSRF token belongs to an older session, so every save fails until a reload.
export function isSessionChanged(error: unknown): boolean {
  return (error as ServerError | null)?.exc_type === "CSRFTokenError";
}

export function showSessionChanged(): void {
  toast.error(SESSION_CHANGED_MESSAGE, {
    id: SESSION_TOAST_ID,
    duration: Infinity,
    action: { label: "Reload", onClick: () => window.location.reload() },
  });
}

export function showSessionEnded(): void {
  toast.error(SESSION_ENDED_MESSAGE, {
    id: SESSION_TOAST_ID,
    duration: Infinity,
    action: { label: "Log in", onClick: goToLogin },
  });
}

export function goToLogin(): void {
  const { pathname, search } = window.location;
  if (pathname.startsWith(LOGIN_ROUTE)) return;
  window.location.href = `${LOGIN_ROUTE}?redirect-to=${encodeURIComponent(
    pathname + search
  )}`;
}

function cookieUser(): string | null {
  const user = new URLSearchParams(document.cookie.split("; ").join("&")).get(
    "user_id"
  );
  return user && user !== GUEST ? user : null;
}
