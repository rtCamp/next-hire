const { test } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import {
	blankNameCase,
	blankTitleCase,
	closedJobApiCase,
	doubleAddCase,
	doubleSaveCase,
	emptyFileCase,
	failedSaveCase,
	failedStagesSaveCase,
	missingJobCase,
	noEmailColumnCase,
	poolNobodyCase,
	reopenEmptyCase,
	spacedEmailCase,
	wrongFileCase,
} from "../../helpers/jobEditDataNegative";

test.describe("HR Manager: Job page, negative and edge cases", () => {
	test.beforeEach(async () => {
		await allure.story("Job page");
	});

	test("JP-N56, JP-N71: Edit job: a blank title cannot be saved", blankTitleCase);

	test("JP-N57: Edit job: a double click on Save saves once", doubleSaveCase);

	test("JP-N58: Edit job: a failed save shows an error and keeps the change", failedSaveCase);

	test(
		"JP-N59: Edit stages: a failed save shows an error and keeps the dialog",
		failedStagesSaveCase
	);

	test(
		"JP-N60: A job address that does not exist shows the message and no job buttons",
		missingJobCase
	);

	test("JP-N61: Add candidate: a double click adds the person once", doubleAddCase);

	test("JP-N62: Add candidate: a blank name or a bad email keeps Add off", blankNameCase);

	test(
		"JP-N63: Add candidate: a Closed job is refused by the API",
		{ tag: "@pr" },
		closedJobApiCase
	);

	test("JP-N64: Add candidate: the dialog starts empty each time", reopenEmptyCase);

	test("JP-N65: Import from spreadsheet: an empty file is refused", emptyFileCase);

	test(
		"JP-N66: Import from spreadsheet: a file that is not a spreadsheet is refused",
		wrongFileCase
	);

	test("JP-N67: Import from spreadsheet: no Email column blocks the review", noEmailColumnCase);

	test("JP-N70: Add candidate: an email with a space inside keeps Add off", async ({
		page,
		hiring,
	}) => {
		test.fail(
			true,
			"B-NEW-JE2: Add candidate is enabled for an email with a space, such as 'two words@example.com'"
		);
		await spacedEmailCase({ page, hiring });
	});

	test("JP-N68: Add from talent pool: a search that matches nobody", poolNobodyCase);
});
