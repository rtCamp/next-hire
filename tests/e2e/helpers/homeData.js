import { expect } from "@playwright/test";
import { nowInZone, siteDate } from "../utils/dateUtils";
import { scaleTimeout } from "../utils/timeouts";
import { hasCredentials } from "../utils/roles";
import { stripTags } from "../utils/stringUtils";

/** Frappe gives a time without a leading zero ("9:00:00"); a string compare needs "09:00:00". */
const clock = (time) => String(time ?? "").padStart(8, "0");

// What Home must show, worked out from Desk (the plain doctypes) with the same rules as
// pages/home/README.md. Every function takes `ctx` from `homeContext`. A number is read
// as the role that sees the page, so its permissions apply the same way.

/** Stock HRMS recruitment doctypes: a ToDo linked to one is a hiring ToDo (constants.py). */
export const HIRING_DOCTYPES = [
	"Staffing Plan",
	"Job Requisition",
	"Job Opening",
	"Job Applicant",
	"Employee Referral",
	"Interview",
	"Interview Feedback",
	"Job Offer",
	"Appointment Letter",
];

export const TASK_TITLE_LENGTH = 140;
export const PAGE_TODOS = 5;
export const PAGE_OFFERS = 3;
export const PAGE_APPLICANTS = 4;
export const PAGE_PENDING = 5;
export const PAGE_EVALUATIONS = 5;
export const PAGE_SCHEDULE = 20;

const two = (value) => String(value).padStart(2, "0");

/** The big number of a tile, as frappe-ui prints it ("1,234"). */
export const formatNumber = (value) => new Intl.NumberFormat("en-US").format(value);
/** The change of a tile: unsigned, compact ("1.2K"). */
export const formatDelta = (value) =>
	new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(
		Math.abs(value)
	);
export const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** "Oct 5", with the year when it is not this year (the Home ToDo and offer dates). */
export const shortDate = (iso, thisYear) => {
	const [year, month, day] = iso.slice(0, 10).split("-").map(Number);
	return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-US", {
		month: "short",
		day: "numeric",
		year: year === Number(thisYear) ? undefined : "numeric",
		timeZone: "UTC",
	});
};

/** Whole days from `a` to `b`, both YYYY-MM-DD. */
export const daysBetween = (a, b) => {
	const at = (iso) =>
		Date.UTC(...iso.split("-").map((part, i) => Number(part) - (i === 1 ? 1 : 0)));
	return Math.round((at(b) - at(a)) / 86400000);
};

/** The text a ToDo shows: tags gone, entities decoded, whitespace folded, cut at 140 (home.py _task_title). */
export const todoTitle = (description) => {
	const entities = {
		"&amp;": "&",
		"&lt;": "<",
		"&gt;": ">",
		"&quot;": '"',
		"&#39;": "'",
		"&nbsp;": " ",
	};
	const text = stripTags(description)
		.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (entity) => entities[entity])
		.split(/\s+/)
		.filter(Boolean)
		.join(" ");
	return text.length <= TASK_TITLE_LENGTH ? text : `${text.slice(0, TASK_TITLE_LENGTH - 1)}…`;
};

/**
 * What every Desk read needs: the site's clock, the role's api, the HR Manager's api for
 * site wide facts (panels, feedback), and the person.
 * `staff` is false for a panel member (an Interviewer), who sees only their own interviews.
 */
export const homeContext = async ({ api, role }) => {
	const tz = await api.getSiteTimeZone();
	const now = nowInZone(tz);
	const seconds = new Intl.DateTimeFormat("en-GB", {
		timeZone: tz,
		second: "2-digit",
	}).format(new Date());
	const day = (offset = 0) => siteDate(tz, offset);
	const monday = -((now.weekday + 6) % 7);
	const hr = role === "hr-manager" ? api : api.as("hr-manager");
	const user = await api.getLoggedUser();
	return {
		api,
		role,
		hr,
		// Reads of users and employees: the Administrator when there is one.
		lookup: hasCredentials("admin") ? api.as("admin") : hr,
		tz,
		day,
		today: day(0),
		year: day(0).slice(0, 4),
		time: `${two(now.hour)}:${two(now.minute)}:${two(Number(seconds))}`,
		week: { start: day(monday), end: day(monday + 6) },
		lastWeek: { start: day(monday - 7), end: day(monday - 1) },
		staff: role === "hr-manager" || role === "hr-user",
		user,
	};
};

