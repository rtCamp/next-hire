import { expect, test } from "@playwright/test";
import { JobPage } from "../pageObjects/jobPage";
import {
	applicantStatuses,
	applicantsOf,
	deskTiles,
	pageSummary,
	seedJobWith,
	seedRichJob,
	siteSettings,
	statusCounts,
} from "./jobViewData";

// Board, list and move checks that HR Manager and HR User both run.

const sorted = (names) => [...names].sort();
const urlHas = (expected) => (url) =>
	Object.entries(expected).every(([key, value]) => url.searchParams.get(key) === value);

/** One column per Job Applicant status, with Desk's counts and cards, and the stage on each card. */
export const boardMatchesDesk = async ({ page, hiring, api }) => {
	const { job } = await seedRichJob(hiring);
	const jobPage = new JobPage(page);
	const statuses = await applicantStatuses(api);
	const counts = await statusCounts(api, job.name);

	await jobPage.goto(job.name);
	await jobPage.candidatesReady();

	// The columns draw after the tiles: read their names until they are all there.
	await expect.poll(() => jobPage.columnNames()).toEqual(statuses);
	for (const status of statuses) {
		const rows = await applicantsOf(api, job.name, status);
		await expect(jobPage.columnCount(status)).toHaveText(String(counts[status] ?? 0));
		await expect(jobPage.cards(status)).toHaveCount(rows.length);
		await expect(
			jobPage.column(status).getByText("No candidates", { exact: true })
		).toHaveCount(rows.length ? 0 : 1);
		for (const row of rows) {
			await expect(jobPage.cardBox(status, row.applicant_name)).toContainText(
				row.custom_nh_stage
			);
		}
	}
	// The seed puts people in more than one column, so a board that shows only one cannot pass.
	expect(Object.keys(counts).length).toBeGreaterThan(2);
};

/** List view: rows, Status menu, search and sort follow Desk, and the URL keeps view, status, q, sort and order. */
export const listSearchSort = async ({ page, hiring, api }) => {
	const { job, people } = await seedRichJob(hiring);
	const jobPage = new JobPage(page);
	const statuses = await applicantStatuses(api);
	const inOrder = (order) =>
		api.getDocList("Job Applicant", [["job_title", "=", job.name]], {
			fields: ["applicant_name", "status"],
			limit: 0,
			orderBy: order,
		});
	// The list shows every status, Accepted and Rejected included, until a Status is picked.
	const everyone = (rows) => rows.map((row) => row.applicant_name);

	await jobPage.goto(job.name, { view: "list" });
	await expect(jobPage.listRows.first()).toBeVisible();
	const allNames = everyone(await applicantsOf(api, job.name));
	expect(sorted(await jobPage.listNames())).toEqual(sorted(allNames));
	await expect(jobPage.listFooter).toHaveText(`${allNames.length} of ${allNames.length}`);

	// Status menu: All first, then every status. Picking one keeps the view in the URL.
	// Each option ends with its candidate count (All counts every status).
	const counts = await statusCounts(api, job.name);
	const allCount = Object.values(counts).reduce((sum, count) => sum + count, 0);
	expect(await jobPage.statusOptions()).toEqual([
		{ label: "All", count: allCount },
		...statuses.map((label) => ({ label, count: counts[label] ?? 0 })),
	]);
	await jobPage.chooseStatus("Open");
	await expect(page).toHaveURL(urlHas({ status: "Open", view: "list" }));
	const open = (await applicantsOf(api, job.name, "Open")).map((row) => row.applicant_name);
	await expect.poll(async () => sorted(await jobPage.listNames())).toEqual(sorted(open));

	// A status with nobody says so.
	await jobPage.goto(job.name, { view: "list", status: "Declined" });
	await expect(page.getByText("No Declined candidates")).toBeVisible();

	// Search finds one person by name, and says so when nobody matches.
	const target = people.hold.applicant_name;
	await jobPage.goto(job.name, { view: "list" });
	await jobPage.search.fill(target);
	await expect(page).toHaveURL(urlHas({ q: target, view: "list" }));
	await expect.poll(() => jobPage.listNames()).toEqual([target]);
	await jobPage.search.fill(`${target} no such person`);
	await expect(page.getByText("No candidate matches this search.")).toBeVisible();
	await jobPage.search.clear();
	await expect(page).toHaveURL(urlHas({ view: "list" }));

	// Sort by name, then flip the direction. `order` is in the URL only when flipped.
	await jobPage.chooseSort("Applicant Name");
	await expect(page).toHaveURL(urlHas({ sort: "name", view: "list" }));
	const ascending = everyone(await inOrder("applicant_name asc, name asc"));
	await expect.poll(() => jobPage.listNames()).toEqual(ascending);
	await jobPage.orderButton.click();
	await expect(page).toHaveURL(urlHas({ sort: "name", order: "desc" }));
	await expect.poll(() => jobPage.listNames()).toEqual([...ascending].reverse());
};

