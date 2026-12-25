import { addDays, nowInZone, siteDate, toIsoDate } from "../utils/dateUtils";
import { uniqueName } from "../utils/names";
import { normalizeSpace } from "../utils/stringUtils";

// Data and date helpers for the Calendar specs. The date rules copy `utils/dates.ts` of the page
// (README: "Interviews in a view"), so a test can say which range a view must ask for.

const CALENDAR_API = "next_hire.api.calendar.";

// Noon avoids a daylight-saving edge when a day is moved by whole days.
const at = (iso) => new Date(`${iso}T12:00:00`);
export const weekdayOf = (iso) => at(iso).getDay();
export const shiftDay = (iso, days) => toIsoDate(addDays(at(iso), days));

/** A day in another week that is in the same month as `iso`, so the mini calendar shows it: a week later, or a week earlier late in the month. */
export const otherWeekInMonth = (iso) =>
	Number(iso.slice(8, 10)) > 21 ? shiftDay(iso, -7) : shiftDay(iso, 7);
export const isWorkday = (iso) => ![0, 6].includes(weekdayOf(iso));
/** The Monday of the week of `iso` (the page's weeks start on Monday). */
export const weekStart = (iso) => shiftDay(iso, -((weekdayOf(iso) + 6) % 7));

/** The range the page asks get_events for in each view. */
export const viewRange = (view, iso) => {
	if (view === "day") return { from: iso, to: iso };
	if (view === "week") return { from: weekStart(iso), to: shiftDay(weekStart(iso), 6) };
	if (view === "agenda") return { from: iso, to: shiftDay(iso, 13) };
	// Month: whole Monday-first weeks around the month.
	const [year, month] = iso.split("-").map(Number);
	const first = toIsoDate(new Date(year, month - 1, 1, 12));
	const last = toIsoDate(new Date(year, month, 0, 12));
	return { from: weekStart(first), to: shiftDay(weekStart(last), 6) };
};

/** The day one Previous (-1) or Next (1) click moves to. */
export const stepDay = (view, iso, direction) => {
	if (view === "day") return shiftDay(iso, direction);
	if (view === "week") return shiftDay(iso, 7 * direction);
	if (view === "agenda") return shiftDay(iso, 14 * direction);
	const [year, month] = iso.split("-").map(Number);
	return toIsoDate(new Date(year, month - 1 + direction, 1, 12));
};

/** The `n`-th Monday to Friday after today (n = 1 is the next one), as { offset, iso }. */
export const workday = (tz, n = 1) => {
	let offset = 0;
	for (let found = 0; found < n; ) {
		offset += 1;
		if (isWorkday(siteDate(tz, offset))) found += 1;
	}
	return { offset, iso: siteDate(tz, offset) };
};

/** A working day `n` days back, for an interview that is over: { offset, iso }. */
export const pastWorkday = (tz, n = 1) => {
	let offset = 0;
	for (let found = 0; found < n; ) {
		offset -= 1;
		if (isWorkday(siteDate(tz, offset))) found += 1;
	}
	return { offset, iso: siteDate(tz, offset) };
};

/** "10:00:00", "10:00" or Frappe's "9:30:00" (no zero before the hour) as "HH:MM". */
export const hhmm = (time) => {
	const match = String(time ?? "").match(/^(\d+):(\d{2})/);
	return match ? `${match[1].padStart(2, "0")}:${match[2]}` : "";
};

// ---- Seeding ----

// The interviews each test made, so the Events the app adds for them can be tracked. An Event
// links to its Interview, and Frappe refuses to delete the Interview while the Event exists.
const made = new WeakMap();

/**
 * A job, a candidate and a scheduled interview with a unique candidate name. `stage` is
 * "interview" (round E2E Interview) or "screening" (round E2E Screening). `day` is an offset from
 * today in the site's time zone. Returns { job, applicant, interview, name, candidate, date, round }.
 */