const child = (ctx, doctype, parent, fields, filters, order = "idx asc") =>
	ctx.hr
		.callApi("/api/method/frappe.client.get_list", {
			params: {
				doctype,
				parent,
				fields,
				filters,
				order_by: order,
				limit_page_length: 0,
			},
		})
		.then(({ ok, status, body }) => {
			if (!ok) throw new Error(`Could not list ${doctype}: ${status}`);
			return body.message;
		});

/** The Next Hire Settings values Home reads (New window, offer expiry). */
export const deskSettings = async (ctx) => {
	const settings = await ctx.hr.getDocument("Next Hire Settings", "Next Hire Settings");
	return {
		freshDays: Number(settings.fresh_days || 0),
		expiryDays: Number(settings.offer_expiry_days || 0),
		hasOfferTemplate: Boolean(settings.offer_reminder_template),
	};
};

/** Interviews the user is on (the panel table), for a panel member's scope. */
const panelNames = async (ctx) => {
	const rows = await child(
		ctx,
		"Interview Detail",
		"Interview",
		["parent"],
		[["interviewer", "=", ctx.user]]
	);
	return [...new Set(rows.map((row) => row.parent))];
};

/** Filters that narrow Interview to what Home shows this role: nothing for HR, own panels for others. */
const scope = async (ctx) => {
	if (ctx.staff) return { filters: [], none: false };
	const names = await panelNames(ctx);
	return { filters: names.length ? [["name", "in", names]] : [], none: !names.length };
};

const notCancelled = [
	["status", "!=", "Cancelled"],
	["docstatus", "!=", 2],
];

const interviewCount = async (ctx, from, to) => {
	const own = await scope(ctx);
	if (own.none) return 0;
	return ctx.api.getCount("Interview", [
		["scheduled_on", "between", [from, to]],
		...notCancelled,
		...own.filters,
	]);
};

/** The tiles the role sees, as the page prints them: `{ title: { value, delta, direction, caption } }`. */
export const deskTiles = async (ctx) => {
	const tile = (value, change, caption, zero) => ({
		value: formatNumber(value),
		delta: change ? formatDelta(change) : "",
		direction: change > 0 ? "up" : change < 0 ? "down" : "flat",
		caption: change === 0 ? zero ?? `No change ${caption}` : caption,
	});
	const created = (from, to) => [
		"creation",
		"between",
		[`${from} 00:00:00`, `${to} 23:59:59.999999`],
	];
	// The reads do not depend on each other: they run together, so Desk is read at one moment.
	const awaiting = [
		["status", "=", "Awaiting Response"],
		["docstatus", "=", 1],
	];
	const hires = (from, to) =>
		ctx.api.getCount("Employee", [
			["job_applicant", "is", "set"],
			["date_of_joining", "between", [from, to]],
		]);
	const staff = (read) => (ctx.staff ? read() : Promise.resolve(null));
	const [jobs, last7, before7, thisWeek, lastWeek, out, sent, joined, earlier] =
		await Promise.all([
			staff(() =>
				ctx.api.getDocList("Job Opening", [["status", "=", "Open"]], {
					fields: ["name", "vacancies"],
					limit: 100000,
				})
			),
			staff(() => ctx.api.getCount("Job Applicant", [created(ctx.day(-6), ctx.today)])),
			staff(() => ctx.api.getCount("Job Applicant", [created(ctx.day(-13), ctx.day(-7))])),
			interviewCount(ctx, ctx.week.start, ctx.week.end),
			interviewCount(ctx, ctx.lastWeek.start, ctx.lastWeek.end),
			staff(() => ctx.api.getCount("Job Offer", awaiting)),
			staff(() =>
				ctx.api.getCount("Job Offer", [
					...awaiting,
					["offer_date", "between", [ctx.day(-6), ctx.today]],
				])
			),
			staff(() => hires(ctx.day(-29), ctx.today)),
			staff(() => hires(ctx.day(-59), ctx.day(-30))),
		]);
	const tiles = {};
	if (ctx.staff) {
		const openings = jobs.reduce((sum, job) => sum + Number(job.vacancies || 0), 0);
		tiles["Open roles"] = {
			value: formatNumber(jobs.length),
			delta: "",
			direction: "flat",
			caption: plural(openings, "opening"),
		};
		tiles["New applicants"] = tile(last7, last7 - before7, "since last week");
	}
	tiles["Interviews this week"] = tile(thisWeek, thisWeek - lastWeek, "since last week");
	if (ctx.staff) {
		tiles["Offers out"] = tile(out, sent, "sent this week", "None sent this week");
		tiles.Joined = tile(joined, joined - earlier, "vs last 30 days");
	}
	return tiles;
};

