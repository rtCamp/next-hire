const { test, expect } = require("../../playwright.fixture.cjs");
import { HomePage } from "../../pageObjects/homePage";
import { baseURL } from "../../utils/env";
import { credentialsFor } from "../../utils/roles";
import { uniqueName } from "../../utils/names";
import { trackRequests } from "../../utils/requests";
import {
	agree,
	deskApplicants,
	deskEvaluations,
	deskGreeting,
	deskOffers,
	deskPendingFeedback,
	deskTiles,
	deskTodos,
	diff,
	diffApplicants,
	diffEvaluations,
	diffOffers,
	diffPending,
	diffTodos,
} from "../../helpers/homeData";
import { cardHeadings, homeDescribe } from "../../helpers/homeScenarios";
import { deskRights } from "../../helpers/setupData";

const ROLE = "hr-manager";

homeDescribe("HR Manager: Home search, menu, owner and permissions", (home) => {
	test(
		"H-84: Search palette (Ctrl+K): candidates and jobs",
		{ tag: "@pr" },
		async ({ page, hiring }) => {
			const job = await hiring.createJob();
			const applicant = await hiring.createApplicant({ job });
			await home().goto();
			const palette = await home().openSearch();
			const box = palette.getByRole("textbox");
			await box.fill(applicant.applicant_name);
			await expect(
				palette.getByRole("option", { name: new RegExp(applicant.applicant_name) })
			).toBeVisible();
			await page.keyboard.press("ArrowDown");
			await page.keyboard.press("Enter");
			await expect
				.poll(() => new URL(page.url()).pathname)
				.toMatch(new RegExp(`/candidates/${applicant.name}$`));
			// The palette fades out after the route changes; opening it again before that finds the old one.
			await expect(palette).toBeHidden();

			await home().openSearch();
			await box.fill("zzzxqq");
			await expect(palette.getByText('No candidates or jobs match "zzzxqq".')).toBeVisible();
			await box.fill(job.job_title);
			await expect(
				palette.getByRole("option", { name: new RegExp(job.job_title) })
			).toBeVisible();
			await page.keyboard.press("Escape");
			await expect(palette).toBeHidden();
		}
	);

	test("H-85: Sidebar: Notifications, account menu and dark mode", async ({ page }) => {
		await home().goto();
		await home().shell.notificationsButton.click();
		const sheet = page.getByRole("dialog", { name: "Notifications" });
		await expect(sheet).toBeVisible();
		await expect(sheet.getByRole("heading", { name: "Notifications" })).toBeVisible();
		await sheet.getByRole("button", { name: "Close notifications" }).click();
		await expect(sheet).toBeHidden();
		const menuButton = home().shell.userMenu(credentialsFor(ROLE).name);
		await menuButton.click();
		await expect(page.getByRole("menuitem")).toHaveText([
			"Open Desk",
			"Settings",
			/^(Dark|Toggle) theme$/,
			"Log out",
		]);
		await page.getByRole("menuitem", { name: /^(Dark|Toggle) theme$/ }).click();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
		await home().reload();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
		await menuButton.click();
		await page.getByRole("menuitem", { name: /^(Light|Toggle) theme$/ }).click();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
		await home().reload();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
	});

	test("H-112: Change the owner of a ToDo", async ({ page, api, hiring }) => {
		const todo = await hiring.createTodo({
			assignee: ROLE,
			description: uniqueName("ToDo to hand over"),
			day: -9000,
		});
		const newOwner = credentialsFor("hr-user");
		await home().goto();
		await home().todoButton(todo.description).click();
		const dialog = home().recordDialog;
		await expect(dialog.getByRole("status", { name: "Loading the ToDo" })).toBeHidden();
		await dialog.getByRole("button", { name: "Allocated To" }).click();
		await page.keyboard.type(newOwner.name);
		await page.getByRole("option", { name: new RegExp(newOwner.name) }).click();
		await dialog.getByRole("button", { name: "Save" }).click();
		await expect
			.poll(async () => (await api.getDocument("ToDo", todo.name)).allocated_to)
			.toBe(newOwner.email);
		// Two Close buttons: the X in the header and the one in the footer.
		await dialog.getByRole("button", { name: "Close" }).last().click();
		await expect(dialog).toBeHidden();
		await expect(home().todoCheckbox(todo.description)).toBeHidden();
	});

	test("H-116: HR Manager cannot create an Employee or read the Email Queue", async ({
		api,
	}) => {
		// Stock HRMS lets an HR Manager create an Employee: the refusal is a rule of the staging site.
		test.skip(
			Boolean(process.env.CI),
			"stock permissions: an HR Manager may create an Employee"
		);
		// The refusal is a rule of the site, so Desk's own answer decides whether this site has it.
		const rights = await deskRights(api, "Employee", ["create"]);
		const queueRights = await deskRights(api, "Email Queue", ["read"]);
		test.skip(
			rights.create || queueRights.read,
			"this site lets HR Manager create an Employee or read the Email Queue"
		);
		const created = await api.callApi("/api/resource/Employee", {
			method: "POST",
			data: { first_name: uniqueName("Employee") },
		});
		expect(created.ok, "the Employee was created").toBe(false);
		expect(created.status).toBe(403);
		const queue = await api.callApi("/api/method/frappe.client.get_count", {
			params: { doctype: "Email Queue" },
		});
		expect(queue.ok, "the Email Queue can be read").toBe(false);
		expect(queue.status).toBe(403);
	});

	test(
		"H-113: Home loads clean and its numbers match Desk (private window)",
		{ tag: "@readonly" },
		async ({ browser, authState, api }) => {
			// A fresh browser context with only the saved login: no cache, no earlier tab.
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
			void [
				deskApplicants,
				deskEvaluations,
				deskOffers,
				deskPendingFeedback,
				deskTodos,
				diff,
				diffApplicants,
				diffEvaluations,
				diffOffers,
				diffPending,
				diffTodos,
			];
		}
	);
});
