const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { DashboardPage } from "../../pageObjects/dashboardPage";
import { loadBaseline } from "../../helpers/baseline";
import { signedInAsRole } from "../../helpers/storageStateHelper";
import {
	deskApplications,
	deskFunnel,
	deskSources,
	deskTiles,
	expectCardsMatch,
	expectDeskMatch,
	freshPage,
	only,
} from "../../helpers/dashboardData";
import { deskHireCards } from "../../helpers/dashboardDataCards";
import { gates } from "../../utils/gates";
import { scaleTimeout } from "../../utils/timeouts";

// The other date ranges and the hire cards (HR Manager). They change nothing, so they run in the
// read-only phase, and each reads the page and Desk until they agree.

const LONG = scaleTimeout(240000);

test.describe("HR Manager: Dashboard ranges and hires", () => {
	/** @type {DashboardPage} */ let dash;

	test.beforeEach(async ({ page }) => {
		await allure.story("Dashboard");
		test.setTimeout(LONG);
		dash = new DashboardPage(page);
	});

	test("D-04: Last 12 months numbers match Desk", { tag: "@readonly" }, async ({ api }) => {
		loadBaseline();
		await dash.open();

		await dash.chooseRange("Last 12 months");
		await expect.poll(() => dash.queryParam("range")).toBe("365");
		await dash.settle();
		const range = () => dash.lastRange();

		// The tiles carry the change, and a fall shows a red down arrow (the Desk side has the same arrow).
		await expectCardsMatch(dash, {
			tiles: [() => dash.tiles(), () => deskTiles(api, range())],
			applications: [() => dash.applications(), () => deskApplications(api, range())],
			sources: [() => dash.sources(), () => deskSources(api, range())],
		});
		expect(dash.lastRange().days).toBe(365);
	});

	test(
		"D-23, D-36: Last 90 days numbers match Desk (menu and link)",
		{ tag: "@readonly" },
		async ({ api }) => {
			loadBaseline();
			await dash.open();
			await dash.chooseRange("Last 90 days");
			await expect.poll(() => dash.queryParam("range")).toBe("90");
			await dash.settle();
			const range = () => dash.lastRange();

			await expectCardsMatch(dash, {
				tiles: [() => dash.tiles(), () => deskTiles(api, range())],
				applications: [() => dash.applications(), () => deskApplications(api, range())],
				funnel: [() => dash.funnel(), () => deskFunnel(api, range())],
				sources: [() => dash.sources(), () => deskSources(api, range())],
			});

			// A link with ?range=90 opens the same range.
			await dash.open("?range=90");
			await expect(dash.rangeButton).toHaveText("Last 90 days");
			expect(dash.lastRange().days).toBe(90);
		}
	);

	test("D-10: Hire cards show a clear empty state", { tag: "@readonly" }, async ({ api }) => {
		loadBaseline();
		const tz = await api.getSiteTimeZone();
		await dash.open();
		const desk = await deskHireCards(api, dash.lastRange(), tz);
		// HR Manager reads only the Employee rows its user permissions allow. The empty state is
		// for a login that sees no hire in the period.
		test.skip(desk.hiresByDepartment.total > 0, "this login can read a hire in the period");
		const refresh = freshPage(dash);

		await expectDeskMatch(
			async () => {
				await refresh();
				return {
					tiles: only(await dash.tiles(), "Joined", "Avg. Time to Hire"),
					hires: await dash.hiresByDepartment(),
					timeToHire: await dash.timeToHire(),
				};
			},
			async () => {
				const cards = await deskHireCards(api, dash.lastRange(), tz);
				return {
					tiles: only(
						await deskTiles(api, dash.lastRange()),
						"Joined",
						"Avg. Time to Hire"
					),
					hires: cards.hiresByDepartment,
					timeToHire: cards.timeToHire,
				};
			}
		);

		// Each hire card says there is no hire, and what will show there.
		await expect(dash.card("Hires by department")).toContainText("No hires");
		await expect(dash.card("Hires by department")).toContainText(
			"Hires per department will show here."
		);
		await expect(dash.card("Sources of hire")).toContainText("No hires");
		await expect(dash.card("Sources of hire")).toContainText(
			"Which sources lead to hires will show here."
		);
		expect((await dash.tiles()).Joined.value).toBe("0");
	});

	test(
		"D-11: Hire cards with real hires (Administrator)",
		{ tag: "@readonly" },
		async ({ api, browser }) => {
			test.skip(!gates.admin.ok, gates.admin.why);
			const base = loadBaseline();
			// The baseline makes a hire when an Administrator login is there.
			expect(base.hire, "the baseline has a hire").toBeTruthy();
			const tz = await api.getSiteTimeZone();
			const admin = api.as("admin");
			const context = await signedInAsRole(browser, "admin");
			const adminDash = new DashboardPage(await context.newPage());
			await adminDash.open();
			const refresh = freshPage(adminDash);

			await expectDeskMatch(
				async () => {
					await refresh();
					return {
						tiles: only(await adminDash.tiles(), "Joined", "Avg. Time to Hire"),
						hires: await adminDash.hiresByDepartment(),
						timeToHire: await adminDash.timeToHire(),
					};
				},
				async () => {
					const range = adminDash.lastRange();
					const cards = await deskHireCards(admin, range, tz);
					return {
						tiles: only(await deskTiles(admin, range), "Joined", "Avg. Time to Hire"),
						hires: cards.hiresByDepartment,
						timeToHire: cards.timeToHire,
					};
				}
			);

			// The hire of the baseline is in the period, so the cards are not empty.
			expect(Number((await adminDash.tiles()).Joined.value)).toBeGreaterThan(0);
			await context.close();
		}
	);

	test("D-N07: A range outside the menu falls back to the last 30 days", async () => {
		await dash.open("?range=366");

		// Only 30, 90 and 365 are allowed values of the link. Any other value reads as the default.
		await expect(dash.rangeButton).toHaveText("Last 30 days");
		await expect(dash.subtitle).toContainText("· 30 days ·");
		expect(dash.lastRange().days).toBe(30);
		await dash.open("?range=0");
		expect(dash.lastRange().days).toBe(30);
	});
});