/** Moving a card with its Move menu, then by dragging: the card changes column and Desk holds the new status. */
export const moveCandidate = async ({ page, hiring, api }) => {
	// Seven moves, five by menu and two by drag: more than a minute on a slow day. Three times the
	// timeout, as test.slow() gives (that call is counted once for this whole file).
	test.setTimeout(test.info().timeout * 3);
	const { job, people } = await seedJobWith(hiring, 1);
	const [person] = people;
	const jobPage = new JobPage(page);
	const statuses = await applicantStatuses(api);
	const status = () => api.getDocument("Job Applicant", person.name).then((doc) => doc.status);
	const stage = (await api.getDocument("Job Applicant", person.name)).custom_nh_stage;

	await jobPage.goto(job.name);
	await jobPage.candidatesReady();
	let from = "Open";
	for (const to of ["Hold", "Accepted", "Open", "Declined", "Open"]) {
		// The menu never offers the status the card is in.
		await jobPage.cardBox(from, person.applicant_name).hover();
		await jobPage.moveButton(person.applicant_name).click();
		await expect(page.getByRole("menuitem")).toHaveText(
			statuses.filter((name) => name !== from)
		);
		await page.getByRole("menuitem", { name: to, exact: true }).click();
		await expect(jobPage.card_(to, person.applicant_name)).toBeVisible();
		await expect(jobPage.cards(from)).toHaveCount(0);
		await expect.poll(status).toBe(to);
		from = to;
	}
	// The move changes the status only: the candidate stays in its stage.
	expect((await api.getDocument("Job Applicant", person.name)).custom_nh_stage).toBe(stage);

	await jobPage.drag("Open", person.applicant_name, "Replied");
	await expect(jobPage.cards("Replied")).toHaveCount(1);
	await expect.poll(status).toBe("Replied");
	await jobPage.drag("Replied", person.applicant_name, "Open");
	await expect(jobPage.cards("Open")).toHaveCount(1);
	await expect.poll(status).toBe("Open");
};

/**
 * JP-24: a card is moved with its Move menu, then by dragging, and only the screen is checked. The
 * card leaves the old column and shows in the new one, and it is still there after a reload.
 * The status and stage in Desk are not read here.
 */