export const seedInterview = async (
	{ hiring, seed },
	{
		day,
		hour = 10,
		minute = 0,
		minutes = 60,
		panel = ["interviewer"],
		label = "Cal",
		stage = "interview",
		status = "Pending",
		job,
	}
) => {
	const masters = await hiring.masters();
	const jobDoc = job ?? (await hiring.createJob());
	const applicant = await hiring.createApplicant({
		job: jobDoc,
		name: uniqueName(label),
		stage: masters.stages[stage],
	});
	const interview = await hiring.createInterview({
		applicant,
		panel,
		day,
		hour,
		minute,
		minutes,
		status,
		type: masters.interviewTypes[stage],
	});
	made.set(seed, [...(made.get(seed) ?? []), interview.name]);
	const clock = (total) =>
		`${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(
			2,
			"0"
		)}`;
	return {
		users: await Promise.all(panel.map((who) => hiring.userOf(who))),
		from: clock(hour * 60 + minute),
		to: clock(hour * 60 + minute + minutes),
		job: jobDoc,
		applicant,
		interview,
		name: interview.name,
		candidate: applicant.applicant_name,
		date: String(interview.scheduled_on).slice(0, 10),
		round: masters.stages[stage],
	};
};

/**
 * Tracks the Events the app made for the interviews of this test (private to the role of the test, so it
 * reads them as that role), so the cleanup deletes them first. Call it in `afterEach`: it runs before the `seed` fixture cleans up.
 */
export const trackEvents = async (seed) => {
	const names = made.get(seed) ?? [];
	if (!names.length) return;
	await seed.trackWhere(
		"Event",
		[
			["reference_doctype", "=", "Interview"],
			["reference_docname", "in", names],
		],
		{ role: seed.role }
	);
};

/** The interview as Desk holds it. */
export const deskInterview = (api, name) => api.getDocument("Interview", name);

// ---- The page's own data and Desk's, for a range ----

/** get_events as the page calls it, for the role of `api`. */
export const pageEvents = (api, from, to) =>
	api.callMethod(
		`${CALENDAR_API}get_events`,
		{ from_date: from, to_date: to },
		{ v2: true, httpMethod: "GET" }
	);

/** get_actions (Needs your action) as the page calls it. */
export const pageActions = (api) =>
	api.callMethod(`${CALENDAR_API}get_actions`, {}, { v2: true, httpMethod: "GET" });

/**
 * The interviews Desk lists for a range, under the page's rule (README: not Cancelled, not
 * docstatus 2), each with its candidate's name. Oldest first. `onPanel` is the user whose own
 * interviews only are listed (the Interviewer's scope).
 */
export const deskInterviews = async (api, from, to, { onPanel } = {}) => {
	const rows = await api.getDocList(
		"Interview",
		[
			["scheduled_on", "between", [from, to]],
			["status", "!=", "Cancelled"],
			["docstatus", "!=", 2],
			// A user without an HR role (an Interviewer) sees only the interviews they are on.
			...(onPanel ? [["Interview Detail", "interviewer", "=", onPanel]] : []),
		],
		{
			fields: [
				"name",
				"scheduled_on",
				"from_time",
				"to_time",
				"status",
				"interview_type",
				"job_applicant",
			],
			limit: 1000,
			orderBy: "scheduled_on asc, from_time asc",
		}
	);
	return withCandidates(api, rows);
};

const withCandidates = async (api, rows) => {
	const ids = [...new Set(rows.map((row) => row.job_applicant).filter(Boolean))];
	const people = ids.length
		? await api.getDocList("Job Applicant", [["name", "in", ids]], {
				fields: ["name", "applicant_name"],
				limit: 1000,
		  })
		: [];
	const byId = new Map(people.map((person) => [person.name, person.applicant_name]));
	return rows.map((row) => ({
		name: row.name,
		date: String(row.scheduled_on),
		from: hhmm(row.from_time),
		to: hhmm(row.to_time),
		status: row.status,
		type: row.interview_type,
		candidate: byId.get(row.job_applicant) ?? row.job_applicant,
	}));
};

/** The same shape from get_events, to compare with Desk's list. */
export const eventRows = (answer) =>
	answer.events.map((event) => ({
		name: event.name,
		date: event.date,
		from: hhmm(event.from_time),
		to: hhmm(event.to_time),
		status: event.status,
		type: event.interview_type,
		candidate: event.applicant_name,
	}));

