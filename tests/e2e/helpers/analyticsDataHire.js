import { nowInZone } from "../utils/dateUtils";
import {
	addIso,
	average,
	closedStatuses,
	dayDiff,
	deskJobs,
	deskList,
	deskLogs,
	deskStages,
	inBatches,
	medianOf,
	openedOn,
	previousOf,
	pyRound,
	siteNow,
	stamp,
} from "./analyticsData";
import { deskLoad } from "./analyticsDataPipeline";

// Time to hire, as the page README says each number is counted, rebuilt from Desk's lists.
// `rawOf(answer)` and `deskHire(...)` give the same shape.

const WEEKS = 13;
const SLOWEST = 5;
const DAY = 86400000;

const unavailable = { acceptance: null, accepted: null, answered: null };

/** The page's own answer in the raw shape. */
export const rawOf = (data) => {
	const s = data.summary;
	return {
		summary: {
			avgDays: s.avg_days,
			previousAvgDays: s.previous_avg_days,
			medianDays: s.median_days,
			previousMedianDays: s.previous_median_days,
			avgFillDays: s.avg_fill_days,
			previousAvgFillDays: s.previous_avg_fill_days,
			acceptance: s.acceptance,
			accepted: s.offers_accepted,
			answered: s.offers_answered,
			hires: s.hires,
			previousHires: s.previous_hires,
		},
		trend: data.trend.map((week) => ({
			week: week.week,
			average: week.average,
			median: week.median,
		})),
		steps: data.steps.map((row) => ({
			step: row.step,
			avgDays: row.avg_days,
			targetDays: row.target_days,
		})),
		departments: Object.fromEntries(
			data.departments.map((row) => [
				row.department ?? "Not set",
				{ hires: row.hires, avgDays: row.avg_days },
			])
		),
		deptOrder: data.departments.map((row) => row.department ?? "Not set"),
		slowest: data.slowest.map((row) => ({
			name: row.name,
			title: row.title,
			department: row.department,
			daysOpen: row.days_open,
			stuckIn: row.stuck_in,
			overdue: row.overdue,
		})),
	};
};

/** The candidates of these jobs who joined in the range, with their days to hire and to fill. */
const deskHires = async (api, jobs, range) => {
	const byName = new Map(jobs.map((job) => [job.name, job]));
	const employees = await deskList(api, "Employee", {
		fields: ["job_applicant", "date_of_joining"],
		filters: [
			["job_applicant", "is", "set"],
			["date_of_joining", "between", [range.from, range.to]],
		],
		denied: true,
	});
	if (employees === null || !byName.size) return [];
	const applicants = new Map(
		(
			await inBatches([...new Set(employees.map((row) => row.job_applicant))], (batch) =>
				deskList(api, "Job Applicant", {
					fields: ["name", "job_title", "creation"],
					filters: [
						["name", "in", batch],
						["job_title", "in", [...byName.keys()]],
					],
				})
			)
		).map((row) => [row.name, row])
	);
	return employees
		.filter((row) => applicants.has(row.job_applicant))
		.map((row) => {
			const applicant = applicants.get(row.job_applicant);
			const job = byName.get(applicant.job_title);
			return {
				applicant: applicant.name,
				job: job.name,
				joinedOn: row.date_of_joining,
				days: Math.max(dayDiff(row.date_of_joining, applicant.creation.slice(0, 10)), 0),
				fillDays: Math.max(dayDiff(row.date_of_joining, openedOn(job)), 0),
			};
		});
};

/** Accepted and declined offers of the range on these jobs' candidates, or nulls without read on Job Offer. */
const deskAcceptance = async (api, jobs, range) => {
	const offers = await deskList(api, "Job Offer", {
		fields: ["job_applicant", "status"],
		filters: [
			["status", "in", ["Accepted", "Rejected"]],
			["offer_date", "between", [range.from, range.to]],
			["docstatus", "=", 1],
		],
		denied: true,
	});
	if (offers === null || !jobs.length) return unavailable;
	const own = new Set(
		(
			await inBatches([...new Set(offers.map((row) => row.job_applicant))], (batch) =>
				deskList(api, "Job Applicant", {
					fields: ["name"],
					filters: [
						["name", "in", batch],
						["job_title", "in", jobs.map((job) => job.name)],
					],
				})
			)
		).map((row) => row.name)
	);
	const answered = offers.filter((row) => own.has(row.job_applicant));
	const accepted = answered.filter((row) => row.status === "Accepted").length;
	return {
		acceptance: answered.length ? Math.round((100 * accepted) / answered.length) : null,
		accepted,
		answered: answered.length,
	};
};