/** ToDos of the user that Home lists (open, hiring-related or unlinked), soonest first. */
const openTodos = async (ctx) => {
	const rows = await ctx.api.getDocList(
		"ToDo",
		[
			["allocated_to", "=", ctx.user],
			["status", "=", "Open"],
		],
		{
			fields: [
				"name",
				"description",
				"date",
				"priority",
				"reference_type",
				"reference_name",
				"creation",
			],
			limit: 100000,
		}
	);
	const mine = rows.filter(
		(row) => !row.reference_type || HIRING_DOCTYPES.includes(row.reference_type)
	);
	const dated = mine
		.filter((row) => row.date)
		.sort((a, b) => a.date.localeCompare(b.date) || a.creation.localeCompare(b.creation));
	const undated = mine
		.filter((row) => !row.date)
		.sort((a, b) => b.creation.localeCompare(a.creation));
	return { all: [...dated, ...undated], dated };
};

export const deskTodos = async (ctx) => {
	const { all, dated } = await openTodos(ctx);
	const overdue = dated.filter((row) => row.date < ctx.today).length;
	return {
		total: all.length,
		overdue,
		rows: all.slice(0, PAGE_TODOS).map((row) => ({
			name: row.name,
			title: todoTitle(row.description),
			due: dueLabel(row.date, ctx),
		})),
	};
};

/** The due label of a ToDo row (TasksCard.vue `due`). */
export const dueLabel = (date, ctx) => {
	if (!date) return "No due date";
	const days = daysBetween(date, ctx.today);
	if (days > 0) return `Due ${shortDate(date, ctx.year)}`;
	if (days === 0) return "Today";
	if (days === -1) return "Tomorrow";
	return `Due ${shortDate(date, ctx.year)}`;
};

/** The greeting line, as index.vue builds it. */
export const deskGreeting = async (ctx) => {
	const parts = [];
	const own = await scope(ctx);
	const today = own.none
		? 0
		: await ctx.api.getCount("Interview", [
				["scheduled_on", "=", ctx.today],
				...notCancelled,
				...own.filters,
		  ]);
	parts.push(`${plural(today, "interview")} today`);
	parts.push(`${plural((await deskTodos(ctx)).overdue, "ToDo")} overdue`);
	if (ctx.staff) {
		const since = await ctx.api.getCount("Job Applicant", [
			["creation", ">=", `${ctx.day(-1)} 00:00:00`],
		]);
		parts.push(`${plural(since, "new applicant")} since yesterday`);
	}
	return parts.join(" · ");
};

/** Counts of one job as the Jobs card shows them: applicants, applicants with an interview, offers. */
export const deskJobCounts = async (ctx, job) => {
	const applicants = await ctx.api.getDocList("Job Applicant", [["job_title", "=", job]], {
		fields: ["name"],
		limit: 100000,
	});
	const interviews = await ctx.api.getDocList(
		"Interview",
		[["job_opening", "=", job], ...notCancelled],
		{ fields: ["job_applicant"], limit: 100000 }
	);
	const offers = await ctx.api.getDocList(
		"Job Offer",
		[
			["status", "!=", "Cancelled"],
			["docstatus", "!=", 2],
		],
		{ fields: ["job_applicant"], limit: 100000 }
	);
	const mine = new Set(applicants.map((row) => row.name));
	return {
		applied: applicants.length,
		interviewed: new Set(interviews.map((row) => row.job_applicant)).size,
		offered: offers.filter((row) => mine.has(row.job_applicant)).length,
	};
};

