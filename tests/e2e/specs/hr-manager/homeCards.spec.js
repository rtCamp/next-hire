const { test, expect } = require("../../playwright.fixture.cjs");
import {
	deskJobCounts,
	deskNewestJobs,
	diff,
	diffJobRows,
	homeContext,
} from "../../helpers/homeData";
import {
	applicantsEqualDesk,
	cardsEqualDesk,
	evaluationsEqualDesk,
	homeDescribe,
	monthArrows,
	offersEqualDesk,
	pendingEqualDesk,
	scheduleEqualDesk,
	tilesEqualDesk,
	todosEqualDesk,
} from "../../helpers/homeScenarios";
import { scaleTimeout } from "../../utils/timeouts";

const ROLE = "hr-manager";

homeDescribe("HR Manager: Home numbers equal Desk", (home) => {
	tilesEqualDesk("H-02, H-29, H-30, H-31, H-56, H-109", ROLE, { home });
	cardsEqualDesk("H-70, H-98, H-107", ROLE, { home, pr: true });
	applicantsEqualDesk("H-34, H-36, H-63", ROLE, { home });
	todosEqualDesk("H-35, H-45", ROLE, { home });
	offersEqualDesk("H-32, H-59", ROLE, { home });
	pendingEqualDesk("H-19, H-57", ROLE, { home });
	evaluationsEqualDesk("H-21, H-42, H-58", ROLE, { home });
	scheduleEqualDesk("H-07, H-43", ROLE, { home });
	monthArrows("H-09", ROLE, { home });

	test(
		"H-33, H-64, H-03: Jobs card counts equal Desk",
		{ tag: "@readonly" },
		async ({ api }) => {
			await home().goto();
			let rows = [];
			await expect
				.poll(
					async () => {
						await home().reload();
						const ctx = await homeContext({ api, role: ROLE });
						rows = await home().readJobs();
						const counts = await Promise.all(
							rows.map((row) => deskJobCounts(ctx, row.name))
						);
						const newest = await deskNewestJobs(ctx);
						return [
							...diffJobRows(rows, counts),
							...diff(
								newest.map((job) => job.name).sort(),
								rows.map((row) => row.name).sort(),
								"the newest open jobs"
							),
						];
					},
					{ timeout: scaleTimeout(90000), intervals: [500] }
				)
				.toEqual([]);
			// A zero on both sides proves nothing: some job shows each of the three counts.
			for (const column of ["applied", "interviewed", "offered"]) {
				expect(
					rows.some((row) => row[column] !== "-"),
					`no job shows a ${column} count`
				).toBe(true);
			}
		}
	);
});
