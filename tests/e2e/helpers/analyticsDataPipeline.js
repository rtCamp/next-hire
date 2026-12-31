import { nowInZone } from "../utils/dateUtils";
import {
	addIso,
	average,
	closedStatuses,
	compactNumber,
	dayDiff,
	deskCohort,
	deskHired,
	deskJobs,
	deskList,
	deskLogs,
	deskStageOrder,
	deskStages,
	inBatches,
	openedOn,
	pyRound,
	reachedStages,
	siteNow,
	stamp,
} from "./analyticsData";

// Job pipeline, as the page README says each number is counted, rebuilt from Desk's lists.
// `snapshotOf(answer)` and `deskPipeline(...)` give the same shape as `JobPipelinePage.readSnapshot()`.

const TARGET_DAYS = 45;
const STALLED_DAYS = 14;
const DAY = 86400000;

/** What the totals row of the jobs table shows, from the rows. */
const withTotals = (parts) => {
	const rows = Object.values(parts.rows);
	const sum = (pick) => rows.reduce((total, row) => total + pick(row), 0);
	return {
		...parts,
		totals: {
			applied: sum((row) => row.applied),
			stages: Object.fromEntries(
				parts.stages.map((stage) => [stage, sum((row) => row.stages[stage] ?? 0)])
			),
			hired: sum((row) => row.hired),
			daysOpen: rows.length ? Math.round(sum((row) => row.daysOpen) / rows.length) : null,
			overdue: sum((row) => row.overdue),
			health: null,
		},
	};
};

/** The page's own answer as a snapshot. */
export const snapshotOf = (data) => {
	const s = data.summary;
	return withTotals({
		tiles: {
			openJobs: s.open_jobs,
			newJobs: s.new_jobs,
			active: s.active,
			applied: s.applied,
			avgDaysOpen: s.avg_days_open ?? 0,
			overdue: s.overdue,
			offers: s.offers,
			offersAwaiting: s.offers_awaiting,
		},
		funnel: data.funnel.map(({ stage, count, conversion }) => ({
			stage,
			count,
			conversion: conversion ?? null,
		})),
		stageTimes: data.stage_times.map((row) => ({
			stage: row.stage,
			avgDays: row.avg_days,
			limit: row.time_limit,
		})),
		stages: data.stages,
		order: data.rows.map((row) => row.name),
		rows: Object.fromEntries(
			data.rows.map((row) => [
				row.name,
				{
					title: row.title,
					applied: row.applied,
					stages: row.stages,
					hired: row.hired,
					daysOpen: row.days_open,
					overdue: row.overdue,
					health: row.health,
				},
			])
		),
	});
};

/** Active candidates, the overdue ones and the jobs that moved a candidate lately, per open job, as Desk counts them. */
export const deskLoad = async (api, names, stages, closed, now) => {
	const active = async () => {
		const found = new Map();
		const rows = await inBatches(names, (batch) =>
			deskList(api, "Job Applicant", {
				fields: ["job_title", { COUNT: "*", as: "count" }],
				filters: [
					["job_title", "in", batch],
					["status", "not in", closed],
				],
				groupBy: "job_title",
			})
		);
		for (const row of rows) found.set(row.job_title, row.count);
		return found;
	};

	// Overdue: in a stage longer than the job's limit for it. Only candidates in a stage
	// with a limit, and in it for at least the shortest limit, can be overdue.
	const overdue = async () => {
		const limits = new Map();
		for (const [job, rows] of stages) {
			for (const { stage, limit } of rows)
				if (limit > 0) limits.set(`${job}|${stage}`, limit);
		}
		const found = new Map();
		if (!limits.size) return found;
		const shortest = Math.min(...limits.values());
		const limited = [...new Set([...limits.keys()].map((key) => key.split("|")[1]))];
		const cutoff = new Date(stamp(now) - shortest * DAY)
			.toISOString()
			.replace("T", " ")
			.slice(0, 19);
		const waiting = await inBatches(names, (batch) =>
			deskList(api, "Job Applicant", {
				fields: ["job_title", "custom_nh_stage", "custom_nh_stage_since"],
				filters: [
					["job_title", "in", batch],
					["status", "not in", closed],
					["custom_nh_stage", "in", limited],
					["custom_nh_stage_since", "<", cutoff],
				],
			})
		);
		for (const row of waiting) {
			const limit = limits.get(`${row.job_title}|${row.custom_nh_stage}`);
			if (limit && stamp(row.custom_nh_stage_since) < stamp(now) - limit * DAY) {
				found.set(row.job_title, (found.get(row.job_title) ?? 0) + 1);
			}
		}
		return found;
	};

	// A job is Stalled when its candidates wait and none moved stage in the last 14 days.
	const moved = async () => {
		const since = new Date(stamp(now) - STALLED_DAYS * DAY)
			.toISOString()
			.replace("T", " ")
			.slice(0, 19);
		// The page reads every candidate's moves, whoever asks: so does an account that reads everything.
		const everyone = api.as("hr-manager");
		const recent = await deskList(everyone, "Stage Log", {
			fields: ["applicant"],
			filters: [["changed_on", ">", since]],
		});
		const jobs = new Set();
		const rows = await inBatches([...new Set(recent.map((log) => log.applicant))], (batch) =>
			deskList(everyone, "Job Applicant", {
				fields: ["name", "job_title"],
				filters: [["name", "in", batch]],
			})
		);
		for (const row of rows) jobs.add(row.job_title);
		return jobs;
	};

	const [counts, late, movedJobs] = await Promise.all([active(), overdue(), moved()]);
	return { active: counts, overdue: late, movedJobs };
};

