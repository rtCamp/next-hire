import { expect } from "@playwright/test";
import { analyticsData, deskApplied, parseCsv, periodRange } from "./analyticsData";
import {
	allowClipboard,
	chooseDarkMode,
	clipboardText,
	darkModeIssues,
	expectUsableKeyboard,
	failNextRequest,
	plantDarkModeFaults,
	tabStops,
} from "./analyticsDataChecks";
import { pipelineMatchesDesk, settle, sourcesMatchDesk } from "./analyticsDataMatch";
import { scaleTimeout } from "../utils/timeouts";
import { deskHire } from "./analyticsDataHire";

// Checks that run the same way on the three pages and for every role. `p` is the page object.

/** A cell that starts with = + - @ is written with a leading ' so a spreadsheet keeps it as text. */
export const safeCell = (text) => (/^[=+\-@\t\r]/.test(text) ? `'${text}` : text);

const LABEL = { stalled: "Stalled", at_risk: "At risk", on_track: "On track" };

/** What each page counts for a period, from its own answer and from Desk. */
const MEASURE = {
	"job-pipeline": {
		answer: (data) => data.summary.applied,
		desk: (api, range) => deskApplied(api, range),
	},
	"candidate-source": {
		answer: (data) => data.summary.applicants,
		desk: (api, range) => deskApplied(api, range, { open: false }),
	},
	"time-to-hire": {
		answer: (data) => data.summary.hires,
		desk: async (api, range) => (await deskHire(api, range)).summary.hires,
	},
};

/** The first stops of the keyboard path are the same on every Analytics page. */
export const FIRST_STOPS = (title, exportOn = true) => [
	"Analytics",
	title,
	// A disabled button takes no focus: the page has a table to export only when it has rows.
	...(exportOn ? ["Export"] : []),
	"Share",
	"90 days",
	"All departments",
	"All hiring managers",
];

/** 30 days, This year and 90 days: the URL keeps the period, the dates sent follow it and the numbers equal Desk's. */
export const periodsFollow = async (p, api) => {
	const tz = await api.getSiteTimeZone();
	const measure = MEASURE[p.key];
	await p.goto();
	for (const [label, period, words] of [
		["30 days", "30", "last 30 days"],
		["This year", "year", "this year"],
		["90 days", "90", "last 90 days"],
	]) {
		const answer = await p.choosePeriod(label);
		const range = periodRange(tz, period);
		expect([answer.from, answer.to], `${label}: the dates sent`).toEqual([
			range.from,
			range.to,
		]);
		await expect(p.period(label)).toBeChecked();
		// The default period is left out of the URL.
		if (period === "90") await expect(p.page).not.toHaveURL(/[?&]period=/);
		else await expect(p.page).toHaveURL(new RegExp(`[?&]period=${period}(&|$)`));
		await expect(p.description).toContainText(words);
		// The numbers follow: the page shows its answer, and that answer equals Desk's count.
		expect(measure.answer(answer.data)).toBeGreaterThanOrEqual(0);
		await expect
			.poll(async () => {
				const [data, desk] = await Promise.all([
					analyticsData(api, p.key, range),
					measure.desk(api, range),
				]);
				return measure.answer(data) - desk;
			}, settle(`${label}: the number differs from Desk`))
			.toBe(0);
	}
};

/** Share copies the page's own address, with its filters. Returns the copied link. */
export const shareCopiesTheLink = async (p, { period = "30" } = {}) => {
	await p.goto();
	await p.choosePeriod(period === "year" ? "This year" : `${period} days`);
	await allowClipboard(p.page);
	await p.shareButton.click();
	await expect.poll(() => clipboardText(p.page)).toBe(p.page.url());
	const link = new URL(await clipboardText(p.page));
	expect(link.pathname).toBe(`/next-hire${p.config.path}`);
	expect(link.searchParams.get("period")).toBe(period);
	return link;
};

/** A failed request shows the loading state, then an error toast. */
export const failedRequestShowsError = async (p) => {
	await p.goto();
	const failing = await failNextRequest(p.page, "E2E forced failure");
	await p.period("This year").click();
	await expect(p.loading.first()).toBeVisible();
	failing.release();
	await expect(p.shell.toast("E2E forced failure")).toBeVisible();
	await failing.stop();
};

/** Tab through the page: every stop has a visible focus, the order follows the page, nothing traps the focus. */
export const keyboardWorks = async (p, count = 45, options = {}) => {
	await p.goto();
	const exportOn = await p.exportButton.isEnabled();
	const stops = await tabStops(p.page, count);
	expectUsableKeyboard(stops, FIRST_STOPS(p.config.title, exportOn), options);
	expect(await p.hasSidewaysScroll()).toBe(false);
	return stops;
};

