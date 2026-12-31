import { expect } from "@playwright/test";
import { scaleTimeout } from "../utils/timeouts";
import { analyticsData, diff, periodRange, queryFor, stableScope } from "./analyticsData";
import { deskPipeline, shownOf, snapshotOf } from "./analyticsDataPipeline";
import {
	deskSources,
	displayOf as sourcesDisplay,
	rawOf as sourcesRaw,
	topIsValid,
} from "./analyticsDataSources";
import { deskHire, displayOf as hireDisplay, rawOf as hireRaw } from "./analyticsDataHire";

// "The page equals Desk", in two steps. 1) The page shows what its own request answered. 2) That
// answer equals the numbers rebuilt from Desk's lists. Step 2 reads both in one poll, so data
// that other people change in the meantime settles; a wrong calculation never does.

// The days in a stage depend on the second the answer was made.
const TOLERANCE = { avgDays: 0.11 };
export const settle = (message) => ({
	message,
	timeout: scaleTimeout(70000),
	intervals: [500, 1500, 3000],
});

/**
 * The range and the filters of a check. `stable: true` filters to a department of real data when the
 * site has one (see `stableScope`), unless the test names a department itself.
 */
const setup = async (p, api, options = {}) => {
	const tz = await api.getSiteTimeZone();
	const range = periodRange(tz, options.period ?? "90");
	const named = options.department ?? [];
	const scope = options.stable && !named.length ? await stableScope(api) : {};
	const filters = {
		department: named.length ? named : scope.department ?? [],
		hiringManager: options.hiringManager ?? "",
	};
	return { range, filters, query: queryFor({ period: options.period, ...filters }) };
};

/** Job pipeline: the page, its answer and Desk agree. Returns the page's snapshot and Desk's. */
export const pipelineMatchesDesk = async (p, api, options = {}) => {
	const { range, filters, query } = await setup(p, api, options);
	const answer = await p.goto(query);
	const ui = await p.readSnapshot();
	expect(
		diff(ui, shownOf(snapshotOf(answer.data))),
		"the page shows what its request answered"
	).toEqual([]);
	let desk;
	await expect
		.poll(async () => {
			const [data, rebuilt] = await Promise.all([
				analyticsData(api, "job-pipeline", range, filters),
				deskPipeline(api, range, filters),
			]);
			desk = rebuilt;
			return diff({ ...snapshotOf(data), order: [] }, { ...rebuilt, order: [] }, TOLERANCE);
		}, settle("the Job pipeline answer differs from Desk"))
		.toEqual([]);
	return { ui, desk, answer, range, filters };
};

/** Candidate source: the page, its answer and Desk agree. */
export const sourcesMatchDesk = async (p, api, options = {}) => {
	const { range, filters, query } = await setup(p, api, options);
	const answer = await p.goto(query);
	const ui = await p.readSnapshot();
	const raw = sourcesRaw(answer.data);
	expect(diff(ui, sourcesDisplay(raw)), "the page shows what its request answered").toEqual([]);
	let desk;
	await expect
		.poll(async () => {
			const data = await analyticsData(api, "candidate-source", range, filters);
			const fresh = sourcesRaw(data);
			desk = await deskSources(
				api,
				range,
				filters,
				fresh.order.filter((source) => source !== "Other")
			);
			const counts = desk.counts;
			if (
				!topIsValid(
					counts,
					fresh.order.filter((source) => source !== "Other")
				)
			) {
				return [
					`the named sources ${fresh.order} are not the largest five of ${JSON.stringify(
						counts
					)}`,
				];
			}
			const rebuilt = { ...desk, counts: undefined };
			return diff({ ...fresh, order: [] }, { ...rebuilt, order: [] });
		}, settle("the Candidate source answer differs from Desk"))
		.toEqual([]);
	return { ui, desk, answer, raw, range, filters };
};

/** Time to hire: the page's answer and Desk agree (the page's own reading is checked by the caller). */
export const hireMatchesDesk = async (p, api, options = {}) => {
	const { range, filters, query } = await setup(p, api, options);
	const answer = await p.goto(query);
	const ui = await p.readSnapshot();
	expect(
		diff(ui, hireDisplay(hireRaw(answer.data))),
		"the page shows what its request answered"
	).toEqual([]);
	let desk;
	await expect
		.poll(async () => {
			const data = await analyticsData(api, "time-to-hire", range, filters);
			const fresh = hireRaw(data);
			desk = await deskHire(api, range, filters);
			return compareHire(fresh, desk);
		}, settle("the Time to hire answer differs from Desk"))
		.toEqual([]);
	return { ui, desk, answer, raw: hireRaw(answer.data), range, filters };
};

/** Differences between the answer and Desk. Ties (the slowest roles, "stuck in") may go either way. */
export const compareHire = (fresh, desk) => {
	const found = diff(
		{
			summary: fresh.summary,
			trend: fresh.trend,
			steps: fresh.steps,
			departments: fresh.departments,
		},
		{
			summary: desk.summary,
			trend: desk.trend,
			steps: desk.steps,
			departments: desk.departments,
		},
		{ avgDays: 0.11 }
	);
	const byName = new Map(desk.open.map((job) => [job.name, job.daysOpen]));
	const sortedDays = [...byName.values()].sort((a, b) => b - a).slice(0, 5);
	if (JSON.stringify(fresh.slowest.map((row) => row.daysOpen)) !== JSON.stringify(sortedDays)) {
		found.push(
			`slowest days: page ${fresh.slowest.map((row) => row.daysOpen)}, Desk ${sortedDays}`
		);
	}
	for (const row of fresh.slowest) {
		if (byName.get(row.name) !== row.daysOpen)
			found.push(`${row.name}: days open ${row.daysOpen}, Desk ${byName.get(row.name)}`);
		const own = desk.slowest.find((item) => item.name === row.name);
		if (own && own.overdue !== row.overdue)
			found.push(`${row.name}: overdue ${row.overdue}, Desk ${own.overdue}`);
		if (own && row.stuckIn && !own.stuckIn.includes(row.stuckIn))
			found.push(`${row.name}: stuck in ${row.stuckIn}, Desk ${own.stuckIn}`);
	}
	return found;
};
