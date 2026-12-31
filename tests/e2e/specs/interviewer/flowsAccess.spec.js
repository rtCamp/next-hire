const { test } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { runAccessFlow } from "../../pageObjects/flowAccess";
import { scaleTimeout } from "../../utils/timeouts";

test.describe("Interviewer: access flow", () => {
	test.beforeEach(async () => {
		await allure.story("Flows");
	});

	// The docs promise this role: Home and Calendar (stock HRMS Interviewer). The rest follows Desk's read permission.
	test("FL-15c: Access by role (Interviewer)", { tag: "@pr" }, async ({ page, api }) => {
		test.setTimeout(scaleTimeout(150000));
		await runAccessFlow({ page, api, must: ["Home", "Calendar"], step: test.step });
	});
});
