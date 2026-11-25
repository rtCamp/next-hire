import { expect } from "@playwright/test";
import { nowInZone, siteDate } from "../utils/dateUtils";
import { scaleTimeout } from "../utils/timeouts";
import {
	bucketStarts,
	compact,
	daysBetween,
	dayLabel,
	formatDays,
	labelOf,
	monthLabel,
	nextMonth,
	percentChange,
	pyRound1,
	shiftDay,
	share,
	sortSources,
} from "../pageObjects/dashboardFormat";

// The Desk side of the Dashboard: it reads the records through the API as the role that looks at
// the page and works out each number the way `frontend/src/pages/dashboard/README.md` says. The
// answer has the same shape as what `DashboardPage` reads, so a test compares the two with
// `expectDeskMatch`.

const HR = "hr-manager";
const CLOSED = ["Accepted", "Rejected"];
const COUNT = { COUNT: "*", as: "count" };
export const MAX_DEPARTMENT_ROWS = 7;

export const rangeFor = (days, tz) => ({
	from: siteDate(tz, -(days - 1)),
	to: siteDate(tz),
	days,
});
export const rangeOf = (from, to) => ({ from, to, days: daysBetween(from, to) + 1 });
export const previousOf = (range) => ({
	from: shiftDay(range.from, -range.days),
	to: shiftDay(range.from, -1),
	days: range.days,
});

export const between = (range) => [
	"creation",
	"between",
	[`${range.from} 00:00:00`, `${range.to} 23:59:59.999999`],
];

/** Counts of the rows a query groups, without reading every row. */
export const grouped = async (api, doctype, fields, filters, groupBy) => {
	const { ok, status, body } = await api.callApi("/api/method/frappe.client.get_list", {
		params: {
			doctype,
			fields: [...fields, COUNT],
			filters,
			group_by: groupBy,
			limit_page_length: 0,
		},
	});
	if (!ok) throw new Error(`Could not group ${doctype} as ${api.role}: ${status}`);
	return body.message;
};

export const canRead = async (api, doctype) => {
	const { body } = await api.callApi("/api/method/frappe.client.has_permission", {
		params: { doctype, docname: "", perm_type: "read" },
	});
	return body?.message?.has_permission === true;
};

const countIn = (api, range) => api.getCount("Job Applicant", [between(range)]);

export const listAll = (api, doctype, filters, fields) =>
	api.getDocList(doctype, filters, { fields, limit: 0 });

// Settings that every role shares are read as the HR Manager: an Interviewer cannot open them.
export const closedStatuses = async (api) => {
	const settings = await api.as(HR).getDocument("Next Hire Settings", "Next Hire Settings");
	const picked = String(settings?.closed_statuses ?? "").split("\n");
	return [...CLOSED, ...picked.map((status) => status.trim()).filter(Boolean)];
};

export const orderedStages = async (api) =>
	(
		await api.as(HR).getDocList("Interview Stage", [], {
			fields: ["name"],
			orderBy: "creation asc, name asc",
			limit: 0,
		})
	).map((row) => row.name);

export const funnelSteps = async (api) => {
	const doc = await api.as(HR).getDocument("Recruitment Funnel", "Recruitment Funnel");
	return (doc?.steps ?? []).map((row) => ({
		name: row.step_name,
		stages: [
			...new Set(
				String(row.stages ?? "")
					.split(/[,;\n]/)
					.map((s) => s.trim())
					.filter(Boolean)
			),
		],
	}));
};

// ---- Who sees what ----

/**
 * What the role may see, from Desk (docs/access-control.md, "Dashboard card"): the page needs read on
 * Job Applicant, and each card needs the doctypes it counts. The cards a role may not read are not drawn.
 */
export const deskAccess = async (api) => {
	const [applicant, job, employee, offer] = await Promise.all(
		["Job Applicant", "Job Opening", "Employee", "Job Offer"].map((doctype) =>
			canRead(api, doctype)
		)
	);
	const funnel = applicant && employee;
	const hires = applicant && employee && job;
	const pipeline = applicant && job;
	const cards = [
		"Total applications",
		"Applicants by source",
		...(funnel ? ["Recruitment funnel", "Sources of hire"] : []),
		...(hires
			? [
					"Hires by department",
					"Hiring plan vs actual",
					"Average Time to Hire by Department",
			  ]
			: []),
	];
	const requests = [
		"get_summary",
		"get_applications",
		"get_applicant_sources",
		...(funnel ? ["get_funnel", "get_hire_sources"] : []),
		...(hires ? ["get_hires_by_department", "get_hiring_plan", "get_time_to_hire"] : []),
		...(pipeline ? ["get_job_pipeline"] : []),
	];
	return { allowed: applicant, pipeline, cards, requests, offerTile: offer };
};

