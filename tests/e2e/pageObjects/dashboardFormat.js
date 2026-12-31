// How the Dashboard writes its numbers. Both the page reader and the Desk side use these, so a
// number is compared as text the way a person reads it. Each function mirrors the frontend
// (`pages/dashboard/utils/format.ts`) or the API (`next_hire/api/dashboard.py`).

/** Days in a period of the Dashboard (the date menu values). */
export const RANGES = [
	{ label: "Last 30 days", value: "30", span: "30 days", caption: "vs last 30 days" },
	{ label: "Last 90 days", value: "90", span: "90 days", caption: "vs last 90 days" },
	{ label: "Last 12 months", value: "365", span: "12 months", caption: "vs last 12 months" },
];

export const rangeByDays = (days) => RANGES.find((range) => range.value === String(days));

/** A whole percent from the previous period. Null when there is nothing to compare with. */
export const percentChange = (value, previous) =>
	value == null || !previous ? null : Math.round(((value - previous) / previous) * 100);

/** The API rounds to one decimal in Python (half to even on an exact tie). */
export const pyRound1 = (number) => {
	const scaled = number * 10;
	const floor = Math.floor(scaled);
	const tie = Math.abs(scaled - floor - 0.5) < 1e-9;
	const rounded = tie ? (floor % 2 === 0 ? floor : floor + 1) : Math.round(scaled);
	return rounded / 10;
};

/** The big numbers on the tiles are written in a short form from 1000 up ("14.7K"). */
export const compact = (number) =>
	new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(number);

/** A share that rounds to 0 or 100 but is not reads "<1%" or ">99%". */
export const share = (part, total) => {
	if (!total || !part) return "0%";
	const percent = Math.round((part / total) * 100);
	if (percent === 0) return "<1%";
	if (percent === 100 && part < total) return ">99%";
	return `${percent}%`;
};

export const labelOf = (value) => value || "Not set";

export const formatDays = (days) => (days == null ? "—" : `${Math.round(days)} days`);

const isoNoon = (iso) => {
	const [year, month, day] = iso.split("-").map(Number);
	return new Date(Date.UTC(year, month - 1, day, 12));
};

const isoOf = (date) => date.toISOString().slice(0, 10);

/** YYYY-MM-DD moved by `days`. */
export const shiftDay = (iso, days) => {
	const date = isoNoon(iso);
	date.setUTCDate(date.getUTCDate() + days);
	return isoOf(date);
};

/** Whole days from `from` to `to` (both YYYY-MM-DD). */
export const daysBetween = (from, to) => Math.round((isoNoon(to) - isoNoon(from)) / 86400000);

/** The first day of the month of an ISO date. */
export const monthStart = (iso) => `${iso.slice(0, 7)}-01`;

export const nextMonth = (iso) => {
	const date = isoNoon(monthStart(iso));
	date.setUTCMonth(date.getUTCMonth() + 1);
	return isoOf(date);
};

const label = (iso, options) =>
	isoNoon(iso).toLocaleDateString("en-US", { ...options, timeZone: "UTC" });

/** "Oct 19", the label of a week. */
export const dayLabel = (iso) => label(iso, { day: "numeric", month: "short" });
/** "Nov 2025". */
export const monthLabel = (iso) => label(iso, { month: "short", year: "numeric" });
/** "Nov". */
export const shortMonthLabel = (iso) => label(iso, { month: "short" });

/** The change line of a card ("↑ 14700% vs last 30 days") as a signed number, or null for "—". */
export const parseChange = (text) => {
	const match = /([↑↓])?\s*(\d+)%/.exec(text ?? "");
	if (!match) return null;
	return match[1] === "↓" ? -Number(match[2]) : Number(match[2]);
};

/** The start of every week or month of a period, as the API buckets them. */
export const bucketStarts = (range) => {
	if (range.days <= 31) {
		return Array.from({ length: Math.ceil(range.days / 7) }, (_, week) =>
			shiftDay(range.from, 7 * week)
		);
	}
	const starts = [];
	for (let month = monthStart(range.from); month <= range.to; month = nextMonth(month)) {
		starts.push(month);
	}
	return starts;
};

/** Source rows sorted by count, then by name, because equal counts have no fixed order. */
export const sortSources = (rows) =>
	[...rows].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

/** Department rows have no fixed order for equal numbers, so both sides are sorted by name. */
export const sortRows = (rows) =>
	[...rows].sort((a, b) => a.department.localeCompare(b.department));

/** The first name of `wanted` that does not follow the earlier ones in `names` (null when all do). */
export const firstMissing = (names, wanted) => {
	let from = 0;
	for (const name of wanted) {
		const at = names.findIndex(
			(item, index) => index >= from && item.startsWith(name.slice(0, 60))
		);
		if (at < 0) return name;
		from = at + 1;
	}
	return null;
};
