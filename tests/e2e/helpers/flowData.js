import { scaleTimeout } from "../utils/timeouts";

/** For a list or a board that loads after the page: the shared site can take long to answer. */
export const SLOW = { timeout: scaleTimeout(30000) };

// Small helpers only the end-to-end flows use. Builders live in hiringData.js.

/** The points of a verdict, from frontend/src/constants.ts (VERDICT_POINTS). */
export const VERDICT_POINTS = { "Strong no": 1, No: 2, Yes: 4, "Strong yes": 5 };

/** The score the app shows: the average points of the rated answers and the recommendation, to one decimal. */
export const expectedScore = (answerVerdicts, recommendation) => {
	const points = [...answerVerdicts, recommendation].map((verdict) => VERDICT_POINTS[verdict]);
	return Math.round((points.reduce((sum, point) => sum + point, 0) / points.length) * 10) / 10;
};

/** The same score as the page writes it: 4.3, or 4 for a whole number. */
export const scoreText = (score) => String(score);

const MONTHS = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec",
];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "Wed, Nov 18" for an ISO date, as the app writes a day (no time zone maths: the date is already the site's). */
export const dayLabel = (isoDate) => {
	const [year, month, day] = isoDate.split("-").map(Number);
	const weekday = WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
	return `${weekday}, ${MONTHS[month - 1]} ${day}`;
};

/** "Nov 18" for an ISO date. */
export const shortDay = (isoDate) => {
	const [, month, day] = isoDate.split("-").map(Number);
	return `${MONTHS[month - 1]} ${day}`;
};

/** "11:00 AM" for 24 hour clock values. */
export const clockLabel = (hour, minute = 0) => {
	const suffix = hour >= 12 ? "PM" : "AM";
	const twelve = hour % 12 === 0 ? 12 : hour % 12;
	return `${twelve}:${String(minute).padStart(2, "0")} ${suffix}`;
};

/** "11:00 AM – 12:00 PM" for a start and a length in minutes. */
export const rangeLabel = (hour, minute = 0, minutes = 60) => {
	const end = hour * 60 + minute + minutes;
	return `${clockLabel(hour, minute)} – ${clockLabel(Math.floor(end / 60), end % 60)}`;
};

/** Desk's "HH:MM:SS" time cut to "HH:MM". */
export const hhmm = (value) => String(value).padStart(8, "0").slice(0, 5);

/** The path of a candidate, with a tab if given. */
export const candidatePath = (name, query = "") =>
	`/candidates/${name}${query ? `?${query}` : ""}`;

/** Home cards ask for 5 rows (3 for offers) and the shared site has more: ask for the most each call allows. */
export const widenHomeCards = async (page) => {
	await page.route("**/next_hire.api.home.get_pending_feedback*", (route) =>
		route.continue({
			url: route
				.request()
				.url()
				.replace(/limit=\d+/, "limit=20"),
		})
	);
	await page.route("**/next_hire.api.home.get_evaluations*", (route) =>
		route.continue({
			url: route
				.request()
				.url()
				.replace(/limit=\d+/, "limit=100"),
		})
	);
	await page.route("**/next_hire.api.home.get_tasks*", (route) =>
		route.continue({
			url: route
				.request()
				.url()
				.replace(/limit=\d+/, "limit=20"),
		})
	);
	await page.route("**/next_hire.api.home.get_offers*", (route) =>
		route.continue({
			url: route
				.request()
				.url()
				.replace(/limit=\d+/, "limit=50"),
		})
	);
};

/** Every page of the sidebar, in sidebar order: the doctype its route needs (null: none), from router.ts and data/setup.ts. */
export const ACCESS_ROUTES = [
	{ label: "Home", path: "/", doctype: null },
	{ label: "Dashboard", path: "/dashboard", doctype: "Job Applicant" },
	{ label: "Jobs", path: "/jobs", doctype: "Job Opening" },
	{ label: "Candidates", path: "/candidates", doctype: "Job Applicant" },
	{ label: "Calendar", path: "/calendar", doctype: "Interview" },
	{ label: "Staffing Plan", path: "/staffing-plans", doctype: "Staffing Plan" },
	{ label: "Job pipeline", path: "/job-pipeline", doctype: "Job Applicant" },
	{ label: "Candidate source", path: "/candidate-source", doctype: "Job Applicant" },
	{ label: "Time to hire", path: "/time-to-hire", doctype: "Job Applicant" },
	{ label: "Branch", path: "/setup/branches", doctype: "Branch" },
	{ label: "Skill", path: "/setup/skills", doctype: "Skill" },
	{ label: "Designation", path: "/setup/designations", doctype: "Designation" },
	{ label: "Interview Type", path: "/setup/interview-types", doctype: "Interview Type" },
	{
		label: "Interview Question",
		path: "/setup/interview-questions",
		doctype: "Interview Question",
	},
	{
		label: "Interview Pipeline Template",
		path: "/setup/pipeline-templates",
		doctype: "Interview Pipeline Template",
	},
	{ label: "Email Template", path: "/setup/email-templates", doctype: "Email Template" },
	{ label: "Rejection Reason", path: "/setup/rejection-reasons", doctype: "Rejection Reason" },
];

/** "Wed" and "18" of an ISO date, as a calendar day button starts: "Wed 18 19 free". */
export const dayParts = (isoDate) => {
	const [weekday, day] = dayLabel(isoDate).split(", ");
	return { weekday, day: Number(day.split(" ")[1]) };
};

/** The ISO date within 14 days after `fromIso` that a day button ("Thu", 19) names. */
export const isoOfDayButton = (fromIso, weekday, day) => {
	for (let offset = 0; offset <= 14; offset++) {
		const date = new Date(`${fromIso}T12:00:00Z`);
		date.setUTCDate(date.getUTCDate() + offset);
		const iso = date.toISOString().slice(0, 10);
		const parts = dayParts(iso);
		if (parts.weekday === weekday && parts.day === day) return iso;
	}
	throw new Error(`No date named ${weekday} ${day} within 14 days of ${fromIso}`);
};

/** "11:00 AM – 12:00 PM" or "9:00 AM – 10:00 AM Everyone free" to ["09:00", "10:00"]. */
export const rangeToClock = (label) => {
	const [, startText, endText] = label.match(/^(\d{1,2}:\d{2} [AP]M) – (\d{1,2}:\d{2} [AP]M)/);
	const to24 = (text) => {
		const [, h, m, suffix] = text.match(/(\d+):(\d+) ([AP]M)/);
		const hour = (Number(h) % 12) + (suffix === "PM" ? 12 : 0);
		return `${String(hour).padStart(2, "0")}:${m}`;
	};
	return [to24(startText), to24(endText)];
};

/** The accessible name of a button, as the page's aria snapshot writes it: "Thu 19 19 free". */
export const buttonName = async (locator) =>
	(await locator.ariaSnapshot()).match(/button "([^"]*)"/)[1];