/** Where the hires' time went: the days in each step of the Recruitment Funnel, then to joining. */
const deskSteps = async (api, jobs, hires) => {
	if (!hires.length) return [];
	const funnel = await api
		.as("hr-manager")
		.getDocument("Recruitment Funnel", "Recruitment Funnel");
	const steps = funnel.steps.map((row) => ({
		name: row.step_name,
		stages: (row.stages || "")
			.split(",")
			.map((stage) => stage.trim())
			.filter(Boolean),
	}));
	const stepOf = new Map(
		steps.flatMap((step) => step.stages.map((stage) => [stage, step.name]))
	);
	const logs = await deskLogs(
		api,
		hires.map((hire) => hire.applicant)
	);
	const spent = new Map();
	const add = (name, days) => spent.set(name, (spent.get(name) ?? 0) + days);
	for (const hire of hires) {
		const moves = logs.get(hire.applicant) ?? [];
		let step = steps.length ? steps[0].name : "Screening";
		moves.forEach((move, index) => {
			step = stepOf.get(move.to_stage) ?? step;
			if (index + 1 < moves.length)
				add(step, (stamp(moves[index + 1].changed_on) - stamp(move.changed_on)) / DAY);
		});
		if (moves.length)
			add(
				"Offer and joining",
				Math.max(
					dayDiff(hire.joinedOn, moves[moves.length - 1].changed_on.slice(0, 10)),
					0
				)
			);
	}
	const stages = await deskStages(api, [...new Set(hires.map((hire) => hire.job))]);
	const limits = new Map();
	for (const rows of stages.values()) {
		for (const { stage, limit } of rows)
			if (limit > 0) limits.set(stage, [...(limits.get(stage) ?? []), limit]);
	}
	return [...steps.map((step) => step.name), "Offer and joining"]
		.filter((name) => spent.has(name))
		.map((name) => {
			const own = steps.find((step) => step.name === name)?.stages ?? [];
			const target = own.reduce(
				(total, stage) =>
					total +
					(limits.has(stage)
						? limits.get(stage).reduce((a, b) => a + b, 0) / limits.get(stage).length
						: 0),
				0
			);
			return {
				step: name,
				avgDays: pyRound(spent.get(name) / hires.length, 1),
				targetDays: target ? pyRound(target, 1) : null,
			};
		});
};

/**
 * The Time to hire numbers for a range and filters, from Desk, as `api`'s role reads Desk.
 * `slowest` lists, per job, the stages that could be "stuck in" (a tie has more than one).
 */
export const deskHire = async (api, range, filters = {}) => {
	const tz = await api.getSiteTimeZone();
	const today = nowInZone(tz).date;
	const now = siteNow(tz);
	const jobs = await deskJobs(api, { open: false, ...filters });
	const hires = await deskHires(api, jobs, range);
	const before = await deskHires(api, jobs, previousOf(range));
	const days = hires.map((hire) => hire.days);
	const beforeDays = before.map((hire) => hire.days);

	const start = addIso(today, -(WEEKS * 7) + 1);
	const recent = await deskHires(api, jobs, { from: start, to: today });
	const trend = Array.from({ length: WEEKS }, (_, index) => {
		const begin = addIso(start, index * 7);
		const week = recent
			.filter((hire) => hire.joinedOn >= begin && hire.joinedOn < addIso(begin, 7))
			.map((hire) => hire.days);
		return { week: begin, average: average(week), median: medianOf(week) };
	});

	const departments = new Map();
	for (const hire of hires) {
		const job = jobs.find((item) => item.name === hire.job);
		const key = job.department ?? "Not set";
		departments.set(key, [...(departments.get(key) ?? []), hire.days]);
	}

	const open = jobs
		.filter((job) => job.status === "Open")
		.sort((a, b) => (openedOn(a) < openedOn(b) ? -1 : openedOn(a) > openedOn(b) ? 1 : 0));
	const slowest = open.slice(0, SLOWEST);
	const closed = await closedStatuses(api);
	const stages = await deskStages(
		api,
		slowest.map((job) => job.name)
	);
	const load = await deskLoad(
		api,
		slowest.map((job) => job.name),
		stages,
		closed,
		now
	);
	const waiting = await inBatches(
		slowest.map((job) => job.name),
		(batch) =>
			deskList(api, "Job Applicant", {
				fields: ["job_title", "custom_nh_stage", { COUNT: "*", as: "count" }],
				filters: [
					["job_title", "in", batch],
					["status", "not in", closed],
					["custom_nh_stage", "is", "set"],
				],
				groupBy: "job_title, custom_nh_stage",
			})
	);
	const stuck = (job) => {
		const counts = waiting.filter((row) => row.job_title === job.name);
		const most = Math.max(0, ...counts.map((row) => row.count));
		return counts.filter((row) => row.count === most).map((row) => row.custom_nh_stage);
	};

	return {
		summary: {
			avgDays: average(days),
			previousAvgDays: average(beforeDays),
			medianDays: medianOf(days),
			previousMedianDays: medianOf(beforeDays),
			avgFillDays: average(hires.map((hire) => hire.fillDays)),
			previousAvgFillDays: average(before.map((hire) => hire.fillDays)),
			...(await deskAcceptance(api, jobs, range)),
			hires: hires.length,
			previousHires: before.length,
		},
		trend,
		steps: await deskSteps(api, jobs, hires),
		departments: Object.fromEntries(
			[...departments].map(([name, values]) => [
				name,
				{ hires: values.length, avgDays: average(values) },
			])
		),
		deptOrder: [...departments.keys()],
		slowest: slowest.map((job) => ({
			name: job.name,
			title: job.job_title || job.name,
			department: job.department,
			daysOpen: Math.max(dayDiff(today, openedOn(job)), 0),
			stuckIn: stuck(job),
			overdue: load.overdue.get(job.name) ?? 0,
		})),
		open: open.map((job) => ({
			name: job.name,
			daysOpen: Math.max(dayDiff(today, openedOn(job)), 0),
		})),
	};
};

