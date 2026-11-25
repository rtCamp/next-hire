const { test } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { gates } from "../../utils/gates";
import {
	chosenStageCase,
	stageEmailsLabelCase,
	sourceOwnerCase,
	talentPoolCase,
} from "../../helpers/jobEditDataAdd";
import {
	employeeRightsCase,
	referralFailureCase,
	referralMailCase,
} from "../../helpers/jobEditDataReferral";
import {
	importCase,
	import500Case,
	resumeFlagsCase,
	templateCase,
} from "../../helpers/jobEditDataImport";

test.describe("HR User: Job page, Add candidate", () => {
	test.beforeEach(async () => {
		await allure.story("Job page");
	});

	test("JP-45: Add candidate to a chosen stage updates the job at once", chosenStageCase);

	test(
		"JP-51, JP-92: Add candidate: source, owner, Save and add another, and a repeat email",
		sourceOwnerCase
	);

	test("JP-100: Add candidate checkbox has no doubled word (HR User)", stageEmailsLabelCase);

	test("JP-77: Add from talent pool (HR User)", talentPoolCase);

	test("JP-54: Upload resumes: PDF read, no email, duplicate and 10 MB limit", resumeFlagsCase);

	test("JP-76: Import from spreadsheet (HR User)", importCase);

	test(
		"JP-141: Import from spreadsheet: the template file, and importing it as it is (HR User)",
		templateCase
	);

	test("JP-140: Import from spreadsheet: a file of exactly 500 rows is accepted and imported (HR User)", async ({
		page,
		hiring,
		api,
		seed,
	}) => {
		// 500 inserts and their cleanup take minutes, so the test gets a long timeout.
		test.setTimeout(900000);
		await import500Case({ page, hiring, api, seed });
	});

	test(
		"JP-137: HR User cannot create an Employee, and the referral picker lists unreadable employees",
		employeeRightsCase
	);

	test("JP-42: Ask the team for referrals as HR User", async ({ page, hiring, api, seed }) => {
		test.skip(!gates.mail.ok, gates.mail.why);
		test.skip(!gates.admin.ok, gates.admin.why);
		await referralMailCase({ page, hiring, api, seed });
	});

	test(
		"JP-N75: Ask the team for referrals: a failed request shows an error and sends nothing",
		referralFailureCase
	);
});