/** Submitted offers made in the period (not drafts or cancelled) on the open jobs, or null when the role cannot read Job Offer. */
const deskOffers = async (api, names, range) => {
	const offers = await deskList(api, "Job Offer", {
		fields: ["name", "job_applicant", "status"],
		filters: [
			["offer_date", "between", [range.from, range.to]],
			["status", "!=", "Cancelled"],
			["docstatus", "=", 1],
		],
		denied: true,
	});
	// The page leaves the figure out too when no job matches, whatever the role may read.
	if (offers === null || !names.length) return { offers: null, offersAwaiting: null };
	const applicants = await inBatches(
		[...new Set(offers.map((row) => row.job_applicant))],
		(batch) =>
			deskList(api, "Job Applicant", {
				fields: ["name"],
				filters: [
					["name", "in", batch],
					["job_title", "in", names],
				],
			})
	);
	const own = new Set(applicants.map((row) => row.name));
	const mine = offers.filter((row) => own.has(row.job_applicant));
	return {
		offers: mine.length,
		offersAwaiting: mine.filter((row) => row.status === "Awaiting Response").length,
	};
};

/** The average days a candidate stays in each stage, against the stage's time limit. */
const deskStageTimes = (cohort, logs, stages, order, closed, now) => {
	const spent = new Map();
	for (const row of cohort) {
		const moves = logs.get(row.name) ?? [];
		moves.forEach((move, index) => {
			let end;
			if (index + 1 < moves.length) end = stamp(moves[index + 1].changed_on);
			else if (!closed.includes(row.status) && move.to_stage === row.custom_nh_stage)
				end = stamp(now);
			else return;
			const days = (end - stamp(move.changed_on)) / DAY;
			spent.set(move.to_stage, [...(spent.get(move.to_stage) ?? []), days]);
		});
	}
	const limits = new Map();
	for (const rows of stages.values()) {
		for (const { stage, limit } of rows) {
			if (limit > 0) limits.set(stage, [...(limits.get(stage) ?? []), limit]);
		}
	}
	return order
		.filter((stage) => spent.get(stage)?.length)
		.map((stage) => ({
			stage,
			avgDays: average(spent.get(stage)),
			limit: limits.has(stage) ? average(limits.get(stage)) : null,
		}));
};

/**
 * The Job pipeline numbers for a range and filters, from Desk, as `api`'s role reads Desk.
 * `filters`: `{ department: [names], hiringManager: user }`.
 */