/** Count of a job's row cell: "-" for 0, as JobsCard.vue prints it. */
export const jobCell = (value) => (value ? String(value) : "-");

/** The working day `days` back from the site's clock, as Next Hire Settings New window counts it. */
const freshSince = (ctx, days) => {
	let [year, month, dayOfMonth] = ctx.today.split("-").map(Number);
	const stamp = new Date(Date.UTC(year, month - 1, dayOfMonth));
	for (let left = days; left > 0; ) {
		stamp.setUTCDate(stamp.getUTCDate() - 1);
		// Saturday and Sunday are not working days.
		if (![0, 6].includes(stamp.getUTCDay())) left -= 1;
	}
	return `${stamp.toISOString().slice(0, 10)} ${ctx.time}`;
};

/** Applicants to review: the newest four Open applicants and how many are new (the New window). */
export const deskApplicants = async (ctx) => {
	const settings = await deskSettings(ctx);
	const since = settings.freshDays > 0 ? freshSince(ctx, settings.freshDays) : null;
	const rows = await ctx.api.getDocList("Job Applicant", [["status", "=", "Open"]], {
		fields: [
			"name",
			"applicant_name",
			"creation",
			"custom_nh_match_score",
			"custom_nh_match_details",
		],
		orderBy: "creation desc",
		limit: PAGE_APPLICANTS,
	});
	const fresh = since
		? await ctx.api.getCount("Job Applicant", [
				["status", "=", "Open"],
				["creation", ">=", since],
		  ])
		: 0;
	return {
		fresh,
		rows: rows.map((row) => ({
			name: row.name,
			applicantName: row.applicant_name,
			isNew: Boolean(since) && row.creation >= since,
			// No provider result means no score: the page shows no badge then.
			match: row.custom_nh_match_details
				? `${Math.round(row.custom_nh_match_score ?? 0)}% match`
				: null,
		})),
	};
};

/** Offers in flight: submitted offers waiting, oldest first, with expiry badge and the 90 day history. */
export const deskOffers = async (ctx) => {
	const settings = await deskSettings(ctx);
	const awaiting = [
		["status", "=", "Awaiting Response"],
		["docstatus", "=", 1],
	];
	const all = await ctx.api.getDocList("Job Offer", awaiting, {
		fields: ["name", "applicant_name", "designation", "offer_date"],
		orderBy: "offer_date asc",
		limit: 100000,
	});
	const history = await ctx.api.getDocList(
		"Job Offer",
		[
			["docstatus", "=", 1],
			["offer_date", ">=", ctx.day(-89)],
		],
		{ fields: ["status"], limit: 100000 }
	);
	const by = (status) => history.filter((row) => row.status === status).length;
	const badge = (row) => {
		if (settings.expiryDays && row.offer_date) {
			const left = daysBetween(ctx.today, row.offer_date) + settings.expiryDays;
			if (left < 0) return "Expired";
			if (left === 0) return "Expires today";
			return `Expires in ${plural(left, "day")}`;
		}
		const waited = row.offer_date ? daysBetween(row.offer_date, ctx.today) : null;
		if (waited == null) return "Waiting";
		if (waited > 5) return `No reply · ${waited} days`;
		return waited ? `Waiting ${plural(waited, "day")}` : "Sent today";
	};
	const shown = (row) =>
		[row.designation, row.offer_date && `sent ${shortDate(row.offer_date, ctx.year)}`]
			.filter(Boolean)
			.join(" · ");
	return {
		waiting: all.length,
		canNudge: settings.hasOfferTemplate,
		count: Math.min(all.length, PAGE_OFFERS),
		// Offers of one date may come in any order, so the page is compared through `all`.
		all: all.map((row) => ({
			id: `${row.applicant_name}|${shown(row)}|${badge(row)}`,
			key: row.offer_date,
		})),
		history: `Last 90 days: ${by("Accepted")} accepted · ${by("Rejected")} declined · ${by(
			"Awaiting Response"
		)} waiting`,
		historyTotal: by("Accepted") + by("Rejected") + by("Awaiting Response"),
	};
};

