const { test, expect } = require("../../playwright.fixture.cjs");
import { HomePage } from "../../pageObjects/homePage";
import { baseURL } from "../../utils/env";
import { trackRequests } from "../../utils/requests";
import { agree, deskGreeting, deskTiles, homeContext } from "../../helpers/homeData";
import { cardHeadings, homeDescribe } from "../../helpers/homeScenarios";

const ROLE = "hr-user";

homeDescribe("HR User: Home links and menus", (home) => {
	test("H-74: Job row menu, Applicants View all and an applicant row", async ({ page }) => {
		await home().goto();
		// The card lists the newest open jobs and other runs add jobs: read the name of the first row
		// each time just before the menu opens, so the check follows the row it clicked.
		const firstJob = async () => {
			const row = home()
				.jobs.getByRole("row")
				.filter({ has: page.getByRole("link") })
				.first();
			const link = row.getByRole("link").first();
			await expect(link).toBeVisible();
			return { row, name: (await link.getAttribute("href")).split("/").pop() };
		};
		let { row, name } = await firstJob();
		await row.getByRole("button", { name: /^More actions for / }).click();
		await page.getByRole("menuitem", { name: "View candidates" }).click();
		await expect.poll(() => new URL(page.url()).pathname).toMatch(/\/candidates$/);
		expect(new URL(page.url()).searchParams.get("job")).toBe(name);

		await home().goto();
		({ row, name } = await firstJob());
		await page.context().route("**/desk/**", (route) =>
			route.fulfill({
				status: 200,
				contentType: "text/html",
				body: "<html><body>desk</body></html>",
			})
		);
		await row.getByRole("button", { name: /^More actions for / }).click();
		const opened = page.waitForEvent("popup");
		await page.getByRole("menuitem", { name: "Open in Desk" }).click();
		const desk = await opened;
		await desk.waitForURL(/\/desk\/job-opening\//);
		expect(new URL(desk.url()).pathname).toBe(`/desk/job-opening/${encodeURIComponent(name)}`);

		await home().goto();
		await expect(home().applicants.getByRole("button")).toHaveCount(0);
		await home().applicants.getByRole("link", { name: "View all →" }).click();
		await expect.poll(() => new URL(page.url()).pathname).toMatch(/\/candidates$/);
		expect(JSON.parse(new URL(page.url()).searchParams.get("filters"))).toEqual([
			["status", "=", "Open"],
		]);

		await home().goto();
		const [first] = await home().readApplicants();
		await home()
			.applicants.getByRole("link", { name: new RegExp(`^${first.applicantName}`) })
			.first()
			.click();
		await expect
			.poll(() => new URL(page.url()).pathname)
			.toMatch(new RegExp(`/candidates/${first.name}$`));
	});

	test("H-75: Feedback link, schedule tabs in the URL and the mini calendar", async ({
		page,
		api,
	}) => {
		await home().goto("?schedule=past");
		const feedback = home().schedule.getByRole("link", { name: "Feedback" }).first();
		await expect(feedback, "no past interview: the baseline makes some").toBeVisible();
		const href = await feedback.getAttribute("href");
		await feedback.click();
		await expect(page).toHaveURL(new RegExp(`${href.replace("?", "\\?")}$`));
		expect(new URL(page.url()).searchParams.get("tab")).toBe("evaluation");

		await home().goto();
		const tabs = home().scheduleTabs;
		await tabs.getByRole("radio", { name: "This week" }).click();
		await expect(page).toHaveURL(/schedule=week/);
		await tabs.getByRole("radio", { name: "Past events" }).click();
		await expect(page).toHaveURL(/schedule=past/);
		await tabs.getByRole("radio", { name: "Today" }).click();
		await expect(page).not.toHaveURL(/schedule=/);
		// The month the calendar shows, from the site's today, and the arrows that leave it and come back.
		const today = (await homeContext({ api, role: ROLE })).today.split("-").map(Number);
		const label = (offset) =>
			new Date(Date.UTC(today[0], today[1] - 1 + offset, 1)).toLocaleDateString("en-US", {
				month: "short",
				year: "numeric",
				timeZone: "UTC",
			});
		await expect(home().schedule.getByText(label(0), { exact: true })).toBeVisible();
		await home().nextMonth.click();
		await expect(home().schedule.getByText(label(1), { exact: true })).toBeVisible();
		await home().previousMonth.click();
		await expect(home().schedule.getByText(label(0), { exact: true })).toBeVisible();
	});

	test(
		"H-114: Home loads clean, numbers match Desk, Add new job shows (private window)",
		{ tag: "@readonly" },
		async ({ browser, authState, api }) => {
			const context = await browser.newContext({
				storageState: authState,
				baseURL: baseURL(),
				viewport: { width: 1440, height: 900 },
			});
			const page = await context.newPage();
			const watcher = trackRequests(page);
			const fresh = new HomePage(page);
			await fresh.goto();
			for (const name of cardHeadings(true))
				await expect(page.getByRole("heading", { name })).toBeVisible();
			await expect(fresh.jobs.getByRole("button", { name: "Add new" })).toBeVisible();
			await watcher.settled();
			expect(watcher.failures).toEqual([]);
			await agree({
				home: fresh,
				api,
				role: ROLE,
				desk: async (ctx) => ({
					greeting: await deskGreeting(ctx),
					tiles: await deskTiles(ctx),
				}),
				page: async () => ({
					greeting: await fresh.greetingText(),
					tiles: await fresh.readTiles(),
				}),
			});
			await context.close();
		}
	);
});
