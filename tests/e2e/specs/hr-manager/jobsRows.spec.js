const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { JobsPage, legendStatuses, statusBarOf } from "../../pageObjects/jobsPage";
import {
	daysTone,
	deskApplicants,
	deskDaysOpen,
	deskJobs,
	deskJobsNamed,
	deskOrder,
	deskManagers,
	deskTeam,
	outOfOrder,
	seedSortJobs,
	siteToday,
	teamLabel,
	userNames,
} from "../../helpers/jobsData";
import { uniqueName } from "../../utils/names";
import { credentialsFor } from "../../utils/roles";
import { scaleTimeout } from "../../utils/timeouts";

test.describe("HR Manager: Jobs list rows", () => {
	/** @type {JobsPage} */ let jobs;

	test.beforeEach(async ({ page }) => {
		await allure.story("Jobs");
		jobs = new JobsPage(page);
	});

	test("J-04: Applicant status bar and hover card match Desk", async ({ page, api, hiring }) => {
		const term = uniqueName("Bar");
		const job = await hiring.createJob({ title: `${term} Seed` });
		const [first, second, third, fourth, fifth] = await Promise.all(
			[1, 2, 3, 4, 5].map(() => hiring.createApplicant({ job }))
		);
		await hiring.setApplicantStatus({ applicant: third, status: "Hold" });
		await hiring.setApplicantStatus({ applicant: fourth, status: "Accepted" });
		await hiring.rejectApplicant({ applicant: fifth });
		expect([first.name, second.name]).toHaveLength(2);

		await jobs.gotoSearch(term);
		const bar = statusBarOf(jobs.row(`${term} Seed`));

		// Accepted and Rejected are not active, so the bar leaves them out.
		await expect(bar).toHaveAccessibleName("Open: 2, Hold: 1");
		await bar.hover();
		await expect(page.getByText("3 active candidates")).toBeVisible();
		await expect(
			page.getByRole("listitem").filter({ hasText: /^Open\s*2\s*67%$/ })
		).toBeVisible();
		await expect(
			page.getByRole("listitem").filter({ hasText: /^Hold\s*1\s*33%$/ })
		).toBeVisible();
		const unused = (await legendStatuses(page)).filter(
			(status) => !["Open", "Hold"].includes(status)
		);
		await expect(page.getByText(`None in ${unused.join(", ")}`)).toBeVisible();
		const desk = (await deskApplicants(api, [job.name]))[job.name].statuses;
		expect({
			open: desk.Open,
			hold: desk.Hold,
			accepted: desk.Accepted,
			rejected: desk.Rejected,
		}).toEqual({
			open: 2,
			hold: 1,
			accepted: 1,
			rejected: 1,
		});
	});

	test("J-05, J-89: Days open equals Desk and turns amber at 30 days, red at 60, gray when closed", async ({
		api,
		hiring,
	}) => {
		const term = uniqueName("Days");
		const plan = [
			["D29", 29, "Open"],
			["D30", 30, "Open"],
			["D59", 59, "Open"],
			["D60", 60, "Open"],
			["Done", 70, "Closed"],
		];
		for (const [name, openedDay, status] of plan) {
			await hiring.createJob({ title: `${term} ${name}`, openedDay: -openedDay, status });
		}

		await jobs.gotoSearch(term, "&sort=days_open&order=asc");

		const rows = await jobs.readRows();
		const today = await siteToday(api);
		const desk = await deskJobs(api, [["job_title", "like", `%${term}%`]]);
		const seen = Object.fromEntries(
			rows.map((row) => [row.title.replace(`${term} `, ""), [row.days, row.daysTone]])
		);
		expect(seen).toEqual({
			D29: [29, "gray"],
			D30: [30, "amber"],
			D59: [59, "amber"],
			D60: [60, "red"],
			// A closed job counts to its closed date and stays gray, whatever its age.
			Done: [70, "gray"],
		});
		for (const job of desk) {
			const days = deskDaysOpen(job, today);
			const row = rows.find((item) => item.name === job.name);
			expect([row.days, row.daysTone]).toEqual([days, daysTone(job, days)]);
		}
		// Ascending keeps open jobs first, closed ones last.
		expect(rows.map((row) => row.title.replace(`${term} `, ""))).toEqual([
			"D29",
			"D30",
			"D59",
			"D60",
			"Done",
		]);
	});

	test("J-06, J-07, J-87, J-42: Last activity is the later of the job's change and its newest applicant, and the default sort follows it", async ({
		api,
		hiring,
	}) => {
		const term = uniqueName("Last");
		const seeded = await seedSortJobs(hiring, term);
		const names = Object.values(seeded).map((job) => job.name);

		await jobs.gotoSearch(term);

		const today = await siteToday(api);
		const desk = await deskJobs(api, [["name", "in", names]]);
		const counts = await deskApplicants(api, names);
		const last = Object.fromEntries(
			Object.entries(counts).map(([name, value]) => [name, value.last])
		);
		const want = deskOrder(desk, "last_updated", "desc", { today, last });
		expect(await jobs.names()).toEqual(want);
		// Echo got its applicant after every job was made, so it is on top. Its own change is older.
		expect((await jobs.titles())[0]).toBe(`${term} Echo`);
		await expect(jobs.heading).toHaveText("All jobs");
		const labels = (await jobs.readRows()).map((row) => row.last);
		expect(outOfOrder(labels)).toEqual([]);

		// Ascending is the reverse of descending, ties included.
		await jobs.flipSort();
		await jobs.waitForUrl("order", "asc");
		expect(await jobs.names()).toEqual([...want].reverse());
		expect(
			outOfOrder(
				(await jobs.readRows()).map((row) => row.last),
				{ descending: false }
			)
		).toEqual([]);
	});

	test(
		"J-93: Last activity never gets newer down the whole list, in both directions",
		{ tag: "@readonly" },
		async () => {
			// Reads every job and asks Desk about each: slow on a busy site.
			test.slow();
			// Others add data while this reads, so the read is repeated until two reads of one list agree.
			for (const order of ["", "&order=asc"]) {
				await expect
					.poll(
						async () => {
							await jobs.goto(`?sort=last_updated${order}`);
							await jobs.loadEverything();
							const labels = (await jobs.readEveryRow()).map((row) => row.last);
							return outOfOrder(labels, { descending: !order })
								.slice(0, 3)
								.join("; ");
						},
						{ timeout: scaleTimeout(60000) }
					)
					.toBe("");
			}
		}
	);

	test("J-15: Job type badge is blue for Public, violet for Private and gray for any other type", async ({
		hiring,
		api,
	}) => {
		const term = uniqueName("Type");
		const made = {};
		for (const type of ["Public", "Private", "Campus"]) {
			made[type] = await hiring.createJob({ title: `${term} ${type}` });
			await api.updateDocument("Job Opening", made[type].name, { custom_nh_job_type: type });
		}

		await jobs.gotoSearch(term);

		const rows = await jobs.readRows();
		const seen = Object.fromEntries(
			rows.map((row) => [row.title.replace(`${term} `, ""), [row.type, row.typeTone]])
		);
		// The code (JOB_TYPES) gives Private violet: the manual test said "other types gray".
		expect(seen).toEqual({
			Public: ["Public", "blue"],
			Private: ["Private", "violet"],
			Campus: ["Campus", "gray"],
		});
	});

	test("J-19: Priority badge and hiring team: managers first, then stage teams, each person once", async ({
		page,
		api,
		hiring,
	}) => {
		const term = uniqueName("Team");
		const masters = await hiring.masters();
		const manager = credentialsFor("hr-manager");
		const panelist = credentialsFor("interviewer2");
		const stages = masters.stageRows.map((row, index) => ({
			...row,
			// The manager is on a stage team too: still shown once, as a manager.
			team: index === 0 ? `${panelist.email}, ${manager.email}` : "",
		}));
		const urgent = await hiring.createJob({
			title: `${term} Urgent`,
			priority: "Urgent",
			hiringManagers: ["hr-manager"],
			stages,
		});
		await hiring.createJob({ title: `${term} Low`, priority: "Low" });

		await jobs.gotoSearch(term);

		const rows = await jobs.readRows();
		const byTitle = Object.fromEntries(
			rows.map((row) => [row.title.replace(`${term} `, ""), row])
		);
		expect([byTitle.Urgent.priority, byTitle.Urgent.priorityTone]).toEqual(["Urgent", "red"]);
		expect([byTitle.Low.priority, byTitle.Low.priorityTone]).toEqual(["Low", "gray"]);
		expect(byTitle.Low.team).toBe("No hiring team");

		const team = await deskTeam(api, urgent.name);
		const full = await userNames(api, [...new Set([...team.managers, ...team.panel])]);
		const people = [...new Set([...team.managers, ...team.panel])];
		const label = (user) => teamLabel(full, team.managers, user);
		expect(byTitle.Urgent.team).toBe(people.map(label).join(", "));
		expect(people).toHaveLength(2);

		// The first avatar's tooltip names the person and the role.
		await jobs
			.row(`${term} Urgent`)
			.getByRole("img", { name: label(people[0]) })
			.first()
			.hover();
		await expect(page.getByRole("tooltip").getByText(label(people[0]))).toBeVisible();
	});

	test(
		"J-109: Priority, job type and hiring managers of every job made before the tests equal Desk",
		{ tag: "@readonly" },
		async ({ api }) => {
			// Reads every job and asks Desk about each: slow on a busy site.
			test.slow();
			await expect
				.poll(
					async () => {
						await jobs.goto();
						await jobs.loadEverything();
						const rows = (await jobs.readEveryRow()).filter(
							(row) => !row.title.startsWith("E2E ")
						);
						const desk = await deskJobsNamed(
							api,
							rows.map((row) => row.name)
						);
						const wrong = [];
						// One call for the managers of every job: a call per job is too slow for this many jobs.
						const managersOf = await deskManagers(api);
						const names = await userNames(api, [
							...new Set(Object.values(managersOf).flat()),
						]);
						for (const job of desk) {
							const row = rows.find((item) => item.name === job.name);
							const managers = managersOf[job.name] ?? [];
							const asManagers = managers.map(
								(user) => `${names[user] ?? user} (manager)`
							);
							const got = [
								row.priority,
								row.type,
								row.team.split(", ").slice(0, managers.length),
							];
							const expected = [
								job.custom_nh_priority || null,
								job.custom_nh_job_type || null,
								asManagers,
							];
							if (JSON.stringify(got) !== JSON.stringify(expected)) {
								wrong.push(
									`${job.name}: page ${JSON.stringify(
										got
									)} desk ${JSON.stringify(expected)}`
								);
							}
						}
						return wrong.slice(0, 3).join("\n") || `${desk.length} rows`;
					},
					{ timeout: scaleTimeout(90000) }
				)
				.toMatch(/^\d+ rows$/);
		}
	);
});
