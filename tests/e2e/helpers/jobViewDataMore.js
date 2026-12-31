import { expect } from "@playwright/test";
import { JobPage } from "../pageObjects/jobPage";
import { deskTiles, pageSummaryOrGone, seedJobWith, siteSettings } from "./jobViewData";
import { readListParam } from "../utils/candidateList";

// Keyboard, dark mode, tabs in the URL and the candidate card checks.

/** What a Tab stop is called, and whether focus shows: the ring (outline or shadow) must differ from the same element without focus. */
const stopOf = (page) =>
	page.evaluate(() => {
		const el = document.activeElement;
		const look = () => {
			const style = getComputedStyle(el);
			return `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor} ${style.boxShadow}`;
		};
		const focused = look();
		el.blur();
		const plain = look();
		el.focus({ focusVisible: true });
		const label =
			el.getAttribute("aria-label") ||
			el.textContent.replace(/\s+/g, " ").trim().slice(0, 40) ||
			el.getAttribute("role") ||
			el.tagName;
		return { label, ring: focused !== plain, tag: el.tagName };
	});

/** Presses Tab `count` times from the top of a fresh page and returns every stop. */
export const tabStops = async (page, count) => {
	const stops = [];
	for (let i = 0; i < count; i++) {
		await page.keyboard.press("Tab");
		stops.push(await stopOf(page));
	}
	return stops;
};

/** True when `wanted` appears in `labels` in this order (other stops may lie between). */
const inOrder = (labels, wanted) => {
	let at = 0;
	for (const label of labels) if (label === wanted[at]) at++;
	return at === wanted.length;
};

/** Tab reaches the sidebar, then the header controls, the tabs and the toolbar, in that order, each with a visible focus. */
export const keyboardOrder = async ({ page, hiring }, count) => {
	const { job } = await seedJobWith(hiring, 2);
	const jobPage = new JobPage(page);
	await jobPage.goto(job.name);
	await jobPage.candidatesReady();

	const stops = await tabStops(page, count);
	const labels = stops.map((stop) => stop.label);
	// The tab strip's name is its text and its count ("Candidates2"). After the last card the next Tab
	// leaves the page (the body) and goes round to the sidebar again.
	expect(
		inOrder(labels, [
			"Collapse",
			"Jobs",
			job.job_title,
			"Add candidate",
			"More actions",
			"Public job. Open the Posting tab",
			"Candidates2",
			"View in Candidates",
			"Refresh",
			"Search candidates",
			"Descending, switch to ascending",
			"Last Updated On",
		])
	).toBe(true);
	// Every stop inside the page shows focus.
	const noRing = stops
		.filter((stop) => stop.tag !== "BODY" && !stop.ring)
		.map((stop) => stop.label);
	expect(noRing).toEqual([]);
};

/** The theme set in the page's storage makes every key text readable: contrast against its own background. */
const contrast = (locator) =>
	locator.first().evaluate((el) => {
		const rgba = (value) => {
			const canvas = document.createElement("canvas");
			canvas.width = canvas.height = 1;
			const ctx = canvas.getContext("2d", { willReadFrequently: true });
			ctx.fillStyle = "#000";
			ctx.fillStyle = value;
			ctx.clearRect(0, 0, 1, 1);
			ctx.fillRect(0, 0, 1, 1);
			const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
			return [r, g, b, a / 255];
		};
		const layers = [];
		for (let node = el; node; node = node.parentElement) {
			const color = rgba(getComputedStyle(node).backgroundColor);
			if (color[3] > 0) layers.push(color);
			if (color[3] === 1) break;
		}
		let base = [255, 255, 255];
		for (const [r, g, b, a] of layers.reverse()) {
			base = [r, g, b].map((channel, i) => channel * a + base[i] * (1 - a));
		}
		const ink = rgba(getComputedStyle(el).color);
		const mixed = [ink[0], ink[1], ink[2]].map((c, i) => c * ink[3] + base[i] * (1 - ink[3]));
		const lum = (rgb) => {
			const [r, g, b] = rgb.map((c) => {
				const v = c / 255;
				return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
			});
			return 0.2126 * r + 0.7152 * g + 0.0722 * b;
		};
		const [hi, lo] = [lum(mixed), lum(base)].sort((a, b) => b - a);
		return { ratio: (hi + 0.05) / (lo + 0.05), background: lum(base) };
	});

