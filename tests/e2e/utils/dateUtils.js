// Interview times are in the site's time zone, so work "today" out in it (getSiteTimeZone),
// not in the zone of the machine running the tests.

const pad = (value) => String(value).padStart(2, "0");

/** YYYY-MM-DD for a Date, in the machine's zone. */
export const toIsoDate = (date) =>
	`${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export const addDays = (date, days) => {
	const next = new Date(date);
	next.setDate(next.getDate() + days);
	return next;
};

/** "Now" as a wall clock in `timeZone`: { date: "YYYY-MM-DD", hour, minute, weekday: 0 (Sunday) to 6 }. */
export const nowInZone = (timeZone, at = new Date()) => {
	const parts = Object.fromEntries(
		new Intl.DateTimeFormat("en-CA", {
			timeZone,
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
			hour: "2-digit",
			minute: "2-digit",
			hourCycle: "h23",
			weekday: "short",
		})
			.formatToParts(at)
			.map(({ type, value }) => [type, value])
	);
	const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
	return {
		date: `${parts.year}-${parts.month}-${parts.day}`,
		hour: Number(parts.hour),
		minute: Number(parts.minute),
		weekday: weekdays.indexOf(parts.weekday),
	};
};

/** YYYY-MM-DD of the site's today, moved by `days`. */
export const siteDate = (timeZone, days = 0) => {
	const [year, month, day] = nowInZone(timeZone).date.split("-").map(Number);
	// Noon avoids a daylight-saving edge when stepping whole days.
	return toIsoDate(addDays(new Date(year, month - 1, day, 12), days));
};

/** "YYYY-MM-DD HH:MM:SS", the datetime format Frappe stores. */
export const frappeDateTime = (isoDate, hour = 10, minute = 0) =>
	`${isoDate} ${pad(hour)}:${pad(minute)}:00`;

/** Minutes left until midnight in `timeZone`. A test that seeds "today" skips when this is small. */
export const minutesToMidnight = (timeZone, at = new Date()) => {
	const { hour, minute } = nowInZone(timeZone, at);
	return 24 * 60 - (hour * 60 + minute);
};
