const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { AppShell } from "../../pageObjects/appShell";
import { HomePage } from "../../pageObjects/homePage";
import { SettingsDialog } from "../../pageObjects/settingsDialog";
import { withoutMissingImages } from "../../helpers/setupData";
import { trackRequests } from "../../utils/requests";

// Smoke runs first and gates the rest: the app is up and every page of the sidebar opens.
// All of it runs as the HR Manager (project smoke-chromium).
const PAGES = [
	{ id: "SM-02", label: "Dashboard", path: "/dashboard", heading: "Recruitment reports" },
	{ id: "SM-03", label: "Jobs", path: "/jobs", heading: "All jobs" },
	{ id: "SM-04", label: "Candidates", path: "/candidates", heading: "All Candidates" },
	// The Calendar title is the date range of the week, so only its level is known.
	{ id: "SM-05", label: "Calendar", path: "/calendar", heading: undefined },
	{ id: "SM-06", label: "Staffing Plan", path: "/staffing-plans", heading: "Staffing Plan" },
	{ id: "SM-07", label: "Job pipeline", path: "/job-pipeline", heading: "Job pipeline" },
	{
		id: "SM-08",
		label: "Candidate source",
		path: "/candidate-source",
		heading: "Candidate source",
	},
	{ id: "SM-09", label: "Time to hire", path: "/time-to-hire", heading: "Time to hire" },
];

test.describe("Smoke: the app", () => {
	test.beforeEach(async () => {
		await allure.story("Smoke");
	});

	test(
		"SM-01: Home loads with no console error and no failed request",
		{ tag: "@pr" },
		async ({ page }) => {
			// A person checks: the greeting and the Jobs card show, and nothing is red.
			const watcher = trackRequests(page);
			const home = new HomePage(page);

			await home.goto();
			await expect(home.jobsHeading).toBeVisible();
			await home.shell.waitForLoaded();
			await watcher.settled();

			expect(withoutMissingImages(watcher.failures)).toEqual([]);
		}
	);

	for (const { id, label, path, heading } of PAGES) {
		test(
			`${id}: ${label} opens with its heading and no failed request`,
			{ tag: "@pr" },
			async ({ page }) => {
				// A person checks: the page title shows, the sidebar marks the page and nothing is red.
				const watcher = trackRequests(page);
				const shell = new AppShell(page);

				await shell.goto(path);
				await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
				await shell.waitForLoaded();
				await watcher.settled();

				await expect(shell.link(label)).toHaveAttribute("aria-current", "page");
				// HR User's photo is a missing file on the shared site: its 404 is the site's data, not the page.
				expect(withoutMissingImages(watcher.failures)).toEqual([]);
			}
		);
	}

	test("SM-20: The Settings dialog opens and closes", { tag: "@pr" }, async ({ page }) => {
		// A person checks: the dialog shows its tabs, and Escape closes it.
		const watcher = trackRequests(page);
		const shell = new AppShell(page);
		const settings = new SettingsDialog(page);

		await shell.goto("/");
		await shell.waitForLoaded();
		await settings.open();
		await expect(settings.tab("General")).toBeVisible();
		await watcher.settled();

		await page.keyboard.press("Escape");
		await expect(settings.root).toBeHidden();
		expect(withoutMissingImages(watcher.failures)).toEqual([]);
	});
});