/** Names for the applicant and the job of interviews, as the rows show them. */
const describeInterviews = async (ctx, interviews) => {
	const applicants = [...new Set(interviews.map((row) => row.job_applicant).filter(Boolean))];
	const jobs = [...new Set(interviews.map((row) => row.job_opening).filter(Boolean))];
	const people = applicants.length
		? await ctx.hr.getDocList("Job Applicant", [["name", "in", applicants]], {
				fields: ["name", "applicant_name"],
		  })
		: [];
	const openings = jobs.length
		? await ctx.hr.getDocList("Job Opening", [["name", "in", jobs]], {
				fields: ["name", "job_title"],
		  })
		: [];
	const person = Object.fromEntries(people.map((row) => [row.name, row.applicant_name]));
	const title = Object.fromEntries(openings.map((row) => [row.name, row.job_title]));
	return (row) => ({
		name: row.name,
		jobApplicant: row.job_applicant,
		date: row.scheduled_on,
		applicantName: person[row.job_applicant] || row.job_applicant,
		sub: [row.interview_type, title[row.job_opening]].filter(Boolean).join(", "),
		jobTitle: title[row.job_opening] ?? "",
		interviewType: row.interview_type ?? "",
	});
};

const INTERVIEW_FIELDS = [
	"name",
	"job_applicant",
	"job_opening",
	"interview_type",
	"scheduled_on",
	"from_time",
	"to_time",
	"status",
];

/** The schedule rows of a tab: `when` is "today", "week", "past" or a YYYY-MM-DD day. */
export const deskSchedule = async (ctx, when) => {
	const own = await scope(ctx);
	if (own.none) return [];
	const dateFilter =
		when === "today"
			? ["scheduled_on", "=", ctx.today]
			: when === "week"
			? ["scheduled_on", "between", [ctx.week.start, ctx.week.end]]
			: when === "past"
			? ["scheduled_on", "<", ctx.today]
			: ["scheduled_on", "=", when];
	const rows = await ctx.api.getDocList(
		"Interview",
		[dateFilter, ...notCancelled, ...own.filters],
		{
			fields: INTERVIEW_FIELDS,
			orderBy:
				when === "past"
					? "scheduled_on desc, from_time desc"
					: "scheduled_on asc, from_time asc",
			limit: PAGE_SCHEDULE,
		}
	);
	const shape = await describeInterviews(ctx, rows);
	return rows.map((row) => ({
		...shape(row),
		at: `${row.scheduled_on} ${clock(row.from_time)}`,
	}));
};

/** Interviews per day for the dots of the month calendar. */
export const deskInterviewDays = async (ctx, from, to) => {
	const own = await scope(ctx);
	if (own.none) return {};
	const rows = await ctx.api.getDocList(
		"Interview",
		[["scheduled_on", "between", [from, to]], ...notCancelled, ...own.filters],
		{ fields: ["scheduled_on"], limit: 100000 }
	);
	const days = {};
	for (const row of rows) days[row.scheduled_on] = (days[row.scheduled_on] ?? 0) + 1;
	return days;
};

/**
 * Interviews that took place in the last 30 days and wait for a decision, with their panel and
 * who gave feedback. Newest first. A panel member gets only the interviews they are on.
 */
