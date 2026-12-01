const { test } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import {
	addCandidateCase,
	campaignCase,
	stageEmailsLabelCase,
	talentPoolCase,
} from "../../helpers/jobEditDataAdd";
import { poolCountsCase, referralMenuCase } from "../../helpers/jobEditDataExtra";
import {
	importCase,
	importXlsxCase,
	allDuplicatesCase,
	overLimitCase,
	resumesCase,
	templateCase,
	matchScoreCase,
	textResumeCase,
} from "../../helpers/jobEditDataImport";

test.describe("HR Manager: Job page, Add candidate", () => {
	test.beforeEach(async () => {
		await allure.story("Job page");
	});

	test(
		"JP-15: Add candidate: menu, a valid add, an invalid email and a duplicate",
		{ tag: "@pr" },
		addCandidateCase
	);

	test("JP-99, JP-100: Add candidate checkbox has no doubled word", stageEmailsLabelCase);

	test("JP-110: Add candidate with Source Campaign", campaignCase);

	test("JP-35: Edit buttons, Ask the team for referrals", referralMenuCase);

	test("JP-29: Add from talent pool", talentPoolCase);

	test("JP-118: Talent pool counts equal Desk and Add 1 works", async ({
		page,
		hiring,
		api,
		seed,
	}) => {
		await poolCountsCase({ page, hiring, api });
		await talentPoolCase({ page, hiring, api, seed });
	});

	test("JP-27: Upload resumes", textResumeCase);

	test("JP-119: Upload a DOCX and a PDF resume", resumesCase);

	test("JP-120: Match score above 0% follows the skills", matchScoreCase);

	test("JP-28: Import from spreadsheet", { tag: "@pr" }, importCase);

	test("JP-121: Import from spreadsheet: columns, review and row errors", importXlsxCase);

	test("JP-122: Import from spreadsheet: more than 500 rows is refused", overLimitCase);

	test("JP-142: Import from spreadsheet: 500 rows that are all duplicates", allDuplicatesCase);

	test("JP-143: Import from spreadsheet: the template file", templateCase);
});
