import { expect } from "@playwright/test";
const { test } = require("../playwright.fixture.cjs");
import { JobEditPage } from "../pageObjects/jobEditPage";
import { AddCandidateMenu } from "../pageObjects/jobAddCandidate";
import { ReferralDialog } from "../pageObjects/jobAddCandidateDialogs";
import { clearMail, waitForMail } from "./mail";
import { uniqueEmail, uniqueName } from "../utils/names";

// Test bodies for "Ask the team for referrals" (HR User) and the Employee rights it needs.

/** Opens the referral dialog and picks one employee in "Also send to". */
const askOnePerson = async (page, job, search) => {
	const jobPage = new JobEditPage(page);
	await jobPage.goto(job.name);
	await new AddCandidateMenu(page).choose("Ask the team for referrals");
	const dialog = new ReferralDialog(page);
	await dialog.root.waitFor();
	await dialog.employees.getByRole("button", { name: "Add employees" }).click();
	const list = page.getByRole("listbox");
	await list.getByRole("combobox").fill(search);
	await list
		.getByRole("option", { name: new RegExp(search) })
		.first()
		.click();
	await dialog.root.getByRole("heading", { name: "Ask the team for referrals" }).click();
	return dialog;
};

/** A request that fails shows an error and sends nothing: the call is answered with a 500 before it reaches the server. */
export async function referralFailureCase({ page, hiring, api }) {
	const user = await api.getLoggedUser();
	const [employee] = await api.getDocList("Employee", [["user_id", "=", user]], {
		fields: ["name", "employee_name"],
		limit: 1,
	});
	test.skip(!employee, "the role has no Employee record to ask");
	const job = await hiring.createJob();
	await page.route("**/*sourcing.send_referral_request*", (route) =>
		route.fulfill({
			status: 500,
			contentType: "application/json",
			body: JSON.stringify({ exc_type: "ValidationError" }),
		})
	);
	const dialog = await askOnePerson(page, job, employee.employee_name);
	await expect(dialog.send).toBeEnabled();
	await dialog.send.click();
	await expect(
		page
			.getByRole("region", { name: /Notifications/ })
			.getByRole("listitem")
			.first()
	).toBeVisible();
	await expect(page.getByRole("region", { name: /Notifications/ })).not.toContainText("sent to");
	// The dialog stays open with the message, so the person can try again.
	await expect(dialog.root).toBeVisible();
	await expect(dialog.send).toBeEnabled();
}

/** The employee gets the message and their own referral link by mail, and a comment on the job records it. */
export async function referralMailCase({ page, hiring, api, seed }) {
	const masters = await hiring.masters();
	const email = uniqueEmail("referee");
	const employee = await seed.create(
		"Employee",
		{
			first_name: uniqueName("Referee"),
			gender: masters.gender,
			date_of_birth: "1990-01-01",
			date_of_joining: "2020-01-01",
			status: "Active",
			company: masters.company,
			company_email: email,
		},
		{ role: "admin" }
	);
	seed.track("Employee Skill Map", employee.name, "admin");
	const job = await hiring.createJob();
	await clearMail();
	const dialog = await askOnePerson(page, job, employee.first_name);
	await expect(dialog.send).toHaveText("Send to 1 person");
	await dialog.send.click();
	await expect(dialog.root).toBeHidden();

	const mail = await waitForMail({ to: email, subject: `Know someone for ${job.job_title}?` });
	expect(mail.Text).toContain(`=${employee.name}`);
	await expect
		.poll(() =>
			api.getCount("Comment", [
				["reference_doctype", "=", "Job Opening"],
				["reference_name", "=", job.name],
				["content", "like", "Asked 1 people for referrals"],
			])
		)
		.toBe(1);
}

/** The role cannot create an Employee, and the referral picker offers only employees the role can read. */
export async function employeeRightsCase({ page, hiring, api }) {
	const refused = await api.callApi("/api/resource/Employee", {
		method: "POST",
		data: { first_name: uniqueName("Nobody") },
	});
	expect(refused.ok).toBe(false);
	expect(refused.status).toBe(403);

	const readable = await api
		.getDocList("Employee", [], { fields: ["name"], limit: 1 })
		.then((rows) => rows.length)
		.catch(() => 0);
	const job = await hiring.createJob();
	const jobPage = new JobEditPage(page);
	await jobPage.goto(job.name);
	await new AddCandidateMenu(page).choose("Ask the team for referrals");
	const dialog = new ReferralDialog(page);
	await dialog.employees.getByRole("button", { name: "Add employees" }).click();
	const options = page.getByRole("listbox").getByRole("option");
	// A role that cannot read any Employee is offered none.
	await expect.poll(async () => (await options.count()) > 0).toBe(readable > 0);
}