export const moveCandidateOnScreen = async ({ page, hiring }) => {
	// Seven moves, five by menu and two by drag: more than a minute on a slow day.
	test.slow();
	const { job, people } = await seedJobWith(hiring, 1);
	const [person] = people;
	const jobPage = new JobPage(page);

	await jobPage.goto(job.name);
	await jobPage.candidatesReady();
	let from = "Open";
	for (const to of ["Hold", "Accepted", "Open", "Declined", "Open"]) {
		await jobPage.cardBox(from, person.applicant_name).hover();
		await jobPage.moveButton(person.applicant_name).click();
		// The menu never offers the column the card is in.
		await expect(page.getByRole("menuitem", { name: from, exact: true })).toHaveCount(0);
		await page.getByRole("menuitem", { name: to, exact: true }).click();
		await expect(jobPage.card_(to, person.applicant_name)).toBeVisible();
		await expect(jobPage.cards(from)).toHaveCount(0);
		await page.reload();
		await jobPage.candidatesReady();
		await expect(jobPage.card_(to, person.applicant_name)).toBeVisible();
		from = to;
	}

	await jobPage.drag("Open", person.applicant_name, "Replied");
	await expect(jobPage.cards("Replied")).toHaveCount(1);
	await page.reload();
	await jobPage.candidatesReady();
	await expect(jobPage.card_("Replied", person.applicant_name)).toBeVisible();

	await jobPage.drag("Replied", person.applicant_name, "Open");
	await expect(jobPage.cards("Open")).toHaveCount(1);
	await page.reload();
	await jobPage.candidatesReady();
	await expect(jobPage.card_("Open", person.applicant_name)).toBeVisible();
};

/** After a move the tiles and the Candidates tab count follow, after Refresh and after a reload. */
export const tilesFollowMove = async ({ page, hiring, api }, total) => {
	const { job, people } = await seedJobWith(hiring, total, { vacancies: 3 });
	const jobPage = new JobPage(page);
	const settings = await siteSettings(api);
	const card = people[0];

	await jobPage.goto(job.name);
	await jobPage.candidatesReady();
	await jobPage.moveWithMenu("Open", card.applicant_name, "Accepted");

	const expected = { active: total - 1, filled: 1 };
	const shows = async () => {
		const shown = await jobPage.tileNumbers();
		return { active: shown.active, filled: shown.filled, tabCount: shown.tabCount };
	};
	// The tiles come from the job summary: it must follow the move without a reload.
	await expect.poll(shows).toEqual({ ...expected, tabCount: expected.active });
	const desk = await deskTiles(api, job.name, { settings });
	expect(desk).toMatchObject(expected);
	expect((await pageSummary(api, job.name)).summary).toMatchObject(expected);

	await jobPage.refreshButton.click();
	await expect.poll(shows).toEqual({ ...expected, tabCount: expected.active });
	await page.reload();
	await jobPage.candidatesReady();
	await expect.poll(shows).toEqual({ ...expected, tabCount: expected.active });
};

/** A column loads 10 cards, then 10 more with each Show more, without repeating a card. */
export const boardPaging = async ({ page, hiring, api }) => {
	// Three times the timeout, as test.slow() gives.
	test.setTimeout(test.info().timeout * 3);
	const total = 21;
	const { job } = await seedJobWith(hiring, 0);
	const names = [];
	for (let i = 0; i < total; i += 3) {
		const batch = await Promise.all(
			[0, 1, 2].map((n) =>
				hiring.createApplicant({
					job,
					name: `${job.job_title} cand ${String(i + n).padStart(2, "0")}`,
				})
			)
		);
		names.push(...batch.map((row) => row.applicant_name));
	}
	const jobPage = new JobPage(page);
	const counts = await statusCounts(api, job.name);
	expect(counts.Open).toBe(total);

	await jobPage.goto(job.name);
	await jobPage.candidatesReady();
	await expect(jobPage.columnCount("Open")).toHaveText(String(total));
	await expect(jobPage.cards("Open")).toHaveCount(10);
	await expect(jobPage.showMore("Open")).toHaveText("Show 10 more");
	await jobPage.showMore("Open").click();
	await expect(jobPage.cards("Open")).toHaveCount(20);
	await expect(jobPage.showMore("Open")).toHaveText("Show 1 more");
	await jobPage.showMore("Open").click();
	await expect(jobPage.cards("Open")).toHaveCount(total);
	await expect(jobPage.showMore("Open")).toHaveCount(0);

	const shown = await jobPage
		.cards("Open")
		.evaluateAll((links) => links.map((a) => a.getAttribute("aria-label")));
	expect(new Set(shown).size).toBe(total);
	expect(sorted(shown)).toEqual(sorted(names));
};