/** Dark mode: the page is dark and the header, tiles, board, cards and tables stay readable (contrast of 4.5 for the main text, 3 for the rest). */
export const darkModeReadable = async ({ page, hiring }) => {
	const { job, people } = await seedJobWith(hiring, 2);
	const jobPage = new JobPage(page);
	await page.addInitScript(() => localStorage.setItem("theme", "dark"));
	await jobPage.goto(job.name);
	await jobPage.candidatesReady();

	await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
	const main = [
		jobPage.title,
		jobPage.tileValue("Active candidates"),
		jobPage.column("Open").getByText(people[0].applicant_name, { exact: true }),
	];
	for (const locator of main)
		expect((await contrast(locator)).ratio).toBeGreaterThanOrEqual(4.5);
	const secondary = [
		jobPage.factsLine,
		jobPage.tile("Active candidates").getByText("Active candidates", { exact: true }),
		jobPage.tileCaption("Openings filled"),
		jobPage.column("Open").getByText("Open", { exact: true }),
		jobPage.tabs.plan,
	];
	for (const locator of secondary)
		expect((await contrast(locator)).ratio).toBeGreaterThanOrEqual(3);
	// The page itself is dark, not a light page with dark text.
	expect((await contrast(jobPage.title)).background).toBeLessThan(0.2);

	await jobPage.tabs.plan.click();
	await expect(jobPage.stagesTable).toBeVisible();
	const plan = [
		jobPage.field("Openings"),
		jobPage.stagesTable.getByRole("cell", { name: "Applied" }).first(),
		jobPage.stagesTable.getByRole("columnheader", { name: "Stage" }),
	];
	for (const locator of plan) expect((await contrast(locator)).ratio).toBeGreaterThanOrEqual(3);
};

/** A card opens the candidate with the list's context (the list is in the URL), so Previous and Next work. */
export const cardOpensCandidate = async ({ page, hiring }) => {
	const { job, people } = await seedJobWith(hiring, 3);
	const jobPage = new JobPage(page);
	const target = people[1];

	await jobPage.goto(job.name, { status: "Open" });
	await jobPage.candidatesReady();
	await jobPage.card_("Open", target.applicant_name).click();

	await expect(page).toHaveURL(new RegExp(`/next-hire/candidates/${target.name}\\?`));
	const url = new URL(page.url());
	const list = await readListParam(page);
	expect(list).toMatchObject({ job: job.name, status: "Open" });
	expect(Number(url.searchParams.get("i"))).toBeGreaterThanOrEqual(0);
	await expect(
		page.getByRole("heading", { level: 1, name: target.applicant_name })
	).toBeVisible();
	await expect(page.getByRole("button", { name: "Next candidate" })).toBeVisible();
	await expect(page.getByRole("button", { name: "Previous candidate" })).toBeVisible();
};

/** Previous and Next candidate walk the board's list in the order the cards show. */
export const previousAndNext = async ({ page, hiring }) => {
	const { job } = await seedJobWith(hiring, 3);
	const jobPage = new JobPage(page);
	await jobPage.goto(job.name);
	await jobPage.candidatesReady();
	await expect(jobPage.cards("Open")).toHaveCount(3);
	const order = await jobPage
		.cards("Open")
		.evaluateAll((links) => links.map((a) => a.getAttribute("aria-label")));
	const heading = (name) => page.getByRole("heading", { level: 1, name });

	await jobPage.card_("Open", order[1]).click();
	await expect(heading(order[1])).toBeVisible();
	await page.getByRole("button", { name: "Next candidate" }).click();
	await expect(heading(order[2])).toBeVisible();
	await page.getByRole("button", { name: "Previous candidate" }).click();
	await expect(heading(order[1])).toBeVisible();
	await page.getByRole("button", { name: "Previous candidate" }).click();
	await expect(heading(order[0])).toBeVisible();
};

/** Runs `worker` over `items`, `limit` at a time. */
const pool = async (items, limit, worker) => {
	const queue = [...items];
	const out = [];
	await Promise.all(
		Array.from({ length: limit }, async () => {
			while (queue.length) out.push(await worker(queue.shift()));
		})
	);
	return out;
};

/**
 * The four tiles equal Desk on every job: for each Job Opening, the page's own summary (`get_job`)
 * against counts read from the Job Applicant and Interview lists. A job that differs is read again
 * on both sides inside a poll, because other people's data changes the site while this runs.
 */
export const tilesOnEveryJob = async ({ api }) => {
	const [settings, zone] = await Promise.all([siteSettings(api), api.getSiteTimeZone()]);
	const jobs = (await api.getDocList("Job Opening", [], { fields: ["name"], limit: 0 })).map(
		(row) => row.name
	);
	expect(jobs.length).toBeGreaterThan(0);

	const compare = async (name) => {
		const page = await pageSummaryOrGone(api, name);
		if (!page) return null;
		const desk = await deskTiles(api, name, { settings, tz: zone });
		if (!desk) return null;
		const shown = {
			active: page.summary.active,
			filled: page.summary.filled,
			inInterviews: page.summary.in_interviews,
			thisWeek: page.summary.interviews_this_week,
		};
		const expected = {
			active: desk.active,
			filled: desk.filled,
			inInterviews: desk.inInterviews,
			thisWeek: desk.thisWeek,
		};
		return JSON.stringify(shown) === JSON.stringify(expected)
			? null
			: { name, shown, expected };
	};
	const first = (await pool(jobs, 4, compare)).filter(Boolean);
	await expect
		.poll(
			async () =>
				(
					await pool(
						first.map((row) => row.name),
						4,
						compare
					)
				).filter(Boolean),
			{ timeout: 60000 }
		)
		.toEqual([]);
};
