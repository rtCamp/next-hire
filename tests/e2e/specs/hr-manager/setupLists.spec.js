const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { AppShell } from "../../pageObjects/appShell";
import { SetupPage } from "../../pageObjects/setupPage";
import {
	SETUP_PAGES,
	nameSearchCount,
	orderDiff,
	setupPage,
	setupPagesOf,
	withoutAborts,
} from "../../helpers/setupData";
import { darkModeIssues } from "../../helpers/setupDataChecks";
import { credentialsFor } from "../../utils/roles";
import { trackRequests } from "../../utils/requests";

const pageOf = (page, key) => new SetupPage(page, setupPage(key));

test.describe("HR Manager: Setup lists", () => {
	test.beforeEach(async () => {
		await allure.story("Setup");
	});

	test(
		"SU-01, SU-41, SU-54: The ten Setup pages load and their counts equal Desk",
		{ tag: ["@readonly", "@pr"] },
		async ({ page, api }) => {
			test.slow();
			const watcher = trackRequests(page);
			for (const entity of await setupPagesOf(api)) {
				const setup = new SetupPage(page, entity);
				await setup.goto();
				// Both sides are read inside the poll, so a late count settles by itself.
				await expect
					.poll(
						async () => (await setup.total()) - (await api.getCount(entity.doctype)),
						{
							message: `${entity.doctype}: the footer count differs from Desk`,
						}
					)
					.toBe(0);
			}
			expect(withoutAborts(watcher.failures)).toEqual([]);
		}
	);

	test(
		"SU-02, SU-10: Ten pages are listed, and the two Appointment pages list as their doctypes",
		{ tag: "@readonly" },
		async ({ page }) => {
			const shell = new AppShell(page);
			await shell.goto("/setup/branches");
			await shell.waitForLoaded();

			// Eight pages of the README plus Appointment Group and User Appointment Availability.
			await expect(shell.nav.locator('a[href^="/next-hire/setup/"]')).toHaveText(
				SETUP_PAGES.map((entity) => entity.doctype)
			);

			for (const key of ["appointment-group", "appointment-availability"]) {
				const setup = pageOf(page, key);
				await setup.goto();
				await expect(setup.heading).toHaveText(setup.entity.doctype);
				await expect(setup.newButton).toBeVisible();
			}
		}
	);

	test(
		"SU-19: Search on every list equals Desk's name search",
		{ tag: "@readonly" },
		async ({ page, api }) => {
			test.slow();
			const searches = [
				["branch", "QA"],
				["interview-type", "QA"],
				["interview-question", "QA"],
				["email-template", "QA"],
				["designation", "Engineer"],
				["appointment-availability", "girish"],
			];
			for (const [key, text] of searches) {
				const setup = pageOf(page, key);
				await setup.goto(`?q=${encodeURIComponent(text)}`);
				await expect(setup.searchBox).toHaveValue(text);
				await expect
					.poll(
						async () =>
							(await setup.total()) -
							(await nameSearchCount(api, setup.entity.doctype, text)),
						{ message: `${setup.entity.doctype}: search ${text} differs from Desk` }
					)
					.toBe(0);
			}
		}
	);

	test(
		"SU-44: Sort by ID, both directions, equals Desk (Designation)",
		{ tag: "@readonly" },
		async ({ page, api }) => {
			const setup = pageOf(page, "designation");
			await setup.goto();

			await setup.sortBy("ID");
			await expect(page).toHaveURL(/sort=name/);
			await expect.poll(() => orderDiff(setup, api, "name", "asc")).toBe("same");

			await setup.flipSort();
			await expect(page).toHaveURL(/order=desc/);
			await expect(page).toHaveURL(/sort=name/);
			await expect.poll(() => orderDiff(setup, api, "name", "desc")).toBe("same");
		}
	);

	test(
		"SU-57: The Sort menu equals Desk in both directions for every field",
		{ tag: "@readonly" },
		async ({ page, api }) => {
			test.slow();
			// Each field starts in its own direction: dates newest first, names A to Z.
			const sorts = [
				["Last Updated On", "modified", "desc", "asc"],
				["Created On", "creation", "desc", "asc"],
				["ID", "name", "asc", "desc"],
			];
			for (const key of ["skill"]) {
				const setup = pageOf(page, key);
				await setup.goto();
				for (const [label, field, natural, flipped] of sorts) {
					await setup.sortBy(label);
					await expect.poll(() => orderDiff(setup, api, field, natural)).toBe("same");
					await setup.flipSort();
					await expect.poll(() => orderDiff(setup, api, field, flipped)).toBe("same");
					// Flip back, so the next field starts from its own direction.
					await setup.flipSort();
				}
				await expect(page).toHaveURL(/sort=name/);
			}
		}
	);

	test(
		"SU-11: The Skill list at 375 width has no sideways scroll",
		{ tag: "@readonly" },
		async ({ page }) => {
			await page.setViewportSize({ width: 375, height: 812 });
			const setup = pageOf(page, "skill");
			await setup.goto();

			const widths = await page.evaluate(() => ({
				page: document.documentElement.scrollWidth,
				body: document.body.scrollWidth,
				window: window.innerWidth,
			}));
			expect(widths.page).toBeLessThanOrEqual(widths.window);
			expect(widths.body).toBeLessThanOrEqual(widths.window);
			await expect(setup.newButton).toBeInViewport();
		}
	);

	test(
		"SU-56: Dark mode keeps contrast and leaves no large white block on Skill and Email Template",
		{ tag: "@readonly" },
		async ({ page }) => {
			test.slow();
			// Measured in dark mode: table headers (4.2), the Ctrl+K hint (2.3 to 4.2), the unselected
			// page sizes 100, 500 and 2500 (3.4) and the footer count (4.2) are under 4.5:1.
			test.fail(
				true,
				"B-NEW-SU1: Dark mode: muted text (headers, help text, page sizes, required star) is under 4.5:1"
			);
			const shell = new AppShell(page);
			const skills = pageOf(page, "skill");
			await skills.goto();
			await shell.userMenu(credentialsFor("hr-manager").name).click();
			await page.getByRole("menuitem", { name: /^(Dark|Toggle) theme$/ }).click();
			await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

			for (const key of ["skill", "email-template"]) {
				const setup = pageOf(page, key);
				await shell.link(setup.entity.doctype).click();
				await setup.waitForList();
				await expect(setup.rowLinks.first()).toBeVisible();
				const issues = await darkModeIssues(page);
				expect(issues, `${setup.entity.doctype}: unreadable text or white blocks`).toEqual(
					{
						low: [],
						light: [],
					}
				);
			}
		}
	);
});
