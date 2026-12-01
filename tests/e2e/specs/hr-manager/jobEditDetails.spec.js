const { test } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import {
	ampersandCase,
	cleanedHtmlCase,
	editLinksCase,
	specialCharactersCase,
} from "../../helpers/jobEditDataPosting";
import {
	assignmentCase,
	closesBeforePostedCase,
	detailsCase,
	duplicateTitleCase,
	editButtonCase,
	escapeAsksCase,
	oldAddressCase,
	renameCase,
} from "../../helpers/jobEditDataDetails";
import { darkModeCase } from "../../helpers/jobEditDataExtra";

test.describe("HR Manager: Job page, Edit job", () => {
	test.beforeEach(async () => {
		await allure.story("Job page");
	});

	test(
		"JP-96: Edit shows for HR Manager now that the role has write on Job Opening",
		editButtonCase
	);

	test("JP-127: Edit job: a duplicate title is refused and Escape asks to discard", async ({
		page,
		hiring,
		api,
	}) => {
		await duplicateTitleCase({ page, hiring, api });
		await escapeAsksCase({ page, hiring, api });
	});

	test("JP-101: Title edit: the page keeps working after the save", renameCase);

	test("JP-103, JP-123: The old job address opens the renamed job", oldAddressCase);

	test("JP-126, JP-46: Edit job: Assignment tab, link check and days", assignmentCase);

	test("JP-128: Edit job Details: job type, Closes On and hiring manager", detailsCase);

	test(
		"JP-129: Edit job: special characters in the summary and description are kept safe",
		specialCharactersCase
	);

	test("JP-138: Description HTML is cleaned when saved", { tag: "@pr" }, cleanedHtmlCase);

	test("JP-108, JP-135: Edit on the Description card and the ?edit= links", editLinksCase);

	test("JP-109: Hiring plan, Posting and the Edit dialog in dark mode", darkModeCase);

	test("JP-N51: Edit job: Closes On before the posted date is refused", closesBeforePostedCase);

	test("JP-N52: Summary: an ampersand shows as & on the Posting tab", ampersandCase);
});
