import { ref } from "vue";

import { GUEST, type DocTypeName } from "../constants";

// The name saved in Settings > Profile, so the sidebar shows it without a reload.
const savedFullName = ref<string | null>(null);
// Take Interview Notes as saved in Settings, so the sidebar and routes follow without a reload.
const savedInterviewNotes = ref<boolean | null>(null);

export const boot = {
  get user(): string | undefined {
    return window.user;
  },
  get fullName(): string {
    return savedFullName.value ?? window.full_name ?? window.user ?? "";
  },
  /** The site's time zone, which interview dates and times are in. */
  get timeZone(): string | undefined {
    return window.time_zone;
  },
  /** The user has an HR role (HR Manager, HR User, System Manager). A user without one
   * is a panel member: Home shows their own interviews, without the hiring cards. */
  get hrStaff(): boolean {
    return Boolean(window.hr_staff);
  },
  /** frappe_appointment is installed: candidate booking pages and Zoom meetings. */
  get frappeAppointment(): boolean {
    return Boolean(window.frappe_appointment);
  },
  /** frappe_comment_xt is installed: replies to notes. */
  get frappeCommentXt(): boolean {
    return Boolean(window.frappe_comment_xt);
  },
  /** Take Interview Notes is on (Settings > Interviews). */
  get interviewNotes(): boolean {
    return savedInterviewNotes.value ?? Boolean(window.interview_notes);
  },
};

export function setInterviewNotes(on: boolean): void {
  savedInterviewNotes.value = on;
}

export function setFullName(name: string): void {
  savedFullName.value = name;
}

// Set before the app mounts, when the server refuses the boot data with a
// PermissionError (the user has no app access). App.vue then shows No access.
let appDenied = false;

export function denyAppAccess(): void {
  appDenied = true;
}

export function hasAppAccess(): boolean {
  return !appDenied;
}

export function isLoaded(): boolean {
  return Boolean(window.user);
}

export function isGuest(): boolean {
  return window.user === GUEST;
}

export function canRead(doctype: DocTypeName): boolean {
  return window.can_read?.includes(doctype) ?? false;
}

export function canWrite(doctype: DocTypeName): boolean {
  return window.can_write?.includes(doctype) ?? false;
}

export function canCreate(doctype: DocTypeName): boolean {
  return window.can_create?.includes(doctype) ?? false;
}

export function canDelete(doctype: DocTypeName): boolean {
  return window.can_delete?.includes(doctype) ?? false;
}

export function canSubmit(doctype: DocTypeName): boolean {
  return window.can_submit?.includes(doctype) ?? false;
}

export function canCancel(doctype: DocTypeName): boolean {
  return window.can_cancel?.includes(doctype) ?? false;
}

export function canExport(doctype: DocTypeName): boolean {
  return window.can_export?.includes(doctype) ?? false;
}

/** True when the user can read every doctype, like an API that checks each one. */
export function canReadAll(...doctypes: DocTypeName[]): boolean {
  return doctypes.every(canRead);
}
