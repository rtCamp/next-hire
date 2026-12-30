import type { TranscriptLine } from "../../../data/interviewNotes";

/** A silence longer than this, in seconds, is a break: the call paused, or was joined again. */
export const BREAK_GAP = 120;

/** "7:50 PM": the clock time `seconds` after the call's start ("YYYY-MM-DD HH:MM:SS"). */
export function clockAt(startedOn: string | null, seconds: number): string {
  if (!startedOn) return "";
  const start = new Date(startedOn.replace(" ", "T"));
  return new Date(start.getTime() + seconds * 1000).toLocaleTimeString(
    undefined,
    {
      hour: "numeric",
      minute: "2-digit",
    }
  );
}

export type Moment = { at: number; label: string; detail: string };

/**
 * The call's moments: its start, each time it went on after a break, and its end. Each part
 * between them names who spoke in it.
 */
export function moments(lines: TranscriptLine[]): Moment[] {
  if (!lines.length) return [];
  const parts: TranscriptLine[][] = [[lines[0]]];
  for (let index = 1; index < lines.length; index++) {
    if (lines[index].at - lines[index - 1].at > BREAK_GAP) parts.push([]);
    parts[parts.length - 1].push(lines[index]);
  }
  const speakers = (part: TranscriptLine[]) => {
    const names = [
      ...new Set(part.map((line) => line.speaker || "Unknown speaker")),
    ];
    return names.length === 1 ? names[0] : `${names.length} speakers`;
  };
  const result = parts.map((part, index) => ({
    at: part[0].at,
    label: index === 0 ? "Call starts" : "Resumed",
    detail: speakers(part),
  }));
  const last = lines[lines.length - 1];
  if (last.at !== result[result.length - 1].at)
    result.push({
      at: last.at,
      label: "Last words",
      detail: last.speaker || "Unknown speaker",
    });
  return result;
}
