const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CARD_REQUESTS, DashboardPage } from "../../pageObjects/dashboardPage";
import { RANGES } from "../../pageObjects/dashboardFormat";
import {
	REPORT_CARDS,
	expectEveryCardFailed,
	watchErrorToast,
	expectInfoTexts,
	expectLaptopLayout,
	expectPipelineFits,
	expectTabOrder,
	failRoute,
} from "../../pageObjects/dashboardChecks";
import { canRead, rangeFor } from "../../helpers/dashboardData";
import { minutesToMidnight } from "../../utils/dateUtils";
import { scaleTimeout } from "../../utils/timeouts";
import { trackRequests } from "../../utils/requests";

const API = "**/api/v2/method/next_hire.api.dashboard";

test.describe("HR User: Dashboard page", () => {
	/** @type {DashboardPage} */ let dash;

	test.beforeEach(async ({ page }) => {
		await allure.story("Dashboard");
		// The shared site can be slow, and a card waits for its own request.
		test.setTimeout(scaleTimeout(160000));
		dash = new DashboardPage(page);
	});

	test("D-24, D-39, D-65: Dashboard opens for HR User with every card and loads clean", async ({
		page,
	}) => {
		const watcher = trackRequests(page);
		let release;
		const gate = new Promise((resolve) => (release = resolve));
		await page.route(`${API}.get_applications*`, async (route) => {
			await gate;
			await route.continue();
		});

		await dash.shell.goto("/dashboard");
		await dash.heading.waitFor();
		// Skeletons while a card loads, then the card.
		// The status has no name of its own (a status role takes none from its text).
		await expect(
			dash.card("Total applications").getByRole("status").filter({ hasText: "Loading" })
		).toHaveCount(1);
		release();
		await dash.settle();
		await watcher.settled();

		// The same five tiles and every card as HR Manager, and no card says it failed.
		await expect(dash.tilesGrid.locator("> div")).toHaveCount(5);
		for (const title of REPORT_CARDS) {
			await expect(dash.card(title)).toBeVisible();
			await expect(dash.card(title)).not.toContainText("Could not load");
		}
		await expect(dash.pipeline.card).toBeVisible();
		await expect(dash.shell.toasts.getByRole("listitem")).toHaveCount(0);
		expect(watcher.failures).toEqual([]);
		expect(dash.requestCounts()).toEqual(
			Object.fromEntries(CARD_REQUESTS.map((name) => [name, 1]))
		);
	});

	test("D-32: What HR User may read and change in Desk", async ({ api }) => {
		// Read on everything the Dashboard counts.
		for (const doctype of [
			"Job Applicant",
			"Job Opening",
			"Employee",
			"Job Offer",
			"Staffing Plan",
			"Stage Log",
			"Interview",
			"Interview Feedback",
			"Next Hire Settings",
		]) {
			expect(await canRead(api, doctype), `read ${doctype}`).toBe(true);
		}
		// The Dashboard has no write controls, and the settings are read only for HR User.
		const { body } = await api.callApi("/api/method/frappe.client.has_permission", {
			params: { doctype: "Next Hire Settings", docname: "", perm_type: "write" },
		});
		expect(body.message.has_permission).toBe(false);
	});

	test("D-33, D-53: Job Pipeline fits and Hired is visible (HR User)", async () => {
		await expectPipelineFits(dash);
	});

	test("D-38: Date range menu, URL and a wrong range", async ({ page, api }) => {
		const tz = await api.getSiteTimeZone();
		test.skip(minutesToMidnight(tz) < 20, "too close to midnight in the site's time zone");
		await dash.open();

		await dash.rangeButton.click();
		await expect(page.getByRole("menuitem")).toHaveText(RANGES.map((range) => range.label));
		await page.keyboard.press("Escape");
		for (const range of [RANGES[1], RANGES[2], RANGES[0]]) {
			await dash.chooseRange(range.label);
			await expect(dash.rangeButton).toHaveText(range.label);
			await expect(dash.subtitle).toContainText(`· ${range.span} ·`);
			await dash.settle();
			// The requests use the dates of the range, and the URL keeps the range.
			expect(dash.lastRange()).toEqual(rangeFor(Number(range.value), tz));
			await expect
				.poll(() => dash.queryParam("range"))
				.toBe(range.value === "30" ? null : range.value);
		}

		// A wrong value falls back to the last 30 days.
		await dash.open("?range=abc");
		await expect(dash.rangeButton).toHaveText("Last 30 days");
		await expect(dash.subtitle).toContainText("· 30 days ·");
		expect(dash.lastRange()).toEqual(rangeFor(30, tz));
	});

	test("D-40, D-47: Info icons explain the cards (HR User)", async () => {
		await dash.open();
		await expectInfoTexts(dash);
	});

	test("D-42: Whole Dashboard by keyboard and layout at 1440 x 900 (HR User)", async () => {
		await dash.open();
		await expectTabOrder(dash);
		await expectLaptopLayout(dash);
	});

	test("D-63: Dark mode looks fine (HR User)", async ({ page }) => {
		test.fail(true, "B-NEW-2: dark mode text of the cards has a contrast of 3.6, under 4.5");
		await page.context().addInitScript(() => window.localStorage.setItem("theme", "dark"));
		await dash.open();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

		const { low, blocks } = await dash.darkAudit();

		expect(low).toEqual([]);
		expect(blocks).toEqual([]);
	});

	test("D-41: Failed funnel and applications requests show loading, then an error", async ({
		page,
	}) => {
		await dash.open();
		let release;
		const gate = new Promise((resolve) => (release = resolve));
		await page.route(`${API}.get_funnel*`, failRoute(gate));
		await page.route(`${API}.get_applications*`, failRoute(gate));

		const toast = watchErrorToast(dash);
		await dash.chooseRange("Last 90 days");
		await expect(dash.card("Total applications").getByRole("status").first()).toBeVisible();
		await expect(dash.card("Recruitment funnel").getByRole("status").first()).toBeVisible();
		release();

		// An error in the two cards that failed and an error toast. The other cards stay.
		await expect(
			dash.card("Total applications").getByText("Could not load this report")
		).toBeVisible();
		await expect(
			dash.card("Recruitment funnel").getByText("Could not load this report")
		).toBeVisible();
		await toast;
		await expect(dash.card("Applicants by source")).not.toContainText("Could not load");
		await expect(dash.pipeline.card).not.toContainText("Could not load");
	});

	test("D-45, D-56: A forced failure ends every card, the tiles and the header in a clear error", async ({
		page,
	}) => {
		// Every Dashboard request answers 500 from the first load. The Job Pipeline does not read the
		// date range, so only a first load makes it fail too.
		await page.route(`${API}.*`, failRoute());

		const toast = watchErrorToast(dash);
		await dash.open();
		await toast;
		await expectEveryCardFailed(dash);

		// A new period fails the same way, and the header does not stay on "updating".
		await dash.chooseRange("Last 12 months");
		await expect(dash.rangeButton).toHaveText("Last 12 months");
		await expectEveryCardFailed(dash);
	});

	test("D-46: Chart hover tooltip on Total applications", async ({ page }) => {
		await dash.open();
		const card = dash.card("Total applications");
		const { rows } = await dash.applications();
		const peak = rows.reduce(
			(best, row, index) => (row.count > rows[best].count ? index : best),
			0
		);
		const plot = card.getByRole("group", { name: /^Applications per week/ });
		const box = await dash.box(plot);

		// Hover the peak of the line: the x of a point is its share of the width.
		await plot.scrollIntoViewIfNeeded();
		const at = await plot.boundingBox();
		await page.mouse.move(at.x + (at.width * peak) / (rows.length - 1), at.y + at.height / 2);

		const row = rows[peak];
		await expect(card.locator('[aria-live="polite"]')).toHaveText(
			`${row.label}: Application ${row.count}`
		);
		// The tooltip shows the week and the number.
		await expect(card.getByText(row.label, { exact: true }).last()).toBeVisible();
		expect(box.width).toBeGreaterThan(0);
	});
});
