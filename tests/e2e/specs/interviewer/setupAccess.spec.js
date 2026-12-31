const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { AppShell } from "../../pageObjects/appShell";
import { SetupPage } from "../../pageObjects/setupPage";
import {
	deskRights,
	existingValue,
	nameSearchCount,
	orderDiff,
	seedRecord,
	setupPage,
	splitByRead,
} from "../../helpers/setupData";
import { scaleTimeout } from "../../utils/timeouts";
import { uniqueName } from "../../utils/names";

const pageOf = (page, key) => new SetupPage(page, setupPage(key));

// One field per page that has empty values, so the Not filters have something to count.
const NOT_FIELDS = {
	skill: "description",
	designation: "description",
	"rejection-reason": "email_template",
};

// The three Not operators, with the filter Desk gets for the same row.
const NOT_OPERATORS = {
	"!=": (value) => ["!=", value],
	"not in": (value) => ["not in", [value]],
	"not like": (value) => ["not like", `%${value}%`],
};

/** Opens the list with a Not filter in the URL and compares its count with Desk's. */
const expectNotFilter = async (page, api, entry, operator) => {
	const setup = new SetupPage(page, entry);
	const field = NOT_FIELDS[entry.key];
	const value = await existingValue(api, entry.doctype, field);
	await setup.goto(`?filters=${encodeURIComponent(JSON.stringify([[field, operator, value]]))}`);
	await expect
		.poll(
			async () => {
				// Refresh each time: other runs on the shared site add records while this one reads.
				await setup.refreshButton.click();
				return (
					(await setup.total()) -
					(await api.getCount(entry.doctype, [
						[field, ...NOT_OPERATORS[operator](value)],
					]))
				);
			},
			{
				message: `${entry.doctype}: ${field} ${operator} ${value}`,
				timeout: scaleTimeout(15000),
			}
		)
		.toBe(0);
};

