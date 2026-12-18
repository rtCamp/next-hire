const { test } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import {
	closedPlanAndLink,
	listFitsAt1440,
	planFieldsMatchDesk,
	teamCardMatchesDesk,
	teamNamesTellApart,
} from "../../helpers/jobViewDataPlan";

test.describe("HR Manager: Job page Hiring plan", () => {
	test.beforeEach(async () => {
		await allure.story("Job page");
	});

	test("JP-08, JP-132: Hiring plan: Openings and dates, Role and budget", planFieldsMatchDesk);

	test("JP-10: Hiring team card matches Desk", teamCardMatchesDesk);

	test("JP-20, JP-71: Hiring team names can be told apart", teamNamesTellApart);

	test("JP-33: Closed job's Hiring plan and the Staffing plan link", closedPlanAndLink);

	test("JP-19: Candidates list fits at MacBook laptop size (1440 x 900)", listFitsAt1440);
});
