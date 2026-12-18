const { test } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { runAccessFlow } from "../../pageObjects/flowAccess";
import { ACCESS_ROUTES } from "../../helpers/flowData";
import { scaleTimeout } from "../../utils/timeouts";

test.describe("HR Manager: access flow", () => {
	test.beforeEach(async () => {
		await allure.story("Flows");
	});

	// The docs promise this role: every page (HR User and HR Manager see everything). The rest follows Desk's read permission.
	test("FL-15a: Access by role (HR Manager)", { tag: "@pr" }, async ({ page, api }) => {
		test.setTimeout(scaleTimeout(150000));
		await runAccessFlow({
			page,
			api,
			must: ACCESS_ROUTES.map((route) => route.label),
			step: test.step,
		});
	});
});
