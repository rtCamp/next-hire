import {
	addIso,
	average,
	dayDiff,
	deskCohort,
	deskHired,
	deskJobs,
	deskList,
	deskLogs,
	deskStages,
	inBatches,
	previousOf,
	pyRound,
	reachedStages,
} from "./analyticsData";

// Candidate source, as the page README says each number is counted, rebuilt from Desk's lists.
// `rawOf(answer)` and `deskSources(...)` give the same shape. `displayOf(raw)` is what the page shows.

const TOP = 5;
const WEEKS = 12;
const MIN_APPLICANTS = 5;

// A candidate's source is their Source, else their UTM source (lower case, then written as a title), else "Not set".
const title = (text) =>
	text.replace(/[A-Za-z]+/g, (word) => word[0].toUpperCase() + word.slice(1).toLowerCase());
export const sourceLabel = (row) => {
	if (row.source) return row.source;
	const utm = (row.custom_nh_utm_source || "").trim().toLowerCase();
	return utm ? title(utm) : "Not set";
};

/** The page's own answer in the raw shape. */
export const rawOf = (data) => ({
	summary: {
		applicants: data.summary.applicants,
		previousApplicants: data.summary.previous_applicants,
		hires: data.summary.hires,
		previousHires: data.summary.previous_hires,
		best: data.summary.best_source && {
			source: data.summary.best_source.source,
			rate: data.summary.best_source.hire_rate,
		},
		avgMatch: data.summary.avg_match,
		fastest: data.summary.fastest_source && {
			source: data.summary.fastest_source.source,
			days: data.summary.fastest_source.days,
		},
	},
	order: data.rows.map((row) => row.source),
	rows: Object.fromEntries(data.rows.map((row) => [row.source, rowOf(row)])),
	totals: rowOf(data.totals),
	weeks: data.weeks.map((week) => ({ week: week.week, counts: week.counts })),
});

const rowOf = (row) => ({
	applied: row.applied,
	screened: row.screened,
	interviewed: row.interviewed,
	offered: row.offered,
	hired: row.hired,
	hireRate: row.hire_rate,
	avgMatch: row.avg_match,
	avgDays: row.avg_days_to_hire,
});

/**
 * The Candidate source numbers from Desk, as `api`'s role reads Desk. `top` is the list of sources
 * the page shows by name: when two sources tie for the last place either may be shown, so the
 * page's list is used (`topIsValid` says it is a fair choice). Without it, the largest five.
 */
