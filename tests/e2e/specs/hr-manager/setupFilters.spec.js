const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { SetupPage } from "../../pageObjects/setupPage";
import { CORE_PAGES, existingValue, setupPage } from "../../helpers/setupData";

const pageOf = (page, key) => new SetupPage(page, setupPage(key));

// One field per page that holds a value in some records and not in others.
const FIELDS = {
	branch: "branch",
	skill: "description",
	designation: "description",
	"interview-type": "description",
	"interview-question": "skill",
	"pipeline-template": "description",
	"email-template": "reference_doctype",
	"rejection-reason": "email_template",
};

// The operators of the Filter menu, with the filter Desk gets for the same row.
const OPERATORS = [
	["=", (value) => ["=", value]],
	["!=", (value) => ["!=", value]],
	["like", (value) => ["like", `%${value}%`]],
	["not like", (value) => ["not like", `%${value}%`]],
	["in", (value) => ["in", [value]]],
	["not in", (value) => ["not in", [value]]],
	["is", () => ["is", "set"]],
];

test.describe("HR Manager: Setup, the Filter menu", () => {
	test.beforeEach(async () => {
		await allure.story("Setup");
	});

	test(
		"SU-36: The Filter menu on the Setup lists: fields and operators equal Desk",
		{ tag: "@readonly" },
		async ({ page, api }) => {
			test.slow();
			// By hand on Interview Type: Description Not Equals a value that exists keeps the
			// records where it is empty, as Desk counts them (BJ-07, BS-03).
			const types = pageOf(page, "interview-type");
			const value = await existingValue(api, "Interview Type", "description");
			await types.goto();
			await types.addFilter("Description", "Not Equals", value);
			await expect
				.poll(
					async () =>
						(await types.total()) -
						(await api.getCount("Interview Type", [["description", "!=", value]]))
				)
				.toBe(0);

			// Every page, every operator: the app's exact count against Desk's count.
			for (const entry of CORE_PAGES) {
				const field = FIELDS[entry.key];
				const sample = await existingValue(api, entry.doctype, field);
				const counts = await Promise.all(
					OPERATORS.map(async ([operator, desk]) => {
						const row = [field, operator, operator === "is" ? "set" : sample];
						const app = await api.callMethod(
							"next_hire.api.records.get_records_count",
							{
								doctype: entry.doctype,
								conditions: JSON.stringify([row]),
								exact: 1,
							},
							{ v2: true, httpMethod: "GET" }
						);
						const deskCount = await api.getCount(entry.doctype, [
							[field, ...desk(sample)],
						]);
						return [`${entry.doctype} ${field} ${operator}`, app.count - deskCount];
					})
				);
				expect(Object.fromEntries(counts)).toEqual(
					Object.fromEntries(counts.map(([label]) => [label, 0]))
				);
			}
		}
	);

	test("SU-N60: A filter row without a value filters nothing", async ({ page, api }) => {
		const setup = pageOf(page, "interview-type");
		await setup.goto();
		const menu = await setup.openFilterMenu();
		await menu.getByRole("button", { name: "Add filter" }).click();
		await page.getByRole("option", { name: "Description", exact: true }).click();

		await expect(menu.getByRole("textbox", { name: "Description" })).toHaveValue("");
		await expect
			.poll(async () => (await setup.total()) - (await api.getCount("Interview Type")))
			.toBe(0);
	});
});
