const { test, expect } = require("../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { HomePage } from "../pageObjects/homePage";
import { trackRequests } from "../utils/requests";
import { tagsOf } from "../utils/tags";
import { credentialsFor } from "../utils/roles";
import {
	agree,
	deskApplicants,
	deskEvaluations,
	deskGreeting,
	deskInterviewDays,
	deskOffers,
	deskPendingFeedback,
	deskSchedule,
	deskTiles,
	deskTodos,
	diff,
	diffApplicants,
	diffEvaluations,
	diffOffers,
	diffPending,
	diffSchedule,
	diffTodos,
	homeContext,
} from "./homeData";

// Tests that are the same for every role: a role's spec file calls them with its own ids.
// Every one reads Desk through the role's own api (`homeContext`), never a typed number.

export const STAFF_TILES = [
	"Open roles",
	"New applicants",
	"Interviews this week",
	"Offers out",
	"Joined",
];
export const PANEL_TILES = ["Interviews this week"];

/** `test.describe` with a Home page object. `body` gets a function that returns it. */
export const homeDescribe = (title, body) =>
	test.describe(title, () => {
		/** @type {HomePage} */ let home;

		test.beforeEach(async ({ page }) => {
			await allure.story("Home");
			home = new HomePage(page);
		});

		body(() => home);
	});

/** The headings of the cards a role sees. A panel member has no Jobs, Applicants or Offers. */
export const cardHeadings = (staff) => [
	...(staff ? [/^Jobs$/, /^Applicants to review/] : []),
	/^My ToDos/,
	...(staff ? [/^Offers in flight/] : []),
	/^Pending feedback/,
	/^Evaluations$/,
	/^Your time-off balances$/,
];

// ---- Load and numbers ----

/** The page loads: no failed request, no console error, every card of the role shows. */
export const loadsClean = (ids, role, { staff, home }) =>
	test(`${ids}: Home loads without errors`, async ({ page }) => {
		const watcher = trackRequests(page);
		await home().goto();
		for (const name of cardHeadings(staff)) {
			await expect(page.getByRole("heading", { name })).toBeVisible();
		}
		await expect(home().scheduleTabs).toBeVisible();
		await watcher.settled();
		expect(watcher.failures).toEqual([]);
	});

/** Tiles and the greeting line equal Desk. */
export const tilesEqualDesk = (ids, role, { home }) =>
	test(`${ids}: Greeting line and tiles equal Desk`, { tag: "@readonly" }, async ({ api }) => {
		await home().goto();
		await agree({
			home: home(),
			api,
			role,
			desk: async (ctx) => {
				const [greeting, tiles] = await Promise.all([deskGreeting(ctx), deskTiles(ctx)]);
				return { greeting, tiles };
			},
			page: async () => ({
				greeting: await home().greetingText(),
				tiles: await home().readTiles(),
			}),
		});
		const staff = role === "hr-manager" || role === "hr-user";
		expect(Object.keys(await home().readTiles())).toEqual(staff ? STAFF_TILES : PANEL_TILES);
	});

/** Tiles and every card the role sees equal Desk. */
export const cardsEqualDesk = (ids, role, { home, pr }) =>
	test(`${ids}: Tiles and every card equal Desk`, tagsOf(pr, "@readonly"), async ({ api }) => {
		const staff = role === "hr-manager" || role === "hr-user";
		await home().goto();
		await agree({
			home: home(),
			api,
			role,
			desk: async (ctx) => {
				const [greeting, tiles, todos, pending, evaluations, applicants, offers] =
					await Promise.all([
						deskGreeting(ctx),
						deskTiles(ctx),
						deskTodos(ctx),
						deskPendingFeedback(ctx),
						deskEvaluations(ctx, "all"),
						staff ? deskApplicants(ctx) : null,
						staff ? deskOffers(ctx) : null,
					]);
				return { greeting, tiles, todos, pending, evaluations, applicants, offers };
			},
			page: async () => ({
				greeting: await home().greetingText(),
				tiles: await home().readTiles(),
				todos: await home().readTodosCard(),
				pending: await home().readPendingCard(),
				evaluations: await home().readEvaluationsCard(),
				applicants: staff ? await home().readApplicantsCard() : null,
				offers: staff ? await home().readOffersCard() : null,
			}),
			compare: (desk, page) => [
				...diff(desk.greeting, page.greeting, "greeting"),
				...diff(desk.tiles, page.tiles, "tiles"),
				...diffTodos(desk.todos, page.todos),
				...diffPending(desk.pending, page.pending),
				...diffEvaluations(desk.evaluations, page.evaluations),
				...(staff ? diffApplicants(desk.applicants, page.applicants) : []),
				...(staff ? diffOffers(desk.offers, page.offers) : []),
			],
		});

		// Equal cards can both be empty, so each card the role sees must also hold data from Desk.
		// The baseline gives every one of them something to show.
		const ctx = await homeContext({ api, role });
		expect((await deskTodos(ctx)).total, "ToDos").toBeGreaterThan(0);
		expect((await deskPendingFeedback(ctx)).total, "Pending feedback").toBeGreaterThan(0);
		expect((await deskEvaluations(ctx, "all")).total, "Evaluations").toBeGreaterThan(0);
		// Only the hiring staff has these two cards.
		const staffCards = [
			["Applicants", async () => (await deskApplicants(ctx)).rows.length],
			["Offers", async () => (await deskOffers(ctx)).waiting],
		].filter(() => staff);
		for (const [label, count] of staffCards) {
			expect(await count(), label).toBeGreaterThan(0);
		}
	});

/** Applicants to review equals Desk: order, New tags, match badges and the "N new" count. */
export const applicantsEqualDesk = (ids, role, { home }) =>
	test(`${ids}: Applicants to review equals Desk`, { tag: "@readonly" }, async ({ api }) => {
		await home().goto();
		await agree({
			home: home(),
			api,
			role,
			desk: (ctx) => deskApplicants(ctx),
			page: () => home().readApplicantsCard(),
			compare: diffApplicants,
		});
	});

/** My ToDos: the first five, the overdue badge and the greeting count equal Desk. */
export const todosEqualDesk = (ids, role, { home }) =>
	test(
		`${ids}: My ToDos and the overdue count equal Desk`,
		{ tag: "@readonly" },
		async ({ api }) => {
			await home().goto();
			await agree({
				home: home(),
				api,
				role,
				desk: async (ctx) => ({
					todos: await deskTodos(ctx),
					greeting: await deskGreeting(ctx),
				}),
				page: async () => ({
					todos: await home().readTodosCard(),
					greeting: await home().greetingText(),
				}),
				compare: (desk, page) => [
					...diffTodos(desk.todos, page.todos),
					...diff(desk.greeting, page.greeting, "greeting"),
				],
			});
		}
	);

/** Offers in flight: rows, expiry badges, waiting badge, 90 day line and the Offers out tile equal Desk. */
export const offersEqualDesk = (ids, role, { home }) =>
	test(
		`${ids}: Offers out and Offers in flight equal Desk`,
		{ tag: "@readonly" },
		async ({ api }) => {
			await home().goto();
			await agree({
				home: home(),
				api,
				role,
				desk: async (ctx) => ({
					offers: await deskOffers(ctx),
					tiles: await deskTiles(ctx),
				}),
				page: async () => ({
					offers: await home().readOffersCard(),
					tiles: await home().readTiles(),
				}),
				compare: (desk, page) => [
					...diffOffers(desk.offers, page.offers),
					...diff(desk.tiles["Offers out"], page.tiles["Offers out"], "Offers out tile"),
				],
			});
		}
	);

/** Pending feedback equals Desk: one row per panel member without feedback, most late first. */
export const pendingEqualDesk = (ids, role, { home }) =>
	test(`${ids}: Pending feedback equals Desk`, { tag: "@readonly" }, async ({ api }) => {
		await home().goto();
		await agree({
			home: home(),
			api,
			role,
			desk: (ctx) => deskPendingFeedback(ctx),
			page: () => home().readPendingCard(),
			compare: diffPending,
		});
	});

const EVALUATION_TABS = [
	["All", ""],
	["Waiting for panel", "waiting"],
	["Ready to decide", "ready"],
];

/** Evaluations: each tab keeps its place in the URL and lists what Desk says. */
export const evaluationsEqualDesk = (ids, role, { home }) =>
	test(
		`${ids}: Evaluations tabs keep their place in the URL and equal Desk`,
		{ tag: "@readonly" },
		async ({ api, page }) => {
			await home().goto();
			for (const [label, value] of EVALUATION_TABS.slice(1)) {
				await home().evaluations.getByRole("radio", { name: label }).click();
				await expect(page).toHaveURL(new RegExp(`[?&]evaluations=${value}(&|$)`));
				await expect(home().evaluations.getByRole("radio", { name: label })).toBeChecked();
			}
			await home().evaluations.getByRole("radio", { name: "All" }).click();
			await expect(page).not.toHaveURL(/evaluations=/);
			for (const [, value] of EVALUATION_TABS) {
				await agree({
					home: { reload: () => home().goto(value ? `?evaluations=${value}` : "") },
					api,
					role,
					desk: (ctx) => deskEvaluations(ctx, value || "all"),
					page: () => home().readEvaluationsCard(),
					compare: diffEvaluations,
				});
			}
		}
	);

// ---- Schedule ----

const SCHEDULE_TABS = [
	["Today", "today", ""],
	["This week", "week", "week"],
	["Past events", "past", "past"],
];

/** Schedule tabs and calendar days: each lists what Desk says and keeps its place in the URL. */
export const scheduleEqualDesk = (ids, role, { home }) =>
	test(
		`${ids}: Schedule tabs and calendar days list the right interviews`,
		{ tag: "@readonly" },
		async ({ api, page }) => {
			await home().goto();
			for (const [label, when, value] of SCHEDULE_TABS) {
				await home().scheduleTabs.getByRole("radio", { name: label }).click();
				// The first tab is the default, so it leaves the URL plain.
				await expect(page).toHaveURL(
					value ? new RegExp(`[?&]schedule=${value}(&|$)`) : /^(?!.*schedule=)/
				);
				await expect(
					home().scheduleTabs.getByRole("radio", { name: label })
				).toBeChecked();
				await agree({
					home: { reload: async () => home().goto(value ? `?schedule=${value}` : "") },
					api,
					role,
					desk: (ctx) => deskSchedule(ctx, when),
					page: () => home().readSchedule(),
					compare: diffSchedule,
				});
			}
			// A day of the calendar: the first day other than today that has interviews.
			const ctx = await homeContext({ api, role });
			const cells = await home().readCalendarDays();
			const [first, last] = [cells[0], cells.at(-1)].map((cell) => labelToIso(cell.label));
			const days = await deskInterviewDays(ctx, first, last);
			const pick = Object.keys(days)
				.sort()
				.find(
					(day) => day !== ctx.today && cells.some((c) => labelToIso(c.label) === day)
				);
			expect(
				pick,
				"no day of this month has an interview: the baseline makes some"
			).toBeTruthy();
			await home().day(isoToLabel(pick)).click();
			await expect(page).toHaveURL(
				new RegExp(`schedule=day.*day=${pick}|day=${pick}.*schedule=day`)
			);
			await agree({
				home: { reload: async () => home().goto(`?schedule=day&day=${pick}`) },
				api,
				role,
				desk: (c) => deskSchedule(c, pick),
				page: () => home().readSchedule(),
				compare: diffSchedule,
			});
		}
	);

const MONTHS = [
	"January",
	"February",
	"March",
	"April",
	"May",
	"June",
	"July",
	"August",
	"September",
	"October",
	"November",
	"December",
];
/** "November 5, 2026" to "2026-11-05". */
export const labelToIso = (label) => {
	const [month, day, year] = label.replace(",", "").split(" ");
	return `${year}-${String(MONTHS.indexOf(month) + 1).padStart(2, "0")}-${String(day).padStart(
		2,
		"0"
	)}`;
};
/** "2026-11-05" to "November 5, 2026". */
export const isoToLabel = (iso) => {
	const [year, month, day] = iso.split("-").map(Number);
	return `${MONTHS[month - 1]} ${day}, ${year}`;
};

/** The month arrows move the calendar by a month and its dots equal Desk. */
export const monthArrows = (ids, role, { home }) =>
	test(`${ids}: Mini calendar month arrows`, { tag: "@readonly" }, async ({ api }) => {
		await home().goto();
		const ctx = await homeContext({ api, role });
		const label = (offset) => {
			const [year, month] = ctx.today.split("-").map(Number);
			return new Date(Date.UTC(year, month - 1 + offset, 1)).toLocaleDateString("en-US", {
				month: "short",
				year: "numeric",
				timeZone: "UTC",
			});
		};
		await expect(home().schedule.getByText(label(0), { exact: true })).toBeVisible();
		await home().nextMonth.click();
		await expect(home().schedule.getByText(label(1), { exact: true })).toBeVisible();
		await expect
			.poll(
				async () => {
					const cells = await home().readCalendarDays();
					const days = await deskInterviewDays(
						await homeContext({ api, role }),
						labelToIso(cells[0].label),
						labelToIso(cells.at(-1).label)
					);
					return diff(
						Object.fromEntries(
							cells.map((c) => [c.label, days[labelToIso(c.label)] ?? 0])
						),
						Object.fromEntries(cells.map((c) => [c.label, c.count]))
					);
				},
				{ timeout: 60000 }
			)
			.toEqual([]);
		await home().previousMonth.click();
		await home().previousMonth.click();
		await expect(home().schedule.getByText(label(-1), { exact: true })).toBeVisible();
		await home().nextMonth.click();
		await expect(home().schedule.getByText(label(0), { exact: true })).toBeVisible();
	});

/** A failed interviews request shows loading, then an error in the card and an error toast. */
export const failedRequest = (ids, role, { home }) =>
	test(`${ids}: A failed request shows loading, then an error`, async ({ page }) => {
		await home().goto();
		let release;
		const gate = new Promise((resolve) => (release = resolve));
		await page.route("**/next_hire.api.home.get_interviews*", async (route) => {
			await gate;
			await route.fulfill({
				status: 500,
				contentType: "application/json",
				// The shape of the errors of Next Hire's own API (/api/v2).
				body: JSON.stringify({
					errors: [{ type: "ValidationError", message: "E2E forced failure" }],
				}),
			});
		});
		await home().scheduleTabs.getByRole("radio", { name: "Past events" }).click();
		// The old list stays dimmed under a spinner (a status) while the new one loads.
		await expect(home().schedule.getByRole("status", { name: "Loading" })).toBeVisible();
		release();
		await expect(home().schedule.getByText("Could not load the interviews")).toBeVisible();
		await expect(home().schedule.getByText("E2E forced failure")).toBeVisible();
		await expect(home().shell.toasts.getByText("E2E forced failure")).toBeVisible();
	});

/** The Home greeting is the user's own name. */
export const greetingName = (role) => `Hey ${credentialsFor(role).name}`;

/** A failed summary request: the tiles say so and an error toast shows. */
export const tilesError = (ids, role, { home }) =>
	test(`${ids}: A failed summary request shows an error in the tiles`, async ({ page }) => {
		await page.route("**/next_hire.api.home.get_summary*", (route) =>
			route.fulfill({
				status: 500,
				contentType: "application/json",
				// The shape of the errors of Next Hire's own API (/api/v2).
				body: JSON.stringify({
					errors: [{ type: "ValidationError", message: "E2E forced failure" }],
				}),
			})
		);
		await home().shell.goto("/");
		await home().greeting.waitFor();
		await expect(
			home().tileGrid.getByText("Could not render this chart").first()
		).toBeVisible();
		await expect(home().shell.toasts.getByText("E2E forced failure")).toBeVisible();
	});

/** A hand-edited address with a tab that does not exist falls back to the default tab. */
export const badTabInUrl = (ids, role, { home }) =>
	test(`${ids}: A wrong tab in the address falls back to the default`, async () => {
		await home().goto("?schedule=nonsense&evaluations=nonsense");
		await expect(home().scheduleTabs.getByRole("radio", { name: "Today" })).toBeChecked();
		await expect(home().evaluations.getByRole("radio", { name: "All" })).toBeChecked();
	});