/** How many interviews fall on each day, for a list of rows. */
export const countByDay = (rows) =>
	rows.reduce((counts, row) => ({ ...counts, [row.date]: (counts[row.date] ?? 0) + 1 }), {});

/** "same", or both lists as text, so `expect.poll(...).toBe("same")` shows what differed. */
export const sameRows = (left, right, labels = ["page", "desk"]) => {
	const text = (rows) =>
		rows
			.map((row) => `${row.date} ${row.from} ${row.name} ${row.candidate} ${row.status}`)
			.sort()
			.join("\n");
	const [a, b] = [text(left), text(right)];
	return a === b ? "same" : `${labels[0]}:\n${a}\n${labels[1]}:\n${b}`;
};

/** "10:00 AM" from "10:00", as the page writes it (English). */
export const timeLabel = (time) => {
	const [hours, minutes] = hhmm(time).split(":").map(Number);
	return normalizeSpace(
		new Date(2000, 0, 1, hours, minutes).toLocaleTimeString("en-US", {
			hour: "numeric",
			minute: "2-digit",
		})
	);
};

/** "10:00 AM – 11:00 AM", as a block of the grid writes it. */
export const timeRangeText = (from, to) =>
	to ? `${timeLabel(from)} \u2013 ${timeLabel(to)}` : timeLabel(from);

/** The day numbers of the page's day headings, for a list of dates: "2026-11-05" is "5". */
export const dayNumber = (iso) => String(Number(iso.slice(8)));

/**
 * What Day and Week view must show for `rows` (Desk's list) on `days`: the title count, the count of
 * each day heading and one line per block. `grid` is `cal.readGrid()`. Returns "same" or both as text.
 */
export const gridDiff = (grid, rows, days) => {
	const shown = rows.filter((row) => days.includes(row.date));
	const wanted = {
		total: shown.length,
		days: Object.fromEntries(
			days.map((day) => [dayNumber(day), shown.filter((row) => row.date === day).length])
		),
		blocks: shown.map((row) => `${row.candidate}|${timeRangeText(row.from, row.to)}`).sort(),
	};
	const seen = { ...grid, blocks: [...grid.blocks].sort() };
	return JSON.stringify(seen) === JSON.stringify(wanted)
		? "same"
		: `page: ${JSON.stringify(seen)}\ndesk: ${JSON.stringify(wanted)}`;
};

/**
 * Needs your action (feedback) as Desk gives it: interviews of the last 30 days that ended, still wait
 * for a decision, have `user` on the panel and no feedback of theirs. Newest first, as candidate names.
 */
export const deskFeedbackDue = async (api, tz, user) => {
	const today = siteDate(tz, 0);
	const clock = nowInZone(tz);
	const now = `${String(clock.hour).padStart(2, "0")}:${String(clock.minute).padStart(2, "0")}`;
	const rows = await api.getDocList(
		"Interview",
		[
			["scheduled_on", "between", [siteDate(tz, -29), today]],
			["status", "in", ["Pending", "Under Review"]],
			["docstatus", "!=", 2],
			["Interview Detail", "interviewer", "=", user],
		],
		{
			fields: ["name", "scheduled_on", "from_time", "to_time", "job_applicant"],
			orderBy: "scheduled_on desc, to_time desc",
			limit: 500,
		}
	);
	const ended = rows.filter(
		(row) => String(row.scheduled_on) < today || hhmm(row.to_time) <= now
	);
	const given = ended.length
		? await api.getDocList(
				"Interview Feedback",
				[
					["interview", "in", ended.map((row) => row.name)],
					["interviewer", "=", user],
					["docstatus", "=", 1],
				],
				{ fields: ["interview"], limit: 1000 }
		  )
		: [];
	const done = new Set(given.map((row) => row.interview));
	const owed = ended.filter((row) => !done.has(row.name));
	return (await withCandidates(api, owed)).map((row) => row.candidate);
};

/** "Wed, Nov 18, 2026": the date line of the side panel. */
export const longDate = (iso) =>
	new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", {
		weekday: "short",
		day: "2-digit",
		month: "short",
		year: "numeric",
	});

