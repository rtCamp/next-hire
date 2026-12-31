const { test, expect } = require("../playwright.fixture.cjs");
import { minutesToMidnight } from "../utils/dateUtils";
import { credentialsFor } from "../utils/roles";
import { tagsOf } from "../utils/tags";
import { homeContext } from "./homeData";
import { cardHeadings } from "./homeScenarios";
import { widenHomeCards } from "./flowData";
import { expectDark } from "./homeUiScenarios";

// Tests for a panel member (an Interviewer): Home shows their own interviews only (docs/access-control.md).

/** Seeds interviews of the user and of another interviewer: only the user's show, on every card. */
export const ownDataOnly = (ids, role, { home, pr }) =>
	test(
		`${ids}: Home shows only the interviewer's own schedule and feedback`,
		tagsOf(pr),
		async ({ page, api, hiring }) => {
			const masters = await hiring.masters();
			const job = await hiring.createJob();
			const make = async (panel, day) => {
				const applicant = await hiring.createApplicant({
					job,
					stage: masters.stages.interview,
				});
				await hiring.createInterview({ applicant, panel, day });
				return applicant.applicant_name;
			};
			const mineRecent = await make([role], -1);
			const mineOld = await make([role], -29);
			const others = await make(["interviewer2"], -1);
			const othersOld = await make(["interviewer2"], -29);
			// Pending feedback shows 5 rows, oldest first: a leftover owed feedback would push the -29 day one out.
			await widenHomeCards(page);
			await home().goto("?schedule=past");
			await expect(home().schedule.getByText(mineRecent, { exact: true })).toBeVisible();
			await expect(home().schedule.getByText(others, { exact: true })).toHaveCount(0);
			// Pending feedback: the feedback the user owes, the oldest first. Another person's is not listed.
			await expect(
				home().pendingFeedback.getByRole("link", {
					name: `Open the evaluation of ${mineOld}`,
				})
			).toBeVisible();
			await expect(
				home().pendingFeedback.getByRole("link", {
					name: `Open the evaluation of ${othersOld}`,
				})
			).toHaveCount(0);
			// Evaluations: only the interviews the user is on.
			await home().reveal(home().evaluations.getByText(mineRecent, { exact: true }));
			await expect(home().evaluations.getByText(others, { exact: true })).toHaveCount(0);
			await expect(page.getByRole("button", { name: /^Remind / })).toHaveCount(0);
			void api;
		}
	);

/** The cards a role cannot read are left out: no hiring tiles, no Jobs, Applicants or Offers, and the server refuses them. */
export const cardsLeftOut = (ids, role, { home }) =>
	test(`${ids}: Cards left out when the role cannot read the data`, async ({ page, api }) => {
		await home().goto();
		expect(Object.keys(await home().readTiles())).toEqual(["Interviews this week"]);
		for (const name of [/^Jobs$/, /^Applicants to review/, /^Offers in flight/]) {
			await expect(page.getByRole("heading", { name })).toHaveCount(0);
		}
		for (const name of cardHeadings(false))
			await expect(page.getByRole("heading", { name })).toBeVisible();
		const offers = await api.callApi("/api/v2/method/next_hire.api.home.get_offers");
		expect(offers.ok, "the role can read Job Offer").toBe(false);
	});