export const deskHeld = async (ctx) => {
	const own = await scope(ctx);
	if (own.none) return { interviews: [], shape: () => ({}), people: {} };
	const rows = await ctx.hr.getDocList(
		"Interview",
		[
			["scheduled_on", "between", [ctx.day(-29), ctx.today]],
			["status", "in", ["Pending", "Under Review"]],
			["docstatus", "!=", 2],
			...own.filters,
		],
		{
			fields: INTERVIEW_FIELDS,
			orderBy: "scheduled_on desc, to_time desc, name desc",
			limit: 100000,
		}
	);
	const ended = rows.filter(
		(row) =>
			row.scheduled_on < ctx.today ||
			(row.scheduled_on === ctx.today && clock(row.to_time) <= ctx.time)
	);
	const names = ended.map((row) => row.name);
	const panels = {};
	const submitted = new Set();
	if (names.length) {
		for (const part of chunks(names, 40)) {
			const members = await child(
				ctx,
				"Interview Detail",
				"Interview",
				["parent", "interviewer"],
				[["parent", "in", part]]
			);
			for (const { parent, interviewer } of members) {
				if (!interviewer) continue;
				panels[parent] ??= [];
				if (!panels[parent].includes(interviewer)) panels[parent].push(interviewer);
			}
			const feedback = await ctx.hr.getDocList(
				"Interview Feedback",
				[
					["docstatus", "=", 1],
					["interview", "in", part],
				],
				{ fields: ["interview", "interviewer"], limit: 100000 }
			);
			for (const row of feedback) submitted.add(`${row.interview}|${row.interviewer}`);
		}
	}
	const shape = await describeInterviews(ctx, ended);
	return {
		interviews: ended.map((row) => {
			const panel = panels[row.name] ?? [];
			return {
				...shape(row),
				panel: panel.length,
				members: panel,
				submitted: panel.filter((user) => submitted.has(`${row.name}|${user}`)).length,
				missing: panel.filter((user) => !submitted.has(`${row.name}|${user}`)),
			};
		}),
	};
};

const chunks = (list, size) =>
	Array.from({ length: Math.ceil(list.length / size) }, (_, i) =>
		list.slice(i * size, i * size + size)
	);

/** Pending feedback: one row per panel member without feedback, oldest first (days overdue). */
export const deskPendingFeedback = async (ctx) => {
	const { interviews } = await deskHeld(ctx);
	const oldestFirst = [...interviews].reverse();
	const rows = [];
	for (const interview of oldestFirst) {
		for (const user of interview.missing) {
			if (ctx.staff || user === ctx.user) rows.push({ ...interview, user });
		}
	}
	const users = [...new Set(rows.map((row) => row.user))];
	const names = users.length
		? await ctx.lookup.getDocList("User", [["name", "in", users]], {
				fields: ["name", "full_name"],
		  })
		: [];
	const fullName = Object.fromEntries(names.map((row) => [row.name, row.full_name]));
	const late = (row) => daysBetween(row.date, ctx.today);
	return {
		overdue: rows.filter((row) => late(row) > 0).length,
		total: rows.length,
		count: Math.min(rows.length, PAGE_PENDING),
		// Rows of one day may come in any order, so the page is compared through `all`.
		all: rows.map((row) => ({
			id: `${fullName[row.user] || row.user} → ${row.applicantName}|${[
				row.interviewType,
				row.jobTitle,
			]
				.filter(Boolean)
				.join(" · ")} · ${
				late(row) > 0 ? plural(late(row), "day") + " overdue" : "due today"
			}`,
			key: late(row),
			user: row.user,
			interview: row.name,
		})),
	};
};

/** Evaluations: held interviews, newest first, 5 a page; `tab` is "all", "waiting" or "ready". */
export const deskEvaluations = async (ctx, tab = "all", count = PAGE_EVALUATIONS) => {
	const { interviews } = await deskHeld(ctx);
	const ready = (row) => row.panel > 0 && row.submitted === row.panel;
	const list = interviews.filter((row) =>
		tab === "ready" ? ready(row) : tab === "waiting" ? !ready(row) : true
	);
	return {
		total: list.length,
		hasMore: list.length > count,
		rows: list.slice(0, count).map((row) => ({
			name: row.name,
			applicantName: row.applicantName,
			sub: [row.jobTitle, row.interviewType].filter(Boolean).join(" · "),
			progress: `${row.submitted}/${row.panel} in`,
			status: ready(row) ? "Ready to decide" : row.panel ? "Waiting for panel" : "No panel",
		})),
	};
};

