const { test } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import {
	blankTitleCase,
	closedJobApiCase,
	failedSaveCase,
	missingJobCase,
} from "../../helpers/jobEditDataNegative";

test.describe("HR User: Job page, negative and edge cases", () => {
	test.beforeEach(async () => {
		await allure.story("Job page");
	});

	test("JP-N71: Edit job: a blank title cannot be saved (HR User)", blankTitleCase);

	test(
		"JP-N72: Edit job: a failed save shows an error and keeps the change (HR User)",
		failedSaveCase
	);

	test(
		"JP-N73: A job address that does not exist shows the message and no job buttons (HR User)",
		missingJobCase
	);

	test("JP-N74: Add candidate: a Closed job is refused by the API (HR User)", closedJobApiCase);
});