// ---- Jobs ----

const stamp = (value) => (value.length === 19 ? `${value}.000000` : value);
export const postedOf = (job) => stamp(job.posted_on || job.creation);
export const JOB_FIELDS = [
	"name",
	"job_title",
	"status",
	"department",
	"vacancies",
	"posted_on",
	"creation",
	"closed_on",
];

const openOn = (jobs, day) =>
	jobs.filter(
		(job) =>
			postedOf(job) <= `${day} 23:59:59.999999` &&
			(job.status === "Open" || (job.closed_on && job.closed_on > day))
	).length;

/** Vacancies of the open jobs posted by now, per department. */
export const openPositions = (jobs, tz) => {
	const now = nowInZone(tz);
	const stampNow = `${now.date} ${String(now.hour).padStart(2, "0")}:${String(
		now.minute
	).padStart(2, "0")}:59.999999`;
	const positions = new Map();
	for (const job of jobs) {
		if (job.status !== "Open" || postedOf(job) > stampNow || !Number(job.vacancies)) continue;
		const key = job.department || null;
		positions.set(key, (positions.get(key) ?? 0) + Number(job.vacancies));
	}
	return positions;
};

// ---- Hires (they need Employee: the role sees only the rows it may read) ----

const readChunks = async (api, names, filters, fields) => {
	const found = [];
	for (let start = 0; start < names.length; start += 200) {
		found.push(
			...(await listAll(
				api,
				"Job Applicant",
				[["name", "in", names.slice(start, start + 200)], ...filters],
				fields
			))
		);
	}
	return found;
};

export const deskHires = async (api, range) => {
	const employees = await listAll(
		api,
		"Employee",
		[
			["job_applicant", "is", "set"],
			["date_of_joining", "between", [range.from, range.to]],
		],
		["job_applicant", "date_of_joining"]
	);
	const names = [...new Set(employees.map((employee) => employee.job_applicant))];
	const applicants = new Map(
		(
			await readChunks(
				api,
				names,
				[],
				["name", "creation", "source", "custom_nh_utm_source", "job_title"]
			)
		).map((row) => [row.name, row])
	);
	return employees
		.filter((employee) => applicants.has(employee.job_applicant))
		.map((employee) => {
			const applicant = applicants.get(employee.job_applicant);
			return {
				joinedOn: employee.date_of_joining,
				sourceKey: sourceKey(applicant.source, applicant.custom_nh_utm_source),
				job: applicant.job_title,
				days: Math.max(
					daysBetween(applicant.creation.slice(0, 10), employee.date_of_joining),
					0
				),
			};
		});
};

export const mean = (values) =>
	values.length ? pyRound1(values.reduce((sum, value) => sum + value, 0) / values.length) : null;

// ---- Tiles ----

export const tileOf = (
	value,
	previous,
	{ format = String, points = false, lowerIsBetter = false } = {}
) => {
	if (value == null) return { value: "—", delta: null, direction: null, tone: null };
	let change = percentChange(value, previous);
	if (points) change = previous == null ? null : Math.round((value - previous) * 10) / 10;
	if (change == null) return { value: format(value), delta: null, direction: null, tone: null };
	const direction = change > 0 ? "up" : change < 0 ? "down" : null;
	let tone = "gray";
	if (direction) tone = direction === (lowerIsBetter ? "down" : "up") ? "green" : "red";
	return {
		value: format(value),
		delta: `${compact(Math.abs(change))}${points ? " pts" : "%"}`,
		direction,
		tone,
	};
};

const acceptanceRate = (offers) => {
	const accepted = offers.filter((offer) => offer.status === "Accepted").length;
	return offers.length ? pyRound1((100 * accepted) / offers.length) : null;
};

const answeredOffers = (api, range) =>
	listAll(
		api,
		"Job Offer",
		[
			["docstatus", "=", 1],
			["status", "in", ["Accepted", "Rejected"]],
			["offer_date", "between", [range.from, range.to]],
		],
		["status"]
	);