const TARGET = 30;
const days = (value) => (value == null ? "—" : `${Math.round(value)} days`);
/** The words next to a figure: how far over or under its target. */
export const versus = (value, goal) => {
	if (value == null || goal == null) return "—";
	const gap = Math.round((value - goal) * 10) / 10;
	if (gap > 0) return `+${gap}d over`;
	if (gap < 0) return `${-gap}d under`;
	return "on target";
};
// The change figures only show when there is a period before to compare with. No role of the
// suite may read the hires (Employee), so they are always empty here; a value shows as "?". The hires tile
// is the exception: its change is a plain number.
const change = (value, previous) => (value == null || previous == null ? null : "?");

/** What the page shows for a raw result. */
export const displayOf = (raw) => {
	const s = raw.summary;
	return {
		tiles: {
			avgDays: days(s.avgDays),
			avgChange: change(s.avgDays, s.previousAvgDays),
			medianDays: days(s.medianDays),
			medianChange: change(s.medianDays, s.previousMedianDays),
			fillDays: days(s.avgFillDays),
			fillChange: change(s.avgFillDays, s.previousAvgFillDays),
			acceptance: s.acceptance == null ? "—" : `${s.acceptance}%`,
			acceptanceCaption: s.answered
				? `${s.accepted} of ${s.answered} ${s.answered === 1 ? "offer" : "offers"}`
				: "No answered offers",
			hires: s.hires,
			// The tile prints the size of the change, without a sign (the arrow shows the direction).
			hiresChange:
				s.hires - s.previousHires ? String(Math.abs(s.hires - s.previousHires)) : null,
		},
		steps: raw.steps.map((row) => ({
			step: row.step,
			avgDays: row.avgDays,
			targetDays: row.targetDays,
			verdict: versus(row.avgDays, row.targetDays),
		})),
		departments: raw.deptOrder.map((name) => ({
			department: name,
			hires: raw.departments[name].hires,
			avgDays: Math.round(raw.departments[name].avgDays ?? 0),
			verdict: versus(raw.departments[name].avgDays, TARGET),
		})),
		slowest: raw.slowest.map((row) => ({
			name: row.name,
			title: row.title,
			subtitle:
				[row.department, row.stuckIn && `stuck in ${row.stuckIn}`]
					.filter(Boolean)
					.join(" · ") || "No candidates waiting",
			overdue: row.overdue,
			daysOpen: row.daysOpen,
		})),
	};
};

/** The trend chart's announcement for each week, as the page words it (nothing when no week has a hire). */
export const trendLines = (raw) =>
	raw.trend.map((week, index) => {
		const items = [
			["Average", week.average],
			["Median", week.median],
			[`Target · ${TARGET} days`, TARGET],
		]
			.filter(([, value]) => value != null)
			.sort((a, b) => b[1] - a[1]);
		return `W${index + 1}: ${items
			.map(([label, value]) => `${label} ${value} days`)
			.join(", ")}`;
	});