/** Leave balances of the user's active Employee: the allocation of each leave type today. */
export const deskTimeOff = async (ctx) => {
	const [employee] = await ctx.lookup.getDocList(
		"Employee",
		[
			["user_id", "=", ctx.user],
			["status", "=", "Active"],
		],
		{ fields: ["name"] }
	);
	if (!employee) return { employee: null, rows: [] };
	const allocations = await ctx.lookup.getDocList(
		"Leave Allocation",
		[
			["employee", "=", employee.name],
			["docstatus", "=", 1],
			["from_date", "<=", ctx.today],
			["to_date", ">=", ctx.today],
		],
		{ fields: ["leave_type", "total_leaves_allocated", "from_date", "to_date"] }
	);
	const totals = {};
	for (const row of allocations) {
		totals[row.leave_type] =
			(totals[row.leave_type] ?? 0) + Number(row.total_leaves_allocated);
	}
	return { employee: employee.name, totals };
};

/**
 * Compares the rows a card shows with the first rows of Desk when rows that share a sort key
 * may come in any order (offers of one date, feedback of one day). `all` is every Desk row,
 * sorted, as { id, key }. The page rows are { id }.
 */
export const tieDiff = (pageIds, { all, count }) => {
	const keys = all.slice(0, count).map((row) => row.key);
	const out = [];
	if (pageIds.length !== count) out.push(`rows: Desk ${count}, page ${pageIds.length}`);
	pageIds.forEach((id, index) => {
		const match = all.find((row) => row.id === id && row.key === keys[index]);
		if (!match) out.push(`row ${index + 1} "${id}" is not a Desk row of key ${keys[index]}`);
	});
	return out;
};

/**
 * One look at the page and then at Desk, compared. Other people change the site while a run is
 * on, so a difference can be a change in between: the caller polls until the two agree.
 */
export const settledDiff = async (readDesk, readPage, compare = diff) => {
	const seen = await readPage();
	const desk = JSON.parse(JSON.stringify(await readDesk()));
	return compare(desk, seen);
};

/** A flat list of differences between two plain values, empty when they are equal. */
export const diff = (expected, actual, path = "") => {
	if (expected === actual) return [];
	const isObject = (value) => value && typeof value === "object";
	if (!isObject(expected) || !isObject(actual)) {
		return [
			`${path || "value"}: Desk ${JSON.stringify(expected)}, page ${JSON.stringify(actual)}`,
		];
	}
	const keys = new Set([...Object.keys(expected), ...Object.keys(actual)]);
	return [...keys].flatMap((key) =>
		diff(expected[key], actual[key], path ? `${path}.${key}` : key)
	);
};

// ---- Comparisons of one card: Desk (from the functions above) against what the page printed ----

const badgeText = (count, word) => (count ? `${count} ${word}` : "");

/** Applicants to review: names in order, New tags, match badges and the "N new" count. */
export const diffApplicants = (desk, page) =>
	diff(
		{
			fresh: badgeText(desk.fresh, "new"),
			rows: desk.rows.map(({ name, applicantName, isNew, match }) => ({
				name,
				applicantName,
				isNew,
				match,
			})),
		},
		{
			fresh: badgeText(page.fresh, "new"),
			rows: page.rows.map(({ name, applicantName, isNew, match }) => ({
				name,
				applicantName,
				isNew,
				match,
			})),
		}
	);

/** My ToDos: the five rows (title, due label) and the overdue badge. */
export const diffTodos = (desk, page) =>
	diff(
		{
			overdue: badgeText(desk.overdue, "overdue"),
			rows: desk.rows.map(({ title, due }) => ({ title, due })),
		},
		{ overdue: page.overdue, rows: page.rows.map(({ title, due }) => ({ title, due })) }
	);

/** Offers in flight: rows (any order inside one date), the waiting badge and the 90 day line. */
export const diffOffers = (desk, page) => [
	...diff(badgeText(desk.waiting, "waiting"), page.waiting, "waiting badge"),
	...tieDiff(
		page.rows.map((row) => `${row.applicantName}|${row.sub}|${row.badge}`),
		desk
	),
	...diff(desk.historyTotal ? desk.history : null, page.history, "90 day line"),
];

