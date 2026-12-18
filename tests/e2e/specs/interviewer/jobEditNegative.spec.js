const { test } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { missingJobCase } from "../../helpers/jobEditDataNegative";

test.describe("Interviewer: Job page, negative and edge cases", () => {
	test.beforeEach(async () => {
		await allure.story("Job page");
	});

	test(
		"JP-N81: A job address that does not exist shows the message and no job buttons (Interviewer)",
		missingJobCase
	);
});