/** The five tiles the role may read, by title (the same shape as `DashboardPage.tiles()`). */
export const deskTiles = async (api, range) => {
	const before = previousOf(range);
	const tiles = {};
	const [apps, appsBefore] = await Promise.all([countIn(api, range), countIn(api, before)]);
	if (await canRead(api, "Job Opening")) {
		const jobs = await listAll(api, "Job Opening", [], JOB_FIELDS);
		tiles["Open Jobs"] = tileOf(openOn(jobs, range.to), openOn(jobs, before.to));
	}
	let hires = null;
	if (await canRead(api, "Employee")) {
		hires = [await deskHires(api, range), await deskHires(api, before)];
		tiles.Joined = tileOf(hires[0].length, hires[1].length);
	}
	tiles["Received Applications"] = tileOf(apps, appsBefore);
	if (hires) {
		const [now, then] = [
			mean(hires[0].map((hire) => hire.days)),
			mean(hires[1].map((hire) => hire.days)),
		];
		tiles["Avg. Time to Hire"] = tileOf(now, then, {
			format: formatDays,
			lowerIsBetter: true,
		});
	}
	if (await canRead(api, "Job Offer")) {
		const [now, then] = [
			acceptanceRate(await answeredOffers(api, range)),
			acceptanceRate(await answeredOffers(api, before)),
		];
		tiles["Job Offer Acceptance Rate"] = tileOf(now, then, {
			format: (rate) => `${rate}%`,
			points: true,
		});
	}
	// The order of the page: Open Jobs, Joined, Received Applications, Avg. Time, Acceptance.
	return tiles;
};

/** Only the Open Jobs numbers, with the jobs open on the last day of the period and of the one before. */
export const deskOpenJobs = async (api, range) => {
	const jobs = await listAll(api, "Job Opening", [], JOB_FIELDS);
	const before = previousOf(range);
	return { now: openOn(jobs, range.to), before: openOn(jobs, before.to) };
};

/** The Received Applications tile alone. */
export const deskApplicationsTile = async (api, range) =>
	tileOf(await countIn(api, range), await countIn(api, previousOf(range)));

// ---- Applications per week or month ----

export const deskApplications = async (api, range) => {
	const grain = range.days <= 31 ? "week" : "month";
	const starts = bucketStarts(range);
	const bounds = starts.map((start, index) => {
		const end = grain === "week" ? shiftDay(start, 6) : shiftDay(nextMonth(start), -1);
		return {
			from: start < range.from ? range.from : start,
			to: end > range.to ? range.to : end,
			index,
		};
	});
	// One count after the other: the shared site drops a burst of requests.
	const counts = [];
	for (const bound of bounds) counts.push(await countIn(api, bound));
	const previous = await countIn(api, previousOf(range));
	const total = counts.reduce((sum, count) => sum + count, 0);
	if (!total) return { total: 0, change: null, rows: [] };
	return {
		total,
		change: percentChange(total, previous),
		rows: starts.map((start, index) => ({
			label: grain === "week" ? `Week of ${dayLabel(start)}` : monthLabel(start),
			count: counts[index],
		})),
	};
};

// ---- Funnel ----

const biggestDrop = (rows) => {
	let drop = null;
	rows.forEach((row, index) => {
		const next = rows[index + 1];
		if (!next || !row.count) return;
		const lost = row.count - next.count;
		const ratio = lost / row.count;
		if (!drop || ratio > drop.ratio) {
			drop = {
				ratio,
				text: `Biggest drop: ${row.label} → ${next.label} (${share(
					lost,
					row.count
				)} don't pass)`,
			};
		}
	});
	return drop && drop.ratio > 0 ? drop.text : null;
};