/** "Nov 16": the app's short date, which leaves the year out for the current one. */
export const shortDate = (iso) => {
	const date = new Date(`${iso}T12:00:00`);
	return date.toLocaleDateString("en-US", {
		month: "short",
		day: "numeric",
		year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
	});
};

/** The Desk count of interviews (not cancelled) in a range with `user` on the panel. */
export const deskPanelCount = (api, user, from, to) =>
	api.getCount("Interview", [
		["scheduled_on", "between", [from, to]],
		["status", "!=", "Cancelled"],
		["docstatus", "!=", 2],
		["Interview Detail", "interviewer", "=", user],
	]);

/**
 * Moves an interview with the page's own endpoint, as the Reschedule dialog does. It makes the
 * interview's Event (with the meeting place when given), so the panel has a link to show. Returns
 * nothing: read the Interview and the Event back to see the result.
 */
export const reschedule = (
	api,
	made,
	{
		date = made.date,
		from = made.from,
		to = made.to,
		meeting_type = null,
		location = null,
		notify = false,
	} = {}
) =>
	api.callMethod(
		`${CALENDAR_API}reschedule_interview`,
		{
			interview: made.name,
			scheduled_on: date,
			from_time: from,
			to_time: to,
			interviewers: made.users,
			reason: "Set up by the test",
			notify,
			meeting_type,
			location,
		},
		{ v2: true }
	);

/**
 * The Events linked to an interview. An Event is private to the user who made it (the role of the
 * test), so `api` must be that role. It is the invite and the place of the interview.
 */
export const eventsOf = (api, name) =>
	api.getDocList(
		"Event",
		[
			["reference_doctype", "=", "Interview"],
			["reference_docname", "=", name],
		],
		{ fields: ["name", "starts_on", "ends_on", "location"] }
	);

/**
 * A day and an hour that few tests pick, from a key (the test title): { offset, iso, hour }.
 * HRMS refuses two interviews of one interviewer at the same time, and other tests share the three
 * interviewers, so each test takes its own corner of the calendar. `hour` is 9 to 15.
 */
export const quietSlot = (tz, key) => {
	let hash = 0;
	for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
	return { ...workday(tz, 6 + (hash % 25)), hour: 9 + ((hash >>> 5) % 7) };
};

/** Tracks the Interview a UI action made for a candidate (and its Event later): the cleanup deletes it. */
export const trackInterviewsOf = async (seed, applicant) => {
	const rows = await seed.trackWhere("Interview", [["job_applicant", "=", applicant]], {
		role: "hr-manager",
	});
	made.set(seed, [...(made.get(seed) ?? []), ...rows.map((row) => row.name)]);
	return rows.map((row) => row.name);
};

/**
 * "same", or what differs, between the interview count the page shows in `view` (after Refresh) and
 * Desk's for the same range. Day and Week leave out the hidden weekends. Call it inside `expect.poll`.
 */
export const viewDiff = async (cal, api, view, iso, { onPanel } = {}) => {
	const range = viewRange(view, iso);
	await cal.refresh();
	const rows = await deskInterviews(api, range.from, range.to, { onPanel });
	const shown =
		view === "week" ? rows.filter((row) => row.date <= shiftDay(range.from, 4)) : rows;
	const count = await cal.totalCount();
	return count === shown.length ? "same" : `page ${count}, desk ${shown.length}`;
};

/** The count at the end of a round or person row of the sidebar or the people menu ("E2E Interview 3"). */
export const trailingNumber = (text) => Number(String(text).trim().split(/\s+/).pop());

/** True when a time of `length` minutes starting at `start` overlaps the busy span (all in minutes of the day). */
export const overlaps = (start, length, busyFrom, busyTo) =>
	start < busyTo && start + length > busyFrom;

/** A day of the month of `iso` that falls in another week than `iso` (so a click on the mini calendar changes the week). */
export const otherWeekDay = (iso) => {
	const first = `${iso.slice(0, 8)}01`;
	return weekStart(first) === weekStart(iso) ? `${iso.slice(0, 8)}28` : first;
};
