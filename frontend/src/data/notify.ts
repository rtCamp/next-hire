import { toast } from "frappe-ui";
import { htmlToText } from "./html";
import {
  isSessionChanged,
  isSessionEnded,
  SESSION_CHANGED_MESSAGE,
  SESSION_ENDED_MESSAGE,
  showSessionChanged,
  showSessionEnded,
} from "./session";

const REPEAT_MS = 4000;
const recent = new Map<string, number>();

export function showError(
  error: unknown,
  fallback = "Something went wrong"
): void {
  if (isSessionEnded(error)) {
    showSessionEnded();
    return;
  }
  if (isSessionChanged(error)) {
    showSessionChanged();
    return;
  }
  const message = errorMessage(error) || fallback;
  const now = Date.now();
  if (now - (recent.get(message) ?? 0) < REPEAT_MS) return;
  recent.set(message, now);
  toast.error(message);
}

type RequestError = {
  message?: string;
  messages?: unknown[];
  type?: string;
};
export function errorMessage(error: unknown): string {
  if (typeof error === "string") return htmlToText(error);
  if (!error || typeof error !== "object") return "";
  if (isSessionEnded(error)) return SESSION_ENDED_MESSAGE;
  if (isSessionChanged(error)) return SESSION_CHANGED_MESSAGE;
  const { message, messages, type } = error as RequestError;

  const serverMessages = (messages ?? []).filter(
    (item) => typeof item === "string" && item
  );
  if (serverMessages.length) return htmlToText(serverMessages.join(" "));

  if (message && type && message.startsWith(`${type}: `)) {
    return htmlToText(message.slice(type.length + 2));
  }
  return message ? htmlToText(message) : "";
}