export const deskFunnel = async (api, range) => {
	const steps = await funnelSteps(api);
	const applied = await countIn(api, range);
	if (!steps.length || !applied) return { rows: [], drop: null };
	const position = new Map();
	steps.forEach((step, index) =>
		step.stages.forEach((stage) => position.has(stage) || position.set(stage, index))
	);
	const stages = [...position.keys()];
	const reached = new Map();
	const reach = (name, index) => reached.set(name, Math.max(reached.get(name) ?? -1, index));
	if (stages.length && (await canRead(api, "Stage Log"))) {
		const logs = await listAll(
			api,
			"Stage Log",
			[
				["changed_on", ">=", `${range.from} 00:00:00`],
				["to_stage", "in", stages],
			],
			["applicant", "to_stage"]
		);
		logs.forEach((log) => reach(log.applicant, position.get(log.to_stage)));
	}
	if (stages.length) {
		const current = await listAll(
			api,
			"Job Applicant",
			[between(range), ["custom_nh_stage", "in", stages]],
			["name", "custom_nh_stage"]
		);
		current.forEach((row) => reach(row.name, position.get(row.custom_nh_stage)));
	}
	const cohort = new Set(
		(await readChunks(api, [...reached.keys()], [between(range)], ["name"])).map(
			(row) => row.name
		)
	);
	const furthest = [...reached].filter(([name]) => cohort.has(name)).map(([, index]) => index);

	// A joining date still to come is not a hire yet.
	const today = siteDate(await api.getSiteTimeZone(), 0);
	const joinedSince = await listAll(
		api,
		"Employee",
		[
			["job_applicant", "is", "set"],
			["date_of_joining", "between", [range.from, today]],
		],
		["job_applicant"]
	);
	const joined = (
		await readChunks(
			api,
			[...new Set(joinedSince.map((row) => row.job_applicant))],
			[between(range)],
			["name"]
		)
	).length;

	const counts = [
		{ label: "Applied", count: applied },
		...steps.map((step, index) => ({
			label: step.name,
			count: furthest.filter((value) => value >= index).length,
		})),
		{ label: "Joined", count: joined },
	];
	return {
		rows: counts.map((row) => ({ ...row, pct: share(row.count, applied) })),
		drop: biggestDrop(counts),
	};
};

// ---- Sources ----

export const sourceKey = (source, utm) => {
	if (source) return `${source}|`;
	const text = (utm ?? "").trim().toLowerCase();
	return text ? `${text}|campaign` : "|";
};

const sourceRow = (key, count, total) => {
	const [name, kind] = key.split("|");
	return {
		label: labelOf(name),
		campaign: kind === "campaign",
		count,
		pct: share(count, total),
	};
};

export const deskSources = async (api, range) => {
	const groups = await grouped(
		api,
		"Job Applicant",
		["source", "custom_nh_utm_source"],
		[between(range)],
		"source, custom_nh_utm_source"
	);
	const counts = new Map();
	for (const group of groups) {
		const key = sourceKey(group.source, group.custom_nh_utm_source);
		counts.set(key, (counts.get(key) ?? 0) + Number(group.count));
	}
	const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
	return {
		total,
		rows: sortSources([...counts].map(([key, count]) => sourceRow(key, count, total))),
	};
};

/** Runs before every read but the first: the page already loaded once, a later read loads it again. */
export const freshPage = (dash) => {
	let first = true;
	return async () => {
		if (!first) await dash.reload();
		first = false;
	};
};

/** Some keys of an object. */
export const only = (object, ...keys) => Object.fromEntries(keys.map((key) => [key, object[key]]));

// ---- Comparing ----

/** The differences of two values, one line each, so a failure says what is different. */
export const diffOf = (shown, expected, path = "") => {
	if (shown && expected && typeof shown === "object" && typeof expected === "object") {
		const keys = [...new Set([...Object.keys(shown), ...Object.keys(expected)])];
		return keys.flatMap((key) => diffOf(shown[key], expected[key], `${path}.${key}`));
	}
	return shown === expected
		? []
		: [`${path || "value"}: page ${JSON.stringify(shown)}, Desk ${JSON.stringify(expected)}`];
};

/**
 * Reads the page and Desk until they agree. Desk is read before and after the page: other people add
 * records while a test runs, so a page that equals the state before or after the read is right.
 * A page that equals neither is read again until it does or the time is up.
 */
export const expectDeskMatch = (readPage, readDesk, message = "the page equals Desk") =>
	expect
		.poll(
			async () => {
				const before = await readDesk();
				const shown = await readPage();
				const after = await readDesk();
				const differences = diffOf(shown, before);
				if (!differences.length) return [];
				// Desk moved while the page loaded: the page is right when it equals either side.
				const moved = JSON.stringify(before) !== JSON.stringify(after);
				if (moved && !diffOf(shown, after).length) return [];
				return moved
					? ["the data changed while it was read", ...differences]
					: differences;
			},
			{ message, timeout: scaleTimeout(90000), intervals: [1000, 3000] }
		)
		.toEqual([]);

/**
 * Compares the cards one at a time, each with its own short read of the page and Desk. One big read
 * takes so long that other people change the data before it ends. `cards` is
 * `{ name: [readPage, readDesk] }`.
 */
export const expectCardsMatch = async (dash, cards) => {
	for (const [name, [readPage, readDesk]] of Object.entries(cards)) {
		const refresh = freshPage(dash);
		await expectDeskMatch(
			async () => {
				await refresh();
				return readPage();
			},
			readDesk,
			`${name} equals Desk`
		);
	}
};
