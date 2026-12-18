const { test } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { noFailedRequestsCase } from "../../helpers/jobEditDataSkills";
import { noAddCandidateCase, readOnlyCase } from "../../helpers/jobEditDataExtra";

test.describe("Interviewer: Job page, edit side", () => {
	test.beforeEach(async () => {
		await allure.story("Job page");
	});

	test(
		"JP-111: Posting tab is read only for the Interviewer; ?edit= opens nothing",
		readOnlyCase
	);

	test("JP-130: Interviewer: the Job page stage counts load", noFailedRequestsCase);

	test(
		"JP-144: Interviewer: no Add candidate button, so the import dialog and the template cannot be opened",
		noAddCandidateCase
	);
});