/** Every Home request answers 200, and the search palette opens. */
export const requestsAndPalette = (ids, role, { home }) =>
	test(`${ids}: Home requests answer and the search palette opens`, async ({ page }) => {
		const answers = [];
		page.on("response", (response) => {
			if (/\/api\/v2\/method\/next_hire\.api\.home\./.test(response.url()))
				answers.push(
					`${response.status()} ${new URL(response.url()).pathname.split(".").pop()}`
				);
		});
		await home().goto();
		expect(answers.length).toBeGreaterThan(5);
		expect(answers.filter((answer) => !answer.startsWith("200 "))).toEqual([]);
		await page.keyboard.press("Control+K");
		const palette = page.getByRole("dialog", { name: "Search candidates and jobs" });
		await expect(palette).toBeVisible();
		await expect(palette.getByText("Type at least 2 letters to search.")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(palette).toBeHidden();
	});

/** Links: the app's own pages stay in the app, Desk links open in a new tab. */
export const homeLinks = (ids, role, { home }) =>
	test(`${ids}: Home links stay in the app, Desk links open a new tab`, async ({ page }) => {
		await home().goto();
		const links = await page.locator("main a[href], #app a[href]").evaluateAll((els) =>
			els
				.filter((el) => !el.closest("nav"))
				.map((el) => ({
					href: el.getAttribute("href"),
					target: el.getAttribute("target"),
					rel: el.getAttribute("rel") ?? "",
					name: el.textContent.trim().slice(0, 30),
				}))
		);
		expect(
			links.some(
				(link) => link.name === "Open calendar" && link.href === "/next-hire/calendar"
			)
		).toBe(true);
		const internal = links.filter((link) => link.href.startsWith("/next-hire"));
		const desk = links.filter((link) => link.href.startsWith("/desk"));
		expect(internal.length).toBeGreaterThan(1);
		expect(
			internal.filter((link) => link.target === "_blank").map((link) => link.href)
		).toEqual([]);
		expect(desk.length).toBeGreaterThan(0);
		for (const link of desk) {
			expect(link.target, link.href).toBe("_blank");
			expect(link.rel, link.href).toMatch(/noopener/);
		}
		// "Skip to content" is a link to an element of the page itself (#main-content): it leaves nothing.
		expect(
			links
				.filter(
					(link) =>
						!link.href.startsWith("/next-hire") &&
						!link.href.startsWith("/desk") &&
						!link.href.startsWith("#")
				)
				.map((link) => link.href)
		).toEqual([]);
	});

/** The dark theme (the `theme` key) shows on every page the user opens. */
export const darkPages = (ids, role, { home }) =>
	test(`${ids}: Dark mode applies on every page`, async ({ page, hiring }) => {
		await page.addInitScript(() => localStorage.setItem("theme", "dark"));
		const job = await hiring.createJob();
		const applicant = await hiring.createApplicant({ job });
		const pages = [
			"/",
			"/dashboard",
			"/jobs",
			"/candidates",
			"/calendar",
			"/job-pipeline",
			`/candidates/${applicant.name}`,
		];
		for (const path of pages) {
			await home().shell.goto(path);
			await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
			await home().shell.waitForLoaded();
			await expectDark(page, path);
		}
	});

/** A schedule row opens the interview on the Calendar, on its day. */
export const rowOpensCalendar = (ids, role, { home }) =>
	test(`${ids}: A schedule row opens the interview on the Calendar`, async ({
		page,
		api,
		hiring,
	}) => {
		const tz = await api.getSiteTimeZone();
		test.skip(minutesToMidnight(tz) < 20, "too close to midnight in the site's time zone");
		const ctx = await homeContext({ api, role });
		const masters = await hiring.masters();
		const job = await hiring.createJob();
		const applicant = await hiring.createApplicant({ job, stage: masters.stages.interview });
		const interview = await hiring.createInterview({
			applicant,
			panel: [role],
			day: 0,
			hour: 22,
		});
		await home().goto();
		const row = home().schedule.getByRole("link", {
			name: `Open the interview with ${applicant.applicant_name}`,
		});
		await expect(row).toBeVisible();
		await row.click();
		await expect(page).toHaveURL(new RegExp(`/calendar\\?.*event=${interview.name}`));
		const query = new URL(page.url()).searchParams;
		expect(query.get("view")).toBe("day");
		expect(query.get("date")).toBe(ctx.today);
		await expect(page.getByText(applicant.applicant_name).first()).toBeVisible();
	});

/** Hovering an avatar of a schedule row shows the person's name. */
export const avatarTooltip = (ids, role, { home }) =>
	test(`${ids}: Schedule avatars show the person's name on hover`, async ({
		page,
		api,
		hiring,
	}) => {
		const tz = await api.getSiteTimeZone();
		test.skip(minutesToMidnight(tz) < 20, "too close to midnight in the site's time zone");
		const masters = await hiring.masters();
		const job = await hiring.createJob();
		const applicant = await hiring.createApplicant({ job, stage: masters.stages.interview });
		await hiring.createInterview({
			applicant,
			panel: [role, "interviewer2"],
			day: 0,
			hour: 22,
		});
		await home().goto();
		const row = home()
			.schedule.getByRole("link", {
				name: `Open the interview with ${applicant.applicant_name}`,
			})
			.locator("xpath=..");
		await expect(row).toBeVisible();
		const names = [credentialsFor(role).name, credentialsFor("interviewer2").name];
		await row.locator("span.cursor-pointer").first().hover();
		await expect(page.getByRole("tooltip")).toContainText(new RegExp(names.join("|")));
	});
