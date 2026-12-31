const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidatePage } from "../../pageObjects/candidatePage";
import { candidateOf, seedCandidate } from "../../helpers/candidateProfileData";

test.describe("HR Manager: Candidate page, rights", () => {
	test.beforeEach(async () => {
		await allure.story("Candidate");
	});

	test("C-171: HR Manager: the page's rights follow Desk's rights on the doctypes it uses", async ({
		hiring,
		api,
		page,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		const rights = async (doctype, ptype, name) => {
			const result = await api.callApi("/api/method/frappe.client.has_permission", {
				params: { doctype, docname: name ?? "", perm_type: ptype },
			});
			return result.body?.message?.has_permission === true;
		};
		const data = await candidateOf(api, applicant.name);
		// Docs: HR Manager reads, edits and creates candidates, and reads the Stage Log and the Status Log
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
		// ... and so do the buttons
		const candidate = new CandidatePage(page);
		await candidate.goto(applicant.name);
		await expect(candidate.rejectButton).toHaveCount(Number(data.can_write));
		await expect(candidate.sendEmailButton).toHaveCount(Number(data.can_email));
		await expect(candidate.scheduleLink).toHaveCount(1);
	});
});