/** Opens the page in dark mode (from the app menu, or from the saved theme) and checks the page still fits the screen. */
export const openInDarkMode = async (p, { viaMenu = false } = {}) => {
	if (!viaMenu) await p.page.addInitScript(() => localStorage.setItem("theme", "dark"));
	await p.goto();
	if (viaMenu) await chooseDarkMode(p.shell);
	await expect(p.page.locator("html")).toHaveAttribute("data-theme", "dark");
	expect(await p.hasSidewaysScroll()).toBe(false);
};

/**
 * Every visible text keeps a contrast of 4.5 (3 for large text) and no large light block is left. Read
 * until it settles: the colours of a page that has just switched theme are still changing.
 */
export const expectDarkContrast = async (p) => {
	let issues;
	await expect
		.poll(
			async () => {
				issues = await darkModeIssues(p.page);
				return { low: issues.low, light: issues.light };
			},
			{
				message: "texts below the contrast or large light blocks",
				timeout: scaleTimeout(15000),
			}
		)
		.toEqual({ low: [], light: [] });
	expect(issues.texts, "texts examined").toBeGreaterThan(30);
	return issues;
};

/** The same, and the check itself: a planted grey-on-grey text and a white block are found. */
export const darkModeCheckSeesFaults = async (p) => {
	await plantDarkModeFaults(p.page);
	const planted = await darkModeIssues(p.page, "#e2e-planted");
	expect(planted.low.join()).toContain("E2E planted low contrast");
	expect(planted.light.length).toBeGreaterThan(0);
};

/** Export on Job pipeline: the file is the table (header, one line per job, the table's numbers). */
export const pipelineExport = async (p, api, options = {}) => {
	const { ui, answer } = await pipelineMatchesDesk(p, api, options);
	const file = await p.downloadCsv();

	expect(file.name).toBe("job-pipeline.csv");
	const [header, ...rows] = parseCsv(file.text);
	expect(header).toEqual([
		"Job",
		"Department",
		"Applied",
		...ui.stages,
		"Hired",
		"Days open",
		"Overdue",
		"Health",
	]);
	expect(rows).toHaveLength(ui.order.length);
	ui.order.forEach((name, index) => {
		const row = ui.rows[name];
		const department = answer.data.rows.find((item) => item.name === name).department ?? "";
		expect(rows[index], row.title).toEqual([
			safeCell(row.title),
			department,
			String(row.applied),
			...ui.stages.map((stage) => (stage in row.stages ? String(row.stages[stage]) : "")),
			String(row.hired),
			String(row.daysOpen),
			// A "—" cell (no overdue candidate) is empty in the file.
			row.overdue ? String(row.overdue) : "",
			LABEL[row.health],
		]);
	});
	return { ui, rows };
};

const cell = (value) => (value == null ? "" : String(value));

/** Export on Candidate source: the file is the Source quality table (a row per source, the raw figures). */
export const sourcesExport = async (p, api, options = {}) => {
	const { ui, raw } = await sourcesMatchDesk(p, api, options);
	const file = await p.downloadCsv();

	expect(file.name).toBe("candidate-source.csv");
	const [header, ...rows] = parseCsv(file.text);
	expect(header).toEqual([
		"Source",
		"Applied",
		"Screened",
		"Interviewed",
		"Offered",
		"Hires",
		"Hire rate %",
		"Avg. match %",
		"Avg. time to hire (days)",
	]);
	// A row per source of the table, in its order, and no "All sources" row.
	expect(rows.map((row) => row[0])).toEqual(ui.order.map(safeCell));
	rows.forEach((row, index) => {
		const source = raw.order[index];
		const figures = raw.rows[source];
		expect(row, source).toEqual([
			safeCell(source),
			...[
				figures.applied,
				figures.screened,
				figures.interviewed,
				figures.offered,
				figures.hired,
			].map(cell),
			cell(figures.hireRate),
			cell(figures.avgMatch),
			cell(figures.avgDays),
		]);
		// The same figures the table shows.
		expect(Number(row[1]), `${source}: Applied`).toBe(ui.rows[source].applied);
		expect(row[4], `${source}: Offered`).toBe(cell(ui.rows[source].offered));
	});
	return { rows, ui, raw };
};

/** The copied link, opened in a new tab, shows the same filter and the same numbers. */
export const shareOpensTheSameView = async (p, link, make) => {
	const tab = await p.page.context().newPage();
	const second = make(tab);
	const answer = await second.goto(link.search);
	await expect(
		second.period(
			link.searchParams.get("period") === "year"
				? "This year"
				: `${link.searchParams.get("period")} days`
		)
	).toBeChecked();
	return { second, answer };
};
