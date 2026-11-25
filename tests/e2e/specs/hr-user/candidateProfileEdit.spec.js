const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidatePage } from "../../pageObjects/candidatePage";
import {
	activityOf,
	candidateOf,
	documentsOf,
	seedCandidate,
	setFields,
	shortDateLabel,
} from "../../helpers/candidateProfileData";
import { credentialsFor } from "../../utils/roles";
import { uniqueName } from "../../utils/names";

const deskOf = (api, name) => api.getDocument("Job Applicant", name);
const API = "next_hire.api.candidate.";

test.describe("HR User: Candidate page, profile and edits", () => {
	/** @type {CandidatePage} */ let candidate;

	test.beforeEach(async ({ page }) => {
		await allure.story("Candidate");
		candidate = new CandidatePage(page);
	});

	test("C-41: Every data call of the Candidate page works for HR User and contact details show", async ({
		hiring,
		api,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		for (const method of ["get_candidate", "get_interviews", "get_documents"]) {
			const result = await api.callApi(`/api/v2/method/${API}${method}`, {
				params: { name: applicant.name },
			});
			expect(result.ok, `${method}: ${result.status}`).toBe(true);
		}
		for (const [method, params] of [
			["get_activity", { name: applicant.name, limit: 50 }],
			["get_emails", { name: applicant.name, limit: 20 }],
		]) {
			const result = await api.callApi(`/api/v2/method/${API}${method}`, { params });
			expect(result.ok, `${method}: ${result.status}`).toBe(true);
		}
		const data = await candidateOf(api, applicant.name);
		expect(data.can_email).toBe(true);
		await candidate.goto(applicant.name);
		await expect(candidate.field("Email")).toHaveValue(applicant.email_id);
		await expect(candidate.field("Phone")).toBeVisible();
		await expect(candidate.sendEmailButton).toBeVisible();
	});

	test("C-43: In-place edits as HR User: the phone saves and an invalid email is refused", async ({
		hiring,
		api,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		await candidate.goto(applicant.name);
		await candidate.edit("Phone", "9000000022");
		await expect
			.poll(async () => (await deskOf(api, applicant.name)).phone_number)
			.toBe("9000000022");
		await candidate.edit("Email", "notanemail");
		await expect(candidate.shell.toasts.getByText(/not a valid Email Address/)).toBeVisible();
		await expect(candidate.field("Email")).toHaveValue(applicant.email_id);
		expect((await deskOf(api, applicant.name)).email_id).toBe(applicant.email_id);
	});

	test("C-83: Current company saves and keeps an ampersand", async ({ hiring, api }) => {
		const { applicant } = await seedCandidate(hiring);
		await candidate.goto(applicant.name);
		const typed = `${uniqueName("HRU")} Company & Co`;
		await candidate.field("Current company").fill(typed);
		await candidate.field("Current company").press("Tab");
		// The value is saved, and after a reload it reads as typed
		await expect
			.poll(async () => (await deskOf(api, applicant.name)).custom_nh_current_company)
			.toMatch(/Company (&|&amp;) Co$/);
		await candidate.reload();
		await expect(candidate.field("Current company")).toHaveValue(typed);
	});

	test("C-118: Current company, Phone, Source and Owner save to the candidate and the owner is an assignment", async ({
		hiring,
		api,
		seed,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		const owner = await hiring.userOf("hr-manager");
		const ownerName = credentialsFor("hr-manager").name;
		await candidate.goto(applicant.name);

		const company = uniqueName("Corp");
		await candidate.edit("Current company", company);
		await candidate.edit("Phone", "9000000200");
		await candidate.pick("Source", "Website", /^Website Listing$/);
		await candidate.pick("Owner", ownerName, ownerName);

		await expect
			.poll(async () => {
				const desk = await deskOf(api, applicant.name);
				return [desk.custom_nh_current_company, desk.phone_number, desk.source];
			})
			.toEqual([company, "9000000200", "Website Listing"]);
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

	test("C-119: A phone with letters is refused and the old value comes back", async ({
		hiring,
		api,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		await candidate.goto(applicant.name);
		await candidate.edit("Phone", "abc");
		await expect(candidate.shell.toasts.getByText(/not a valid Phone Number/)).toBeVisible();
		await expect(candidate.field("Phone")).toHaveValue("");
		expect((await deskOf(api, applicant.name)).phone_number || "").toBe("");
	});

	test("C-121: A note with & and a tag shows as typed in Activity", async ({
		hiring,
		api,
		seed,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		await candidate.goto(applicant.name);
		const text = `${uniqueName("HRU note")}: Tom & Jerry <b>x</b>`;
		await candidate.addNote(text);
		await expect(candidate.noteBox).toHaveValue("");
		await candidate.openActivity("Notes");
		await expect(candidate.tabPanel.getByText(text, { exact: true })).toBeVisible();
		await expect(candidate.tabPanel.locator("b")).toHaveCount(0);
		expect(
			(await activityOf(api, applicant.name, ["note"])).items.map((item) => item.text)
		).toEqual([text]);
	});

	test("C-122: Two field edits in quick succession are both handled", async ({
		hiring,
		api,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		await candidate.goto(applicant.name);
		const company = uniqueName("Quick");
		// Type in Current company and go straight into Phone: no waiting between the two saves
		await candidate.field("Current company").fill(company);
		await candidate.field("Phone").click();
		await candidate.field("Phone").fill("abc");
		await candidate.field("Current company").click();

		await expect
			.poll(async () => (await deskOf(api, applicant.name)).custom_nh_current_company)
			.toBe(company);
		// At worst the phone is refused as invalid: never the "modified after you opened it" error
		await expect(candidate.shell.toasts.getByText(/not a valid Phone Number/)).toBeVisible();
		await expect(
			candidate.shell.toasts.getByText(/modified after you have opened it/)
		).toHaveCount(0);
		await expect(candidate.field("Phone")).toHaveValue("");
		expect((await deskOf(api, applicant.name)).phone_number || "").toBe("");
	});

	test("C-142: Expected salary and Salary currency follow Desk for HR User (hidden on this site), contact shows", async ({
		hiring,
		api,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		// Give the salary a value, so Desk's answer for HR User can be told from an empty field
		await setFields(api.as("hr-manager"), applicant.name, {
			lower_range: 111000,
			upper_range: 222000,
		});
		const data = await candidateOf(api, applicant.name);
		const desk = await deskOf(api, applicant.name);
		await candidate.goto(applicant.name);
		// access-control.md: the salary rows follow the permission level of the fields, as in Desk
		// (E2E guide part 12: HR User does not get them on this site)
		expect(data.can_see_salary).toBe(desk.lower_range === 111000);
		expect(data.lower_range ?? null).toBe(data.can_see_salary ? 111000 : null);
		await expect(candidate.cell("Expected salary")).toHaveCount(Number(data.can_see_salary));
		await expect(candidate.cell("Salary currency")).toHaveCount(Number(data.can_see_salary));
		await expect(candidate.field("Email")).toBeVisible();
		await expect(candidate.field("Phone")).toBeVisible();
	});

	test(
		"C-170: HR User: the page's rights follow Desk's rights on the doctypes it uses",
		{ tag: "@pr" },
		async ({ hiring, api }) => {
			const { applicant } = await seedCandidate(hiring);
			const rights = async (doctype, ptype, name) => {
				const result = await api.callApi("/api/method/frappe.client.has_permission", {
					params: { doctype, docname: name ?? "", perm_type: ptype },
				});
				return result.body?.message?.has_permission === true;
			};
			const data = await candidateOf(api, applicant.name);
			// Docs: HR User reads and edits candidates and reads the Stage Log and the Status Log
			expect(await rights("Job Applicant", "read", applicant.name)).toBe(true);
			expect(await rights("Job Applicant", "write", applicant.name)).toBe(true);
			expect(await rights("Job Applicant", "create")).toBe(true);
			for (const doctype of ["Stage Log", "Status Log"]) {
				expect(await rights(doctype, "read")).toBe(true);
			}
			// The page's flags equal Desk's answers
			expect(data.can_write).toBe(await rights("Job Applicant", "write", applicant.name));
			expect(data.can_email).toBe(await rights("Job Applicant", "email", applicant.name));
			expect(data.can_create_offer).toBe(
				data.can_write && (await rights("Job Offer", "create"))
			);
			expect((await documentsOf(api, applicant.name)).rows).toEqual([]);
		}
	);

	test("C-N57: HR User: a text that is too long is refused and the old value returns", async ({
		hiring,
		api,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		await candidate.goto(applicant.name);
		await candidate.edit("Current company", "C".repeat(400));
		await expect(candidate.shell.toasts.getByText(/.+/).first()).toBeVisible();
		await expect(candidate.field("Current company")).toHaveValue("");
		expect((await deskOf(api, applicant.name)).custom_nh_current_company || "").toBe("");
	});

	test("C-N58: HR User: a quick Tab from one field to the next saves both", async ({
		hiring,
		api,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		await candidate.goto(applicant.name);
		const title = uniqueName("Title");
		const company = uniqueName("Co");
		await candidate.field("Current title").fill(title);
		await candidate.field("Current title").press("Tab");
		await candidate.field("Current company").fill(company);
		await candidate.field("Current company").press("Tab");
		await expect
			.poll(async () => {
				const desk = await deskOf(api, applicant.name);
				return [desk.custom_nh_current_title, desk.custom_nh_current_company];
			})
			.toEqual([title, company]);
		await expect(
			candidate.shell.toasts.getByText(/modified after you have opened it/)
		).toHaveCount(0);
		await expect(candidate.cell("Applied")).toHaveText(
			shortDateLabel((await deskOf(api, applicant.name)).creation)
		);
	});
});