export const deskSources = async (api, range, filters = {}, top) => {
	// Reads go out in waves, so the whole rebuild takes a few seconds and little can change meanwhile.
	const jobs = await deskJobs(api, { open: false, ...filters });
	const names = jobs.map((job) => job.name);
	const previous = previousOf(range);
	const start = addIso(range.to, -(WEEKS * 7) + 1);
	const [stages, cohort, before, weekly] = await Promise.all([
		deskStages(api, names),
		deskCohort(api, names, range),
		deskCohort(api, names, previous),
		deskCohort(api, names, { from: start, to: range.to }),
	]);
	const applicants = cohort.map((row) => row.name);
	// A role that cannot read Interview or Job Offer gets "—" (null), not 0.
	const refused = { Interview: false, "Job Offer": false };
	const [logs, hired, interviews, offers, beforeHired] = await Promise.all([
		deskLogs(api, applicants),
		deskHired(api, applicants),
		inBatches(applicants, (batch) =>
			deskList(api, "Interview", {
				fields: ["job_applicant"],
				filters: [
					["job_applicant", "in", batch],
					["status", "!=", "Cancelled"],
				],
				denied: true,
			}).then((rows) => {
				refused.Interview ||= rows === null;
				return rows ?? [];
			})
		),
		inBatches(applicants, (batch) =>
			deskList(api, "Job Offer", {
				fields: ["job_applicant"],
				filters: [
					["job_applicant", "in", batch],
					["docstatus", "=", 1],
				],
				denied: true,
			}).then((rows) => {
				refused["Job Offer"] ||= rows === null;
				return rows ?? [];
			})
		),
		deskHired(
			api,
			before.map((row) => row.name)
		),
	]);
	const interviewed = new Set(interviews.map((row) => row.job_applicant));
	const offered = new Set(offers.map((row) => row.job_applicant));

	const counts = new Map();
	for (const row of cohort)
		counts.set(sourceLabel(row), (counts.get(sourceLabel(row)) ?? 0) + 1);
	const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
	const shown = top ?? ranked.slice(0, TOP).map(([source]) => source);
	const groupOf = (label) => (shown.includes(label) ? label : "Other");
	const sources = [
		...shown,
		...(cohort.some((row) => groupOf(sourceLabel(row)) === "Other") ? ["Other"] : []),
	];

	const stats = new Map(
		sources.map((source) => [
			source,
			{
				applied: 0,
				screened: 0,
				interviewed: 0,
				offered: 0,
				hired: 0,
				days: [],
				matches: [],
			},
		])
	);
	for (const row of cohort) {
		const stat = stats.get(groupOf(sourceLabel(row)));
		stat.applied += 1;
		if (reachedStages(row, logs.get(row.name), stages.get(row.job_title) ?? []).length > 1)
			stat.screened += 1;
		stat.interviewed += interviewed.has(row.name) ? 1 : 0;
		stat.offered += offered.has(row.name) ? 1 : 0;
		if (hired.has(row.name)) {
			stat.hired += 1;
			stat.days.push(Math.max(dayDiff(hired.get(row.name), row.creation.slice(0, 10)), 0));
		}
		if (Number(row.custom_nh_match_score))
			stat.matches.push(Number(row.custom_nh_match_score));
	}
	const rows = Object.fromEntries(
		sources.map((source) => {
			const stat = stats.get(source);
			return [
				source,
				{
					applied: stat.applied,
					screened: stat.screened,
					interviewed: refused.Interview ? null : stat.interviewed,
					offered: refused["Job Offer"] ? null : stat.offered,
					hired: stat.hired,
					hireRate: stat.applied ? pyRound((100 * stat.hired) / stat.applied, 1) : null,
					avgMatch: average(stat.matches),
					avgDays: average(stat.days),
				},
			];
		})
	);
	const list = sources.map((source) => ({ source, ...rows[source] }));
	const rated = list.filter((row) => row.applied >= MIN_APPLICANTS && row.hired);
	const best = rated.length ? rated.reduce((a, b) => (b.hireRate > a.hireRate ? b : a)) : null;
	const withDays = list.filter((row) => row.avgDays !== null);
	const fastest = withDays.length
		? withDays.reduce((a, b) => (b.avgDays < a.avgDays ? b : a))
		: null;
	const allDays = [...stats.values()].flatMap((stat) => stat.days);
	const allMatches = [...stats.values()].flatMap((stat) => stat.matches);

	const weeks = Array.from({ length: WEEKS }, (_, index) => {
		const begin = addIso(start, index * 7);
		const end = addIso(begin, 7);
		const found = {};
		for (const row of weekly) {
			const day = row.creation.slice(0, 10);
			if (day >= begin && day < end) {
				const group = groupOf(sourceLabel(row));
				found[group] = (found[group] ?? 0) + 1;
			}
		}
		return { week: begin, counts: found };
	});

	return {
		summary: {
			applicants: cohort.length,
			previousApplicants: before.length,
			hires: hired.size,
			previousHires: beforeHired.size,
			best: best && { source: best.source, rate: best.hireRate },
			avgMatch: average(allMatches),
			fastest: fastest && { source: fastest.source, days: fastest.avgDays },
		},
		order: sources,
		rows,
		totals: {
			applied: cohort.length,
			screened: list.reduce((total, row) => total + row.screened, 0),
			interviewed: refused.Interview
				? null
				: list.reduce((total, row) => total + row.interviewed, 0),
			offered: refused["Job Offer"]
				? null
				: list.reduce((total, row) => total + row.offered, 0),
			hired: hired.size,
			hireRate: cohort.length ? pyRound((100 * hired.size) / cohort.length, 1) : null,
			avgMatch: average(allMatches),
			avgDays: average(allDays),
		},
		weeks,
		counts: Object.fromEntries(counts),
	};
};