export const deskPipeline = async (api, range, filters = {}) => {
	const tz = await api.getSiteTimeZone();
	const today = nowInZone(tz).date;
	const now = siteNow(tz);
	// Reads go out in waves, so the whole rebuild takes a few seconds and little can change meanwhile.
	const [closed, jobs, allStages] = await Promise.all([
		closedStatuses(api),
		deskJobs(api, { open: true, ...filters }),
		deskStageOrder(api),
	]);
	const names = jobs.map((job) => job.name);
	const [stages, cohort] = await Promise.all([
		deskStages(api, names),
		deskCohort(api, names, range),
	]);
	const used = new Set([...stages.values()].flatMap((rows) => rows.map((row) => row.stage)));
	const order = allStages.filter((stage) => used.has(stage));
	const applicants = cohort.map((row) => row.name);
	const [logs, hired, load, offers] = await Promise.all([
		deskLogs(api, applicants),
		deskHired(api, applicants),
		deskLoad(api, names, stages, closed, now),
		deskOffers(api, names, range),
	]);

	const byStage = new Map();
	const byJob = new Map();
	for (const row of cohort) {
		const reached = reachedStages(row, logs.get(row.name), stages.get(row.job_title) ?? []);
		const counts = byJob.get(row.job_title) ?? new Map();
		for (const stage of reached) counts.set(stage, (counts.get(stage) ?? 0) + 1);
		byJob.set(row.job_title, counts);
		// Across jobs by the overall stage order: a funnel only goes down.
		const furthest = Math.max(-1, ...reached.map((stage) => order.indexOf(stage)));
		for (const stage of order.slice(0, furthest + 1))
			byStage.set(stage, (byStage.get(stage) ?? 0) + 1);
	}

	const counts = [
		["Applied", cohort.length],
		...order.map((stage) => [stage, byStage.get(stage) ?? 0]),
		["Hired", hired.size],
	];
	const funnel = counts.map(([stage, count], index) => ({
		stage,
		count,
		conversion:
			index && counts[index - 1][1] ? pyRound((100 * count) / counts[index - 1][1]) : null,
	}));

	const appliedBy = new Map();
	for (const row of cohort)
		appliedBy.set(row.job_title, (appliedBy.get(row.job_title) ?? 0) + 1);
	const hiredBy = new Map();
	for (const name of hired.keys()) {
		const job = cohort.find((row) => row.name === name).job_title;
		hiredBy.set(job, (hiredBy.get(job) ?? 0) + 1);
	}
	const rows = jobs.map((job) => {
		const daysOpen = Math.max(dayDiff(today, openedOn(job)), 0);
		const active = load.active.get(job.name) ?? 0;
		const overdue = load.overdue.get(job.name) ?? 0;
		let health = "on_track";
		if (active && !load.movedJobs.has(job.name)) health = "stalled";
		else if (overdue || daysOpen > TARGET_DAYS) health = "at_risk";
		return {
			name: job.name,
			title: job.job_title || job.name,
			applied: appliedBy.get(job.name) ?? 0,
			stages: Object.fromEntries(
				(stages.get(job.name) ?? []).map(({ stage }) => [
					stage,
					byJob.get(job.name)?.get(stage) ?? 0,
				])
			),
			hired: hiredBy.get(job.name) ?? 0,
			daysOpen,
			overdue,
			health,
		};
	});
	rows.sort(
		(a, b) => b.applied - a.applied || (a.title < b.title ? -1 : a.title > b.title ? 1 : 0)
	);

	const newSince = addIso(today, -30);
	return withTotals({
		tiles: {
			openJobs: jobs.length,
			newJobs: jobs.filter((job) => openedOn(job) >= newSince).length,
			active: [...load.active.values()].reduce((total, count) => total + count, 0),
			applied: cohort.length,
			avgDaysOpen: rows.length
				? pyRound(rows.reduce((total, row) => total + row.daysOpen, 0) / rows.length)
				: 0,
			overdue: [...load.overdue.values()].reduce((total, count) => total + count, 0),
			...offers,
		},
		funnel,
		stageTimes: deskStageTimes(cohort, logs, stages, order, closed, now),
		stages: order,
		order: rows.map((row) => row.name),
		rows: Object.fromEntries(rows.map(({ name, ...rest }) => [name, rest])),
	});
};

/** Rows whose health breaks the rule, from the figures on the page (Stalled needs the Stage Log, so it is skipped). */
export const healthRuleIssues = (rows) =>
	Object.values(rows)
		.filter(
			(row) =>
				(row.health === "on_track" && (row.overdue > 0 || row.daysOpen > TARGET_DAYS)) ||
				(row.health === "at_risk" && row.overdue === 0 && row.daysOpen <= TARGET_DAYS)
		)
		.map(
			(row) =>
				`${row.title}: ${row.health}, ${row.overdue} overdue, open ${row.daysOpen} days`
		);

/** The words next to a stage's bar: "+x over" is the average minus the limit, else "ok", or "no limit". */
export const stageVerdict = ({ avgDays, limit }) => {
	if (limit === null) return "no limit";
	return avgDays > limit ? `+${Math.round((avgDays - limit) * 10) / 10}d over` : "ok";
};

/** What the tiles show for an answer: the two counts under the titles are written short from 1,000 on. */
export const shownOf = (snapshot) => ({
	...snapshot,
	tiles: {
		...snapshot.tiles,
		newJobs: compactNumber(snapshot.tiles.newJobs),
		applied: compactNumber(snapshot.tiles.applied),
	},
});
