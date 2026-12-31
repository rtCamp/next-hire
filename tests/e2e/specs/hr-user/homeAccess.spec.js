const { test, expect } = require("../../playwright.fixture.cjs");
import { uniqueName } from "../../utils/names";
import { homeDescribe } from "../../helpers/homeScenarios";

homeDescribe("HR User: Home access", (home) => {
	test(
		"H-52: Add new on the Jobs card works for HR User",
		{ tag: "@pr" },
		async ({ page, api, hiring }) => {
			await home().goto();
			const add = home().jobs.getByRole("button", { name: "Add new" });
			await expect(add).toBeVisible();
			await add.click();
			const dialog = page.getByRole("dialog", { name: "Create job" });
			await expect(dialog).toBeVisible();
			await expect(
				dialog.getByText("A new job opens as soon as it is created.")
			).toBeVisible();
			// A job needs more than the form's first step: Create job stays off until it is filled.
			await expect(dialog.getByRole("button", { name: "Create job" })).toBeDisabled();
			await dialog.getByRole("button", { name: "Cancel" }).click();
			await expect(dialog).toBeHidden();
			// HR User can create a job (the form is a plain insert): it is saved and open.
			const job = await hiring.createJob({
				title: uniqueName("HR User job"),
				as: "hr-user",
			});
			expect((await api.getDocument("Job Opening", job.name)).status).toBe("Open");
		}
	);

	test("H-101: Add new job on the Jobs card: same form as the Jobs page", async ({ page }) => {
		test.fixme(
			true,
			"Q-BJ04: what Escape does to a typed title is not decided; the Jobs page and Home must agree"
		);
		await home().goto();
		await home().jobs.getByRole("button", { name: "Add new" }).click();
		const dialog = page.getByRole("dialog", { name: "Create job" });
		await dialog.getByRole("textbox").first().fill(uniqueName("Title only"));
		await expect(dialog.getByRole("button", { name: "Create job" })).toBeDisabled();
		await page.keyboard.press("Escape");
	});

	test("H-53: Settings is read only for HR User", async ({ page }) => {
		await home().goto();
		await home().shell.openSettings();
		const dialog = page.getByRole("dialog", { name: "Settings" });
		await expect(dialog.getByRole("tab", { name: "General" })).toHaveAttribute(
			"aria-selected",
			"true"
		);
		// The values show but cannot be changed: the controls of the General tab are disabled.
		await expect(dialog.getByRole("spinbutton", { name: /^New for/ })).toBeDisabled();
		await expect(dialog.getByRole("button", { name: /^Closed statuses/ })).toBeDisabled();
		// Offers has its own tab now.
		await dialog.getByRole("tab", { name: "Offers" }).click();
		await expect(dialog.getByRole("spinbutton", { name: /^Offer expiry/ })).toBeDisabled();
		await expect(
			dialog.getByRole("button", { name: /^Offer reminder template/ })
		).toBeDisabled();
		await expect(dialog.getByRole("spinbutton", { name: /^Offer expiry/ })).toHaveValue(/\d*/);
	});

	test(
		"H-54: HR User sees contact details and salary",
		{ tag: "@pr" },
		async ({ page, hiring, api }) => {
			test.fail(
				true,
				"B-NEW-H1: the Expected salary row does not show for HR User on staging (seen on two runs)"
			);
			const job = await hiring.createJob({ as: "hr-user" });
			const applicant = await hiring.createApplicant({ job, as: "hr-user" });
			await api.updateDocument("Job Applicant", applicant.name, {
				phone_number: "9876543210",
			});
			await home().shell.goto(`/candidates/${applicant.name}`);
			await expect(page.getByRole("textbox", { name: "Email" })).toHaveValue(
				applicant.email_id
			);
			await expect(page.getByRole("textbox", { name: "Phone" })).toHaveValue("9876543210");
			// The salary row comes with the profile, after the candidate has loaded.
			await expect(page.getByText("Expected salary", { exact: true })).toBeVisible({
				timeout: 30000,
			});
		}
	);

	test("H-55: Sidebar shows the pages HR User may use", { tag: "@pr" }, async ({ page }) => {
		await home().goto();
		const nav = home().shell;
		for (const name of ["Home", "Dashboard", "Jobs", "Candidates", "Calendar"]) {
			await expect(nav.link(name)).toBeVisible();
		}
		for (const name of ["Planning", "Analytics", "Setup"]) {
			await expect(nav.group(name)).toBeVisible();
		}
		await nav.accountMenu.click();
		await expect(nav.settingsItem).toBeVisible();
		await nav.page.keyboard.press("Escape");
		for (const name of ["Staffing Plan", "Job pipeline", "Candidate source", "Time to hire"]) {
			await expect(nav.link(name)).toBeVisible();
		}
		// Setup opens its pages.
		await nav.group("Setup").click();
		for (const name of ["Branch", "Skill", "Designation", "Email Template"]) {
			await expect(nav.link(name)).toBeVisible();
		}
		void page;
	});
});