/** True when `top` is a fair "five largest": no source left out is larger than one shown. */
export const topIsValid = (counts, top) =>
	top.every((shown) =>
		Object.entries(counts).every(
			([source, count]) => top.includes(source) || count <= counts[shown]
		)
	) && top.length === Math.min(TOP, Object.keys(counts).length);

const percent = (value, total) => (total ? Math.round((100 * value) / total) : 0);
const compact = (value) =>
	new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(value);
/** The change against the period before, as the tile shows it (null when there is nothing to compare). */
const changeText = (value, previous) => {
	if (value == null || !previous) return null;
	return `${compact(Math.abs(Math.round((100 * (value - previous)) / previous)))}%`;
};

/** What the page shows for a raw result: rounded numbers, "—" as null, "Best" flags and the share bars. */
export const displayOf = (raw) => {
	const s = raw.summary;
	const rows = raw.order.map((source) => ({ source, ...raw.rows[source] }));
	const counted = rows.filter((row) => row.applied > 0);
	const lowest = (key) => {
		const values = counted.filter((row) => row[key] != null).map((row) => row[key]);
		return values.length ? Math.min(...values) : null;
	};
	const highest = (key) => {
		const values = counted.filter((row) => row[key] != null).map((row) => row[key]);
		// A highest value of 0 (no hires, no match) is not a best.
		return values.length && Math.max(...values) > 0 ? Math.max(...values) : null;
	};
	const bests = {
		hireRate: highest("hireRate"),
		avgMatch: highest("avgMatch"),
		avgDays: lowest("avgDays"),
	};
	const shown = (row) => ({
		applied: row.applied,
		screened: row.screened,
		interviewed: row.interviewed,
		offered: row.offered,
		hired: row.hired,
		hireRate: row.hireRate,
		avgMatch: row.avgMatch == null ? null : Math.round(row.avgMatch),
		avgDays: row.avgDays == null ? null : Math.round(row.avgDays),
	});
	const best = (row, key) => rows.length > 1 && row[key] != null && row[key] === bests[key];
	const shares = Object.fromEntries(
		rows.map((row) => {
			const applicants = percent(row.applied, raw.totals.applied);
			const hires = percent(row.hired, raw.totals.hired);
			return [row.source, { applicants, hires, gap: hires - applicants }];
		})
	);
	return {
		tiles: {
			applicants: s.applicants,
			applicantsChange: changeText(s.applicants, s.previousApplicants),
			hires: s.hires,
			hiresChange: changeText(s.hires, s.previousHires),
			bestHireRate: s.best ? `${s.best.rate}%` : "—",
			bestSource: s.best ? s.best.source : "Not enough hires yet",
			avgMatch: s.avgMatch != null ? `${Math.round(s.avgMatch)}%` : "—",
			fastest: s.fastest ? `${Math.round(s.fastest.days)} days` : "—",
			fastestSource: s.fastest ? `${s.fastest.source}, avg. time to hire` : "No hires yet",
		},
		shares: { applicants: raw.totals.applied, hires: raw.totals.hired, rows: shares },
		order: raw.order,
		rows: Object.fromEntries(
			rows.map((row) => [
				row.source,
				{
					...shown(row),
					best: {
						hireRate: best(row, "hireRate"),
						avgMatch: best(row, "avgMatch"),
						avgDays: best(row, "avgDays"),
					},
				},
			])
		),
		totals: {
			...shown(raw.totals),
			best: { hireRate: false, avgMatch: false, avgDays: false },
		},
	};
};

/** The chart's announcement for each week, as the page words it. */
export const weekLines = (raw) =>
	raw.weeks.map((week, index) => {
		const items = raw.order
			.map((source) => ({ source, value: week.counts[source] ?? 0 }))
			.sort((a, b) => b.value - a.value);
		return `W${index + 1}: ${items.map((item) => `${item.source} ${item.value}`).join(", ")}`;
	});