test.describe("Interviewer: Setup, which pages open", () => {
	test.beforeEach(async () => {
		await allure.story("Setup");
	});

	test(
		"SU-30, SU-58: The sidebar and the pages follow what Desk lets the Interviewer read",
		{ tag: ["@readonly", "@pr"] },
		async ({ page, api }) => {
			test.slow();
			const { read, refused } = await splitByRead(api);
			const shell = new AppShell(page);
			await shell.goto("/");
			await shell.waitForLoaded();

			// Only the pages the role can read are listed.
			await expect(shell.nav.locator('a[href^="/next-hire/setup/"]')).toHaveText(
				read.map((entry) => entry.doctype)
			);
			// A readable page opens, with New where Desk lets the role create.
			for (const entry of read) {
				const setup = new SetupPage(page, entry);
				const rights = await deskRights(api, entry.doctype, ["create"]);
				await setup.goto();
				await expect(setup.newButton, `${entry.doctype}: New`).toHaveCount(
					Number(rights.create)
				);
			}
			// A refused page says so, by address.
			for (const entry of refused) {
				await shell.goto(`/setup/${entry.path}`);
				await expect(
					page.getByRole("heading", { name: "You do not have access to this page" })
				).toBeVisible();
			}
		}
	);

	test(
		"SU-43: A Setup page the Interviewer cannot read shows No access with Go to Home, and Desk refuses",
		{ tag: "@readonly" },
		async ({ page, api }) => {
			const { refused } = await splitByRead(api);
			test.skip(!refused.length, "this site lets the Interviewer read every Setup page");
			const shell = new AppShell(page);

			for (const entry of refused) {
				await shell.goto(`/setup/${entry.path}`);
				await expect(
					page.getByRole("heading", { name: "You do not have access to this page" })
				).toBeVisible();
				await expect(page.getByRole("link", { name: "Go to Home" })).toBeVisible();
				await expect(page.getByRole("link", { name: /Open Desk/ })).toHaveCount(0);
				await expect(page.getByRole("button", { name: /Open Desk/ })).toHaveCount(0);
				// Desk refuses the same records.
				const list = await api.callApi(
					`/api/resource/${encodeURIComponent(entry.doctype)}`
				);
				expect(list.status, `${entry.doctype}: Desk`).toBe(403);
			}
			await page.getByRole("link", { name: "Go to Home" }).click();
			await expect(page).toHaveURL(/\/next-hire\/?$/);
		}
	);

	test("SU-N40: A link to a record on a page the role cannot read opens no dialog", async ({
		page,
		api,
	}) => {
		const { refused } = await splitByRead(api);
		test.skip(!refused.length, "this site lets the Interviewer read every Setup page");
		const shell = new AppShell(page);
		await shell.goto(`/setup/${refused[0].path}?open=E2E%20anything`);

		await expect(
			page.getByRole("heading", { name: "You do not have access to this page" })
		).toBeVisible();
		await expect(page.getByRole("dialog")).toHaveCount(0);
	});

	test("SU-32: Skill: search equals Desk, create works and there is no Delete", async ({
		page,
		seed,
		api,
	}) => {
		const setup = pageOf(page, "skill");
		const rights = await deskRights(api, "Skill", ["create", "delete"]);
		const name = uniqueName("Interviewer Skill");
		seed.track("Skill", name, "interviewer");
		await setup.goto();
		await expect(setup.newButton).toHaveCount(Number(rights.create));

		await setup.openNew();
		await setup.dialog.textbox(setup.entity.nameLabel).fill(name);
		await setup.dialog.createButton.click();
		await expect(setup.dialog.title).toHaveText(name);
		await expect
			.poll(() => api.getDocument("Skill", name))
			.toMatchObject({ skill_name: name });
		await expect(setup.dialog.deleteButton).toHaveCount(Number(rights.delete));
		await setup.dialog.closeButton.click();

		await setup.search(name);
		await expect(setup.row(name)).toBeVisible();
		await expect
			.poll(async () => (await setup.total()) - (await nameSearchCount(api, "Skill", name)))
			.toBe(0);
		await expect(setup.selectAll).toHaveCount(Number(rights.delete));
	});

	test(
		"SU-40: Counts, order, search and Not Equals filters equal Desk on the pages the Interviewer reads",
		{ tag: "@readonly" },
		async ({ page, api }) => {
			test.slow();
			const { read } = await splitByRead(api);
			for (const entry of read) {
				const setup = new SetupPage(page, entry);
				await setup.goto();
				await expect
					.poll(
						async () => (await setup.total()) - (await api.getCount(entry.doctype)),
						{
							message: `${entry.doctype}: count`,
							timeout: scaleTimeout(15000),
						}
					)
					.toBe(0);
				await expect
					.poll(() => orderDiff(setup, api, "modified", "desc"), {
						message: `${entry.doctype}: order`,
						timeout: scaleTimeout(15000),
					})
					.toBe("same");
				await setup.search("QA");
				await expect
					.poll(
						async () =>
							(await setup.total()) -
							(await nameSearchCount(api, entry.doctype, "QA")),
						{ message: `${entry.doctype}: search`, timeout: scaleTimeout(15000) }
					)
					.toBe(0);
			}

			// Not Equals keeps the rows where the field is empty, as Desk does (BS-03).
			const skills = read.find((item) => item.key === "skill");
			await expectNotFilter(page, api, skills, "!=");
		}
	);

	test(
		"SU-N41: Not Equals, Not In and Not Like keep the empty rows as Desk does",
		{ tag: "@readonly" },
		async ({ page, api }) => {
			test.slow();
			const { read } = await splitByRead(api);
			const pages = read.filter((item) => NOT_FIELDS[item.key]);
			for (const entry of pages) {
				for (const operator of Object.keys(NOT_OPERATORS)) {
					await expectNotFilter(page, api, entry, operator);
				}
			}
		}
	);

	test("SU-46: A Setup record the Interviewer may only read is read only", async ({
		page,
		seed,
		api,
	}) => {
		const setup = pageOf(page, "rejection-reason");
		const rights = await deskRights(api, "Rejection Reason", ["create", "write", "delete"]);
		const { name } = await seedRecord(seed, "rejection-reason", "Read only", {
			role: "hr-manager",
		});
		await setup.goto(`?q=${encodeURIComponent(name)}`);
		await expect(setup.newButton).toHaveCount(Number(rights.create));
		await setup.openRow(name);

		await expect(setup.dialog.saveButton).toHaveCount(Number(rights.write));
		await expect(setup.dialog.deleteButton).toHaveCount(Number(rights.delete));
		await expect(setup.dialog.textbox(setup.entity.nameLabel)).toBeEnabled({
			enabled: rights.write,
		});
	});

	test("SU-66: Designation: a record opens read only for the Interviewer", async ({
		page,
		seed,
		api,
	}) => {
		const setup = pageOf(page, "designation");
		const rights = await deskRights(api, "Designation", ["create", "write", "delete"]);
		// HR User may create a Designation here, HR Manager may not.
		const { name } = await seedRecord(seed, "designation", "Read only", {
			role: "hr-user",
		});
		await setup.goto(`?q=${encodeURIComponent(name)}`);
		await expect(setup.newButton).toHaveCount(Number(rights.create));
		await expect(setup.selectAll).toHaveCount(Number(rights.delete));
		await setup.openRow(name);

		await expect(setup.dialog.saveButton).toHaveCount(Number(rights.write));
		await expect(setup.dialog.deleteButton).toHaveCount(Number(rights.delete));
		await expect(setup.dialog.closeButton).toBeVisible();
	});
});
