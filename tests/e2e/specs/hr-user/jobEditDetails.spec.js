const { test } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import {
	careersLinkCase,
	cleanedHtmlCase,
	editTabsCase,
	postingCase,
	richTextCase,
	selectOptionsCase,
	tabLinksCase,
} from "../../helpers/jobEditDataPosting";
import {
	assignmentCase,
	detailsCase,
	duplicateTitleCase,
	editButtonCase,
	escapeAsksCase,
	oldAddressCase,
	renameCase,
} from "../../helpers/jobEditDataDetails";

test.describe("HR User: Job page, Edit job", () => {
	test.beforeEach(async () => {
		await allure.story("Job page");
	});

	test("JP-36: Edit button and the job form for HR User", editButtonCase);

	test("JP-37: A duplicate title is refused", duplicateTitleCase);

	test("JP-55: Edit job asks before it throws changes away when Escape is used", escapeAsksCase);

	test("JP-38, JP-102: A title change keeps the job reachable", renameCase);

	test("JP-104: Old job address after a rename opens the renamed job", oldAddressCase);

	test("JP-46: Edit job: Assignment tab, link check and days", assignmentCase);

	test("JP-47: Edit job Details: job type, Closes On, hiring manager", detailsCase);

	test("JP-48: Edit job Description and Benefits show on the Posting tab", async ({
		page,
		hiring,
		api,
	}) => {
		await richTextCase({ page, hiring, api });
		await cleanedHtmlCase({ page, hiring, api });
	});

	test("JP-49: Edit job Application form: a Select question needs an option", selectOptionsCase);

	test("JP-82: Edit job: tabs and what each shows", editTabsCase);

	test("JP-61: Tabs keep their place in the URL; ?edit=stages", tabLinksCase);

	test("JP-64: Posting tab (HR User)", postingCase);

	test("JP-94: Posting tab and the Careers page link", careersLinkCase);
});
