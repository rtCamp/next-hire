import { computed } from "vue";
import { addDays, minutes } from "./dates";
import { parseDate, siteNow } from "../../../data/format";
import { useCalendarCall, type Block, type Busy } from "./api";

/** Office hours free times are offered in, from Next Hire Settings (`get_schedule_hours`). */
export type Hours = {
  /** The first start, in minutes from midnight. */
  start: number;
  /** The latest end, in minutes from midnight. */
  end: number;
  /** Minutes between start times. */
  step: number;
};
/** Until the settings load, and when they cannot. */
export const DEFAULT_HOURS: Hours = { start: 9 * 60, end: 19 * 60, step: 30 };
/** The office hours from Next Hire Settings, or the defaults until they load. */
export function useScheduleHours() {
  const call = useCalendarCall<Hours>("get_schedule_hours");
  return computed<Hours>(() => call.data ?? DEFAULT_HOURS);
}

/** Interview lengths to pick from, in minutes. */
export const DURATIONS = [30, 45, 60, 90];
/** Working days the day strip shows at a time. */
export const STRIP_DAYS = 5;

export type Slot = {
  /** Minutes from midnight. */
  start: number;
  end: number;
  /** Panel members busy then (their user IDs). The candidate busy too, as "candidate". */
  busy: string[];
  /** What makes each of them busy then, by user ID (block titles, "On leave"). */
  reasons: Record<string, string[]>;
};

export const ON_LEAVE = "On leave";

export function clock(value: number): string {
  const hours = String(Math.floor(value / 60)).padStart(2, "0");
  return `${hours}:${String(value % 60).padStart(2, "0")}`;
}

/** Monday to Friday from `from`, `count` of them, `from` included when it is one. */
export function workingDays(from: string, count: number): string[] {
  const days: string[] = [];
  for (let day = from; days.length < count; day = addDays(day, 1)) {
    const weekday = parseDate(day).getDay();
    if (weekday !== 0 && weekday !== 6) days.push(day);
  }
  return days;
}

function overlaps(
  start: number,
  end: number,
  from: string,
  to: string
): boolean {
  return start < minutes(to) && end > minutes(from);
}

/**
 * Every start time of `day` in office hours, with who is busy then. A time already
 * past today is left out. A person on leave that day is busy all day.
 */
export function slotsFor(
  day: string,
  duration: number,
  users: string[],
  busy: Busy | null,
  hours: Hours = DEFAULT_HOURS
): Slot[] {
  const { date: today, minutes: nowMinutes } = siteNow();
  const slots: Slot[] = [];
  for (
    let start = hours.start;
    start + duration <= hours.end;
    start += hours.step
  ) {
    if (day < today || (day === today && start <= nowMinutes)) continue;
    const end = start + duration;
    const titlesThen = (blocks: Block[] = []) =>
      blocks
        .filter(
          (block) =>
            block.date === day && overlaps(start, end, block.from, block.to)
        )
        .map((block) => block.title || "Busy");
    const reasons: Record<string, string[]> = {};
    for (const user of users) {
      const titles = busy?.away[user]?.includes(day)
        ? [ON_LEAVE]
        : titlesThen(busy?.busy[user]);
      if (titles.length) reasons[user] = [...new Set(titles)];
    }
    const candidate = titlesThen(busy?.candidate);
    if (candidate.length) reasons.candidate = [...new Set(candidate)];
    slots.push({ start, end, busy: Object.keys(reasons), reasons });
  }
  return slots;
}

/** The server refuses a start that is now or earlier on the site's clock. */
export const PASSED_TEXT = "Pick a date and time that has not passed";

export function hasPassed(day: string, start: number): boolean {
  const now = siteNow();
  return day < now.date || (day === now.date && start <= now.minutes);
}

export function freeCount(
  day: string,
  duration: number,
  users: string[],
  busy: Busy | null,
  hours: Hours = DEFAULT_HOURS
): number {
  return slotsFor(day, duration, users, busy, hours).filter(
    (slot) => !slot.busy.length
  ).length;
}
