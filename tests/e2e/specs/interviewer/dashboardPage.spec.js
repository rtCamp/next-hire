const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { DashboardPage } from "../../pageObjects/dashboardPage";
import {
	expectEveryCardFailed,
	expectPipelineFits,
	failRoute,
	watchErrorToast,
} from "../../pageObjects/dashboardChecks";
import { loadBaseline } from "../../helpers/baseline";
import {
	deskAccess,
	deskApplications,
	deskTiles,
	expectDeskMatch,
	freshPage,
	only,
} from "../../helpers/dashboardData";
import { scaleTimeout } from "../../utils/timeouts";
import { trackRequests } from "../../utils/requests";

// The Dashboard needs read on Job Applicant. docs/access-control.md says what each role sees follows
// the role permissions of the site, so every test asks Desk first what the Interviewer may read:
// the page is shown with the cards that role may read, or it says "No access".

const API = "**/api/v2/method/next_hire.api.dashboard";
const LONG = scaleTimeout(240000);

test.describe("Interviewer: Dashboard", () => {
	/** @type {DashboardPage} */ let dash;

	test.beforeEach(async ({ page }) => {
		await allure.story("Dashboard");
		// The shared site can be slow, and a card waits for its own request.
		test.setTimeout(LONG);
		dash = new DashboardPage(page);
	});

	test("D-67: Interviewer: Dashboard loads clean", async ({ page, api }) => {
		const access = await deskAccess(api);
		test.skip(
			!access.allowed,
			"this site gives the Interviewer no read on Job Applicant (see D-N10)"
		);
		const watcher = trackRequests(page);

		await dash.open();
		await watcher.settled();

		// Each card the role may read makes one request, and nothing fails. A card it may not read is not drawn.
		expect(watcher.failures).toEqual([]);
		expect(dash.requestCounts()).toEqual(
			Object.fromEntries(access.requests.map((name) => [name, 1]))
		);
		for (const title of access.cards) await expect(dash.card(title)).toBeVisible();
		await expect(dash.shell.toasts.getByRole("listitem")).toHaveCount(0);
	});

	test("D-N10: Without read on Job Applicant the Dashboard says No access", async ({
		api,
		page,
	}) => {
		const access = await deskAccess(api);
		test.skip(
			access.allowed,
			"this site gives the Interviewer read on Job Applicant (see D-67)"
		);
		const watcher = trackRequests(page);

		await dash.shell.goto("/dashboard");

		// The page is not drawn, so it asks the API for nothing. The URL stays for a link to share.
		await expect(page.getByText("You do not have access to this page")).toBeVisible();
		await expect(dash.heading).toHaveCount(0);
		expect(dash.requestCounts()).toEqual({});
		expect(watcher.failures).toEqual([]);
		await expect(page).toHaveURL(/\/next-hire\/dashboard/);
	});

	test(
		"D-43: Dashboard numbers for the Interviewer equal Desk and the manager view",
		{
			tag: "@readonly",
		},
		async ({ api }) => {
			test.setTimeout(LONG);
			loadBaseline();
			test.skip(!(await deskAccess(api)).allowed, "no read on Job Applicant (see D-N10)");
			await dash.open();
			const refresh = freshPage(dash);
			const shared = ["Open Jobs", "Received Applications"];

			await expectDeskMatch(
				async () => {
					await refresh();
					const tiles = await dash.tiles();
					return { tiles, manager: only(tiles, ...shared) };
				},
				async () => {
					const range = dash.lastRange();
					return {
						tiles: await deskTiles(api, range),
						// The role sees the same jobs and applications as the HR Manager.
						manager: only(await deskTiles(api.as("hr-manager"), range), ...shared),
					};
				}
			);
		}
	);

	test("D-44: Date range Last 12 months equals Desk", { tag: "@readonly" }, async ({ api }) => {
		test.setTimeout(LONG);
		loadBaseline();
		test.skip(!(await deskAccess(api)).allowed, "no read on Job Applicant (see D-N10)");
		await dash.open();

		await dash.chooseRange("Last 12 months");
		await expect.poll(() => dash.queryParam("range")).toBe("365");
		await dash.settle();
		const refresh = freshPage(dash);

		await expectDeskMatch(
			async () => {
				await refresh();
				return dash.applications();
			},
			() => deskApplications(api, dash.lastRange())
		);
	});

	test(
		"D-59: Dashboard tiles equal Desk and a tile the role may not read is left out",
		{
			tag: "@readonly",
		},
		async ({ api }) => {
			test.setTimeout(LONG);
			loadBaseline();
			const access = await deskAccess(api);
			test.skip(!access.allowed, "no read on Job Applicant (see D-N10)");
			await dash.open();
			const refresh = freshPage(dash);

			// The two sides list the same tiles, so a tile that Desk would refuse is not drawn.
			await expectDeskMatch(
				async () => {
					await refresh();
					return dash.tiles();
				},
				() => deskTiles(api, dash.lastRange())
			);
			const titles = Object.keys(await dash.tiles());
			expect(titles.includes("Job Offer Acceptance Rate")).toBe(access.offerTile);
		}
	);

	test("D-50: Chart bars have no hover text and See all pipeline opens Job pipeline", async ({
		api,
		page,
	}) => {
		const access = await deskAccess(api);
		test.skip(!access.pipeline, "no read on Job Opening (see D-N10)");
		await dash.open();

		// Not specified for bars: nothing pops up over a funnel bar or a source bar.
		const bars = [
			dash.card("Recruitment funnel").locator(".funnel-grid span.rounded-1").first(),
			dash.card("Applicants by source").locator("span.rounded-full").nth(1),
		];
		for (const bar of bars) {
			await bar.hover();
			await expect(page.getByRole("tooltip")).toHaveCount(0);
		}

		await dash.pipeline.seeAll.click();
		await expect(page).toHaveURL(/\/next-hire\/job-pipeline$/);
		await expect(page.getByRole("heading", { name: "Job pipeline" }).first()).toBeVisible();
	});

	test("D-54: Job Pipeline fits and Hired is visible (Interviewer)", async ({ api }) => {
		const access = await deskAccess(api);
		test.skip(!access.pipeline, "no read on Job Opening (see D-N10)");
		await expectPipelineFits(dash);
	});

	test("D-57: Failed Dashboard load ends in a clear error (Interviewer)", async ({
		api,
		page,
	}) => {
		const access = await deskAccess(api);
		test.skip(!access.allowed, "no read on Job Applicant (see D-N10)");
		test.skip(!access.pipeline, "no read on Job Opening (see D-N10)");
		await page.route(`${API}.*`, failRoute());

		// From the first load every request fails: all five tiles show their error (no answer says which
		// tile the role may read), and so does every card the role may read.
		const toast = watchErrorToast(dash);
		await dash.open();
		await toast;
		await expectEveryCardFailed(dash, access.cards);

		await dash.chooseRange("Last 12 months");
		await expect(dash.rangeButton).toHaveText("Last 12 months");
		await expectEveryCardFailed(dash, access.cards);
	});
});
