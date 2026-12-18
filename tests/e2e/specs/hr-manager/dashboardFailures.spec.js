const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { scaleTimeout } from "../../utils/timeouts";
import { DashboardPage } from "../../pageObjects/dashboardPage";
import {
	expectEveryCardFailed,
	watchErrorToast,
	failRoute,
} from "../../pageObjects/dashboardChecks";

// A failed request ends in an error the person can read, never in a card that waits for ever.
// The reply is forced with page.route, so no server error is needed.

const API = "**/api/v2/method/next_hire.api.dashboard";

test.describe("HR Manager: Dashboard failed requests", () => {
	/** @type {DashboardPage} */ let dash;

	test.beforeEach(async ({ page }) => {
		await allure.story("Dashboard");
		// The shared site can be slow, and a card waits for its own request.
		test.setTimeout(scaleTimeout(160000));
		dash = new DashboardPage(page);
	});

	test("D-19: A failed request shows loading, then an error", async ({ page }) => {
		await dash.open();
		let release;
		const gate = new Promise((resolve) => (release = resolve));
		await page.route(`${API}.get_applications*`, failRoute(gate));
		const card = dash.card("Total applications");

		const toast = watchErrorToast(dash);
		await dash.chooseRange("Last 90 days");
		// The new range is not loaded yet: the card shows a wait state.
		await expect(card.getByRole("status").first()).toBeVisible();
		release();

		// Then the error in the card and an error toast.
		await expect(card.getByText("Could not load this report")).toBeVisible();
		await toast;
		// The other cards stay.
		await expect(dash.card("Applicants by source")).not.toContainText("Could not load");
	});

	test(
		"D-55: A failed Dashboard load ends in a clear error",
		{ tag: "@pr" },
		async ({ page }) => {
			await page.route(`${API}.*`, failRoute());

			const toast = watchErrorToast(dash);
			await dash.open();
			await toast;
			await expectEveryCardFailed(dash);

			// A new range fails the same way, and the header does not stay on "updating".
			await dash.chooseRange("Last 12 months");
			await expect(dash.rangeButton).toHaveText("Last 12 months");
			await expectEveryCardFailed(dash);
		}
	);

	test("D-60: Job Pipeline card failed request ends in an error", async ({ page, hiring }) => {
		const { department } = await hiring.masters();
		await dash.open();
		let release;
		const gate = new Promise((resolve) => (release = resolve));
		await page.route(`${API}.get_job_pipeline*`, failRoute(gate));

		const toast = watchErrorToast(dash);
		await dash.pipeline.chooseDepartment(department);
		// The table is waiting, then it says it could not load, and the filter stays in the URL.
		await expect(dash.pipeline.card.getByRole("status").first()).toBeVisible();
		release();
		await expect(dash.pipeline.card.getByText("Could not load this table")).toBeVisible();
		await toast;
		await expect(page).toHaveURL(/pipeline_department=/);
		await expect(dash.pipeline.departmentButton).toHaveText(department);
	});

	test(
		"D-N04: Dashboard requests that fail on a reload leave the page usable",
		{ tag: "@pr" },
		async ({ page }) => {
			await dash.open();
			await page.route(`${API}.get_funnel*`, failRoute());

			await page.reload();
			await dash.heading.waitFor();
			await dash.settle();

			// Only the funnel fails. The rest of the page loaded, and the range menu still works.
			await expect(
				dash.card("Recruitment funnel").getByText("Could not load this report")
			).toBeVisible();
			await expect(dash.card("Applicants by source")).not.toContainText("Could not load");
			await dash.chooseRange("Last 90 days");
			await expect(page).toHaveURL(/range=90/);
		}
	);
});