/** Pending feedback: rows (any order inside one day) and the overdue badge. */
export const diffPending = (desk, page) => [
	...diff(badgeText(desk.overdue, "overdue"), page.overdue, "overdue badge"),
	...tieDiff(
		page.rows.map((row) => `${row.text}|${row.sub}`),
		desk
	),
];

/** Evaluations: the rows of a tab in order, each with its feedback count and status. */
export const diffEvaluations = (desk, page) =>
	diff(
		{
			more: desk.hasMore,
			rows: desk.rows.map(
				(row) => `${row.applicantName}|${row.sub}|${row.progress}|${row.status}`
			),
		},
		{
			more: page.more,
			rows: page.rows.map(
				(row) => `${row.applicantName}|${row.sub}|${row.progress}|${row.status}`
			),
		}
	);

/** Schedule rows of a tab: the interviews in order (rows with the same start may swap). */
export const diffSchedule = (desk, page) => {
	const shown = (row) => `${row.name}|${row.date}|${row.applicantName}|${row.sub}`;
	const all = desk.map((row) => ({ id: shown(row), key: row.at }));
	return tieDiff(page.map(shown), { all, count: desk.length });
};

/** Jobs card: every row of the page equals Desk's counts of that job. */
export const diffJobRows = (pageRows, deskCounts) =>
	pageRows.flatMap((row, index) =>
		diff(
			{
				applied: jobCell(deskCounts[index].applied),
				interviewed: jobCell(deskCounts[index].interviewed),
				offered: jobCell(deskCounts[index].offered),
				status: "Open",
			},
			{
				applied: row.applied,
				interviewed: row.interviewed,
				offered: row.offered,
				status: row.status,
			},
			row.title
		)
	);

/** The newest open jobs, as the Jobs card lists them: Posted On, else the created time. */
export const deskNewestJobs = async (ctx, count = 5) => {
	const jobs = await ctx.api.getDocList("Job Opening", [["status", "=", "Open"]], {
		fields: ["name", "posted_on", "creation"],
		limit: 100000,
	});
	const key = (job) => job.posted_on || job.creation;
	return jobs
		.sort((a, b) => key(b).localeCompare(key(a)))
		.slice(0, count)
		.map((job) => ({ name: job.name, key: key(job) }));
};

/**
 * Reloads the page and compares it with Desk until they agree (other people change the site while a
 * run is on). `desk(ctx)` and `page()` return plain data, `compare(desk, page)` the differences.
 * Fails with the last differences when they never agree.
 */
export const agree = async ({ home, api, role, desk, page, compare = diff, timeout = 90000 }) => {
	await expect
		.poll(
			() =>
				settledDiff(
					async () => desk(await homeContext({ api, role })),
					async () => {
						await home.reload();
						return page();
					},
					compare
				),
			{ timeout: scaleTimeout(timeout), intervals: [500] }
		)
		.toEqual([]);
};

/**
 * Makes sure `who` (a role key) is on approved leave today. A person cannot have two leaves on one
 * day and other tests may hold one, so an existing leave is used as it is. Returns false when today is
 * a holiday: HRMS then refuses the leave, and the test has nothing to check.
 */
export const ensureLeaveToday = async ({ hiring, ctx, who }) => {
	const user = await hiring.userOf(who);
	const [employee] = await ctx.lookup.getDocList("Employee", [["user_id", "=", user]], {
		fields: ["name"],
	});
	const held = await ctx.lookup.getDocList(
		"Leave Application",
		[
			["employee", "=", employee.name],
			["status", "=", "Approved"],
			["docstatus", "=", 1],
			["from_date", "<=", ctx.today],
			["to_date", ">=", ctx.today],
		],
		{ fields: ["name"] }
	);
	if (held.length) return true;
	try {
		await hiring.createLeave({ employee: who });
		return true;
	} catch (err) {
		// On a holiday HRMS counts no day for a leave without pay, and refuses the leave.
		if (/are holidays/.test(err.message)) return false;
		throw err;
	}
};
