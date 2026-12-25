const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { SetupPage } from "../../pageObjects/setupPage";
import { seedRecord, setupPage } from "../../helpers/setupData";
import { tabThrough } from "../../helpers/setupDataChecks";

const pageOf = (page, key) => new SetupPage(page, setupPage(key));

const BUG =
	"B-NEW-SU3: The second Tab stop is the sidebar scroll area, and it shows no focus ring (its outline is clipped)";

/** The index of the first label that starts with each text, in the order given. */
const positions = (labels, texts) =>
	texts.map((text) => labels.findIndex((label) => label.startsWith(text)));

const increasing = (numbers) => numbers.every((n, i) => n >= 0 && (i === 0 || n > numbers[i - 1]));

/** Focus follows the page: the sidebar, then the toolbar left to right, then the table. */
const expectOrder = (stops, toolbar) => {
	const orders = stops.map((stop) => stop.order);
	expect(orders).toEqual([...orders].sort((a, b) => a - b));
	expect(new Set(orders).size).toBe(stops.length);
	expect(
		increasing(
			positions(
				stops.map((stop) => stop.label),
				toolbar
			)
		)
	).toBe(true);
};

const expectRings = (stops) =>
	expect(stops.filter((stop) => !stop.ring).map((stop) => stop.label)).toEqual([]);

const SKILL_TOOLBAR = [
	"Skip to content",
	"NextHire",
	"Search",
	"Notifications",
	"Home",
	"Refresh",
	"Search Skill",
	"Filter",
];
const REASON_TOOLBAR = [
	"Refresh",
	"Search Rejection Reason",
	"Filter",
	"Descending",
	"Last Updated On",
];

/** Opens a Rejection Reason list with one record, then tabs through the whole page. */
const tabReasonPage = async (page, seed) => {
	const setup = pageOf(page, "rejection-reason");
	const { name } = await seedRecord(seed, "rejection-reason", "Keyboard");
	await setup.goto(`?q=${encodeURIComponent(name)}`);
	await expect(setup.row(name)).toBeVisible();
	return { name, ...(await tabThrough(page, { limit: 80 })) };
};

const expectReach = (stops, wrapped, name) => {
	// Focus reaches the end and leaves it, so nothing traps it. Each control is reachable.
	expect(wrapped).toBe(true);
	const labels = stops.map((stop) => stop.label);
	expect(
		positions(labels, [...REASON_TOOLBAR, name, `Select ${name}`]).every((n) => n >= 0)
	).toBe(true);
	expectOrder(stops, REASON_TOOLBAR);
};

test.describe("HR User: Setup by keyboard", () => {
	test.beforeEach(async () => {
		await allure.story("Setup");
	});

	test("SU-35: Tab order and focus rings on the Skill list", async ({ page }) => {
		test.slow();
		test.fail(true, BUG);
		const setup = pageOf(page, "skill");
		await setup.goto();
		const { stops } = await tabThrough(page, { limit: 36 });

		expectOrder(stops, SKILL_TOOLBAR);
		expectRings(stops);
	});

	test("SU-N30: Tab goes through the Skill list in page order with no repeat", async ({
		page,
	}) => {
		test.slow();
		const setup = pageOf(page, "skill");
		await setup.goto();
		const { stops } = await tabThrough(page, { limit: 36 });

		expectOrder(stops, SKILL_TOOLBAR);
		expect(stops).toHaveLength(36);
	});

	test("SU-51: The Rejection Reason page by keyboard has a ring on every stop", async ({
		page,
		seed,
	}) => {
		test.slow();
		test.fail(true, BUG);
		const { name, stops, wrapped } = await tabReasonPage(page, seed);

		expectReach(stops, wrapped, name);
		expectRings(stops);
	});

	test("SU-N31: Every control of the Rejection Reason page is reachable and nothing traps the keyboard", async ({
		page,
		seed,
	}) => {
		test.slow();
		const { name, stops, wrapped } = await tabReasonPage(page, seed);

		expectReach(stops, wrapped, name);
	});
});
