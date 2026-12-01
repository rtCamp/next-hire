const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidatePage } from "../../pageObjects/candidatePage";
import {
	activityOf,
	candidateOf,
	seedCandidate,
	setFields,
} from "../../helpers/candidateProfileData";
import { credentialsFor } from "../../utils/roles";
import { uniqueName } from "../../utils/names";

const deskOf = (api, name) => api.getDocument("Job Applicant", name);

test.describe("HR Manager: Candidate page, in-place edits", () => {
	/** @type {CandidatePage} */ let candidate;

	test.beforeEach(async ({ page }) => {
		await allure.story("Candidate");
		candidate = new CandidatePage(page);
	});

	test(
		"C-20: A valid phone saves and an invalid email is refused with the old value back",
		{ tag: "@pr" },
		async ({ hiring }) => {
			const { applicant } = await seedCandidate(hiring);
			await candidate.goto(applicant.name);

			await candidate.edit("Phone", "9000000021");
			// A reload shows what was saved, not what the form showed before the save
			await candidate.goto(applicant.name);
			await expect(candidate.field("Phone")).toHaveValue("9000000021");

			await candidate.edit("Email", "notanemail");
			await expect(
				candidate.shell.toasts.getByText(/not a valid Email Address/)
			).toBeVisible();
			await expect(candidate.field("Email")).toHaveValue(applicant.email_id);
			await candidate.goto(applicant.name);
			await expect(candidate.field("Email")).toHaveValue(applicant.email_id);
		}
	);

	test("C-21: An expected salary with a maximum below the minimum is refused", async ({
		hiring,
		api,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		await candidate.goto(applicant.name);
		await candidate.salaryButton.click();
		await candidate.salaryMin.fill("200000");
		await candidate.salaryMin.press("Tab");
		await candidate.salaryMax.fill("100000");
		await candidate.salaryMax.press("Enter");

		// A message under the fields, which stay open, and nothing is saved
		await expect(candidate.salaryError).toHaveText("Max must be at least Min.");
		await expect(candidate.salaryMin).toBeVisible();
		const desk = await deskOf(api, applicant.name);
		expect(desk.lower_range || 0).toBe(0);
		expect(desk.upper_range || 0).toBe(0);
	});

	test("C-N44: A valid expected salary range saves both bounds together", async ({
		hiring,
		api,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		await candidate.goto(applicant.name);
		await candidate.salaryButton.click();
		await candidate.salaryMin.fill("100000");
		await candidate.salaryMin.press("Tab");
		await candidate.salaryMax.fill("200000");
		await candidate.salaryMax.press("Enter");
		await expect(candidate.salaryMin).toBeHidden();
		await expect
			.poll(async () => {
				const desk = await deskOf(api, applicant.name);
				return [desk.lower_range, desk.upper_range];
			})
			.toEqual([100000, 200000]);
		await expect(candidate.salaryButton).toContainText("INR");
	});

	test("C-N45: Letters in the expected salary are refused with a message", async ({
		hiring,
		api,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		await candidate.goto(applicant.name);
		await candidate.salaryButton.click();
		await candidate.salaryMin.fill("abc");
		await candidate.salaryMin.press("Enter");
		await expect(candidate.salaryError).toHaveText("Min and Max must be numbers.");
		expect((await deskOf(api, applicant.name)).lower_range || 0).toBe(0);
	});

	test("C-22: The owner picker assigns a user and makes an open ToDo", async ({
		hiring,
		api,
		seed,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		const owner = await hiring.userOf("hr-user");
		const ownerName = credentialsFor("hr-user").name;
		await candidate.goto(applicant.name);

		await candidate.pick("Owner", ownerName, ownerName);
		await expect(candidate.picker("Owner")).toContainText(ownerName);

		await expect
			.poll(async () => (await candidateOf(api, applicant.name)).assignee?.user)
			.toBe(owner);
		const todos = await seed.trackWhere(
			"ToDo",
			[
				["reference_type", "=", "Job Applicant"],
				["reference_name", "=", applicant.name],
			],
			{ fields: ["name", "allocated_to", "status"] }
		);
		expect(todos.map((todo) => [todo.allocated_to, todo.status])).toEqual([[owner, "Open"]]);
	});

	test("C-N46: Clearing the owner closes the assignment", async ({ hiring, api }) => {
		const { applicant } = await seedCandidate(hiring);
		await hiring.assignOwner({ applicant, who: "hr-user" });
		await candidate.goto(applicant.name);
		await expect(candidate.picker("Owner")).toContainText(credentialsFor("hr-user").name);

		await candidate.picker("Owner").click();
		await candidate.page.getByRole("option", { name: "Not set", exact: true }).click();
		await expect(candidate.picker("Owner")).toHaveText("Not set");
		await expect
			.poll(async () => (await candidateOf(api, applicant.name)).assignee)
			.toBeNull();
		const open = await api.getDocList("ToDo", [
			["reference_type", "=", "Job Applicant"],
			["reference_name", "=", applicant.name],
			["status", "=", "Open"],
		]);
		expect(open).toEqual([]);
	});

	test(
		"C-23, C-68: Notes: empty and spaces are refused and special characters stay as typed",
		{ tag: "@pr" },
		async ({ hiring, api }) => {
			const { applicant } = await seedCandidate(hiring);
			await candidate.goto(applicant.name);

			await candidate.openTab("Activity");
			await expect(candidate.addNoteButton).toBeDisabled();
			await candidate.noteBox.fill("     ");
			await expect(candidate.addNoteButton).toBeDisabled();

			const text = `${uniqueName(
				"note"
			)}: Tom & Jerry <b>bold</b> <script>x</script> "quoted" 100% Ünïcode`;
			await candidate.addNote(text);
			await expect(candidate.noteBox).toBeEmpty();

			await candidate.openActivity("Notes");
			const note = candidate.tabPanel.getByText(text, { exact: true });
			await expect(note).toBeVisible();
			// Plain text: no element was made from the tags
			await expect(candidate.tabPanel.locator("b, script")).toHaveCount(0);
			await expect(candidate.activityItems).toHaveCount(1);
			const items = (await activityOf(api, applicant.name, ["note"])).items;
			expect(items.map((item) => item.text)).toEqual([text]);
		}
	);

	test("C-N47: A note of one very long word does not break the page", async ({ hiring }) => {
		const { applicant } = await seedCandidate(hiring);
		await candidate.goto(applicant.name);
		const text = `${uniqueName("long")} ${"x".repeat(500)}`;
		await candidate.addNote(text);
		await candidate.openActivity("Notes");
		await expect(candidate.tabPanel.getByText(text, { exact: true })).toBeVisible();
		// The word wraps inside the column: nothing scrolls sideways
		const overflow = await candidate.page.evaluate(
			() => document.documentElement.scrollWidth > document.documentElement.clientWidth
		);
		expect(overflow).toBe(false);
	});

	test("C-N61: A note longer than 600 characters is shown in full in Activity", async ({
		hiring,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		await candidate.goto(applicant.name);
		const text = `${uniqueName("cut")} ${"y ".repeat(400)}`.trim();
		await candidate.addNote(text);
		await candidate.openActivity("Notes");
		// A note is shown as the server's sanitized html, in full: only an email's text is cut at 600
		// characters (it has a Read more link).
		expect(text.length).toBeGreaterThan(600);
		await expect(candidate.tabPanel.getByText(text, { exact: true })).toBeVisible();
		await expect(candidate.tabPanel.getByText(/…$/)).toHaveCount(0);
	});

	test("C-N62: Another user changes the candidate while the page is open: the next save keeps both changes", async ({
		hiring,
		api,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		await candidate.goto(applicant.name);
		// HR User changes the phone and the title through the API after the page was opened
		await setFields(api.as("hr-user"), applicant.name, {
			phone_number: "9000000062",
			custom_nh_current_title: "E2E Title by HR User",
		});
		const company = uniqueName("Company");
		await candidate.field("Current company").fill(company);
		await candidate.field("Current company").press("Tab");
		await expect
			.poll(async () => (await deskOf(api, applicant.name)).custom_nh_current_company)
			.toBe(company);
		// No "modified after you opened it" error, and the other user's changes are still there
		await expect(
			candidate.shell.toasts.getByText(/modified after you have opened it/)
		).toHaveCount(0);
		const desk = await deskOf(api, applicant.name);
		expect([desk.phone_number, desk.custom_nh_current_title]).toEqual([
			"9000000062",
			"E2E Title by HR User",
		]);
		// The same field: the last save wins
		const title = uniqueName("Title");
		await candidate.field("Current title").fill(title);
		await candidate.field("Current title").press("Tab");
		await expect
			.poll(async () => (await deskOf(api, applicant.name)).custom_nh_current_title)
			.toBe(title);
		await expect(
			candidate.shell.toasts.getByText(/modified after you have opened it/)
		).toHaveCount(0);
	});

	test("C-143: Current company is saved when the field is left with Tab", async ({
		hiring,
		api,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		await candidate.goto(applicant.name);
		const company = uniqueName("Company");
		await candidate.field("Current company").fill(company);
		await candidate.field("Current company").press("Tab");
		await expect
			.poll(async () => (await deskOf(api, applicant.name)).custom_nh_current_company)
			.toBe(company);
		await candidate.reload();
		await expect(candidate.field("Current company")).toHaveValue(company);
	});

	test("C-N48: Spaces only in a text field save nothing and show no error", async ({
		hiring,
		api,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		await candidate.goto(applicant.name);
		await candidate.edit("Current title", "     ");
		await candidate.field("Current company").focus();
		await expect(candidate.shell.toasts.getByRole("listitem")).toHaveCount(0);
		expect((await deskOf(api, applicant.name)).custom_nh_current_title || "").toBe("");
	});

	test("C-N49: A text longer than the field allows is refused and the old value returns", async ({
		hiring,
		api,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		await setFields(api, applicant.name, { custom_nh_current_title: "E2E Old title" });
		await candidate.goto(applicant.name);
		await candidate.edit("Current title", "T".repeat(400));
		await expect(candidate.shell.toasts.getByText(/.+/).first()).toBeVisible();
		await expect(candidate.field("Current title")).toHaveValue("E2E Old title");
		expect((await deskOf(api, applicant.name)).custom_nh_current_title).toBe("E2E Old title");
	});

	test("C-144: Salary currency edit is saved (USD, then INR)", async ({ hiring, api }) => {
		const { applicant } = await seedCandidate(hiring);
		await candidate.goto(applicant.name);
		await candidate.pick("Salary currency", "USD", /^USD/);
		await expect.poll(async () => (await deskOf(api, applicant.name)).currency).toBe("USD");
		await candidate.pick("Salary currency", "INR", /^INR/);
		await expect.poll(async () => (await deskOf(api, applicant.name)).currency).toBe("INR");
		await candidate.reload();
		await expect(candidate.picker("Salary currency")).toHaveText("INR");
	});

	test("C-154: Country edit is saved (Afghanistan, then India)", async ({ hiring, api }) => {
		const { applicant } = await seedCandidate(hiring);
		await candidate.goto(applicant.name);
		await candidate.pick("Country", "Afgh", /^Afghanistan$/);
		await expect
			.poll(async () => (await deskOf(api, applicant.name)).country)
			.toBe("Afghanistan");
		await candidate.pick("Country", "India", /^India$/);
		await expect.poll(async () => (await deskOf(api, applicant.name)).country).toBe("India");
	});

	test("C-155: Source Employee Referral shows Referred by and the change is saved", async ({
		hiring,
		api,
	}) => {
		const { applicant } = await seedCandidate(hiring, { candidate: { source: "Campaign" } });
		await candidate.goto(applicant.name);
		await expect(candidate.cell("Referred by")).toHaveCount(0);

		await candidate.pick("Source", "Employee", /^Employee Referral$/);
		await expect(candidate.cell("Referred by")).toBeVisible();
		await expect
			.poll(async () => (await deskOf(api, applicant.name)).source)
			.toBe("Employee Referral");

		await candidate.pick("Source", "Campaign", /^Campaign$/);
		await expect.poll(async () => (await deskOf(api, applicant.name)).source).toBe("Campaign");
		await expect(candidate.cell("Referred by")).toHaveCount(0);
	});

	test("C-67: HR Manager sees and edits the salary fields, at least as much as HR User", async ({
		hiring,
		api,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		const manager = await candidateOf(api, applicant.name);
		const user = await candidateOf(api.as("hr-user"), applicant.name);
		expect(manager.can_see_salary).toBe(true);
		for (const field of ["currency", "lower_range", "upper_range"]) {
			expect(manager.editable).toContain(field);
		}
		// Whatever HR User may edit, HR Manager may too
		expect(manager.editable).toEqual(expect.arrayContaining(user.editable));
		expect(Number(manager.can_see_salary)).toBeGreaterThanOrEqual(Number(user.can_see_salary));
		// Desk sends the fields to HR Manager
		expect(Object.keys(await deskOf(api, applicant.name))).toEqual(
			expect.arrayContaining(["lower_range", "upper_range", "currency"])
		);
		await candidate.goto(applicant.name);
		await expect(candidate.salaryButton).toBeVisible();
		await expect(candidate.picker("Salary currency")).toBeEnabled();
	});

	test("C-N50: Tab walks the profile fields in reading order", async ({ hiring }) => {
		const { applicant } = await seedCandidate(hiring);
		await candidate.goto(applicant.name);
		const order = [
			candidate.field("Email"),
			candidate.field("Phone"),
			candidate.picker("Country"),
			candidate.picker("Owner"),
			candidate.picker("Designation"),
			candidate.cell("Designation").getByRole("link"),
			candidate.field("Current title"),
			candidate.field("Current company"),
			candidate.salaryButton,
		];
		await order[0].focus();
		for (const next of order.slice(1)) {
			await candidate.page.keyboard.press("Tab");
			await expect(next).toBeFocused();
		}
	});
});
