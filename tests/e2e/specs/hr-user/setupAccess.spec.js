const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { SetupPage } from "../../pageObjects/setupPage";
import {
	CORE_PAGES,
	SETUP_PAGES,
	deskFilterFields,
	deskOrder,
	deskRights,
	seedRecord,
	setupPage,
} from "../../helpers/setupData";
import { uniqueName } from "../../utils/names";

const pageOf = (page, key) => new SetupPage(page, setupPage(key));

test.describe("HR User: Setup, what the role may do", () => {
	test.beforeEach(async () => {
		await allure.story("Setup");
	});

	test(
		"SU-23, SU-55: New and the row checkboxes follow Desk's rights on each page",
		{ tag: "@readonly" },
		async ({ page, api }) => {
			test.slow();
			// The two Appointment pages only get the New check: the app reads their delete right
			// from the role list and Desk adds its own check for each record.
			for (const entity of CORE_PAGES) {
				const setup = new SetupPage(page, entity);
				const rights = await deskRights(api, entity.doctype);
				await setup.goto();
				await expect(setup.newButton, `${entity.doctype}: New`).toHaveCount(
					Number(rights.create)
				);
				await expect(setup.selectAll, `${entity.doctype}: Select all`).toHaveCount(
					Number(rights.delete)
				);
			}
			for (const entity of SETUP_PAGES.filter((entry) => !CORE_PAGES.includes(entry))) {
				const setup = new SetupPage(page, entity);
				const rights = await deskRights(api, entity.doctype, ["create"]);
				await setup.goto();
				await expect(setup.newButton, `${entity.doctype}: New`).toHaveCount(
					Number(rights.create)
				);
			}
		}
	);

	test("SU-25: Skill, Email Template and Pipeline Template open read only", async ({
		page,
		seed,
		api,
	}) => {
		// HR User may read these three but not change them (Desk's answer decides what shows).
		const keys = ["skill", "email-template", "pipeline-template"];
		for (const key of keys) {
			const setup = pageOf(page, key);
			const rights = await deskRights(api, setup.entity.doctype, ["write", "delete"]);
			const { name } = await seedRecord(seed, key, "Read only", { role: "hr-manager" });
			await setup.openByLink(name);
			await expect(setup.dialog.closeButton).toBeVisible();
			await expect(setup.dialog.saveButton, `${setup.entity.doctype}: Save`).toHaveCount(
				Number(rights.write)
			);
			await expect(setup.dialog.deleteButton, `${setup.entity.doctype}: Delete`).toHaveCount(
				Number(rights.delete)
			);
			// The first field of the form: its name, or the Subject for an Email Template.
			await expect(setup.dialog.root.getByRole("textbox").first()).toBeEnabled({
				enabled: rights.write,
			});
		}
	});

	test("SU-59: A Skill record opens read only from its row", async ({ page, seed, api }) => {
		const setup = pageOf(page, "skill");
		const rights = await deskRights(api, "Skill", ["write", "delete"]);
		const { name } = await seedRecord(seed, "skill", "Row read only", { role: "hr-manager" });
		await setup.goto(`?q=${encodeURIComponent(name)}`);
		await setup.openRow(name);

		await expect(setup.dialog.textbox(setup.entity.nameLabel)).toHaveValue(name);
		await expect(setup.dialog.saveButton).toHaveCount(Number(rights.write));
		await expect(setup.dialog.deleteButton).toHaveCount(Number(rights.delete));
		await expect(setup.dialog.closeButton).toBeVisible();
	});

	test(
		"SU-27: The Branch list at 375 width has no sideways scroll",
		{ tag: "@readonly" },
		async ({ page }) => {
			await page.setViewportSize({ width: 375, height: 812 });
			const setup = pageOf(page, "branch");
			await setup.goto();

			const widths = await page.evaluate(() => ({
				page: document.documentElement.scrollWidth,
				body: document.body.scrollWidth,
				window: window.innerWidth,
			}));
			expect(widths.page).toBeLessThanOrEqual(widths.window);
			expect(widths.body).toBeLessThanOrEqual(widths.window);
		}
	);

	test("SU-28: The Filter menu by hand on Branch, and the filter link", async ({
		page,
		seed,
		api,
	}) => {
		const setup = pageOf(page, "branch");
		const { name } = await seedRecord(seed, "branch", "Filter");
		await setup.goto();

		// The field list is Desk's list: the app's Name search, the standard fields and Branch.
		expect(await setup.filterFieldNames()).toEqual(await deskFilterFields(api, "Branch"));

		// A partial name finds nothing with Equals, the full name finds one. Counts are Desk's.
		await setup.addFilter("Branch", "Equals", name.slice(0, 12));
		await expect
			.poll(
				async () =>
					(await setup.total()) -
					(await api.getCount("Branch", [["branch", "=", name.slice(0, 12)]]))
			)
			.toBe(0);
		await page
			.getByRole("dialog", { name: "Filter" })
			.getByRole("textbox", { name: "Branch" })
			.fill(name);
		await expect(page).toHaveURL(/filters=/);
		await expect(setup.row(name)).toBeVisible();
		await expect
			.poll(
				async () =>
					(await setup.total()) - (await api.getCount("Branch", [["branch", "=", name]]))
			)
			.toBe(0);

		// The link keeps the filter, and Clear all filters brings the full list back.
		await setup.goto(
			`?filters=${encodeURIComponent(JSON.stringify([["branch", "=", name]]))}`
		);
		await expect(setup.row(name)).toBeVisible();
		await expect(setup.rowLinks).toHaveCount(1);
		await setup.filterButton.click();
		await page.getByRole("button", { name: "Clear all filters" }).first().click();
		await expect(page).not.toHaveURL(/filters=/);
		await expect
			.poll(async () => (await setup.total()) - (await api.getCount("Branch")))
			.toBe(0);
	});

	test(
		"SU-29: Sort on Designation, Interview Type, Branch and User Appointment Availability equals Desk",
		{ tag: "@readonly" },
		async ({ page, api }) => {
			test.slow();
			const sorts = [
				["designation", "name", "desc"],
				["interview-type", "name", "asc"],
				["branch", "creation", "asc"],
				["appointment-availability", "name", "desc"],
			];
			for (const [key, sort, order] of sorts) {
				const setup = pageOf(page, key);
				await setup.goto(`?sort=${sort}&order=${order}`);
				// The first five rows, as Desk orders them.
				await expect
					.poll(
						async () => {
							const desk = (
								await api.getDocList(setup.entity.doctype, [], {
									orderBy: deskOrder(sort, order),
									limit: 5,
								})
							).map((row) => row.name);
							const shown = (await setup.names()).slice(0, 5);
							return shown.join("\n") === desk.join("\n")
								? "same"
								: `page:\n${shown.join("\n")}\ndesk:\n${desk.join("\n")}`;
						},
						{ message: `${setup.entity.doctype}: ${sort} ${order}` }
					)
					.toBe("same");
			}
		}
	);

	test(
		"SU-N20: A role without the right is refused by Desk and by the page",
		{ tag: "@pr" },
		async ({ page, api }) => {
			// HR User cannot create a Skill: the API answers 403, no Skill is saved, and the New button
			// is not there. Desk's own answer is checked first, so the expected values are fixed.
			const refused = uniqueName("Refused skill");
			const rights = await deskRights(api, "Skill", ["create"]);
			expect(rights.create).toBe(false);

			const result = await api.callApi("/api/resource/Skill", {
				method: "POST",
				data: { skill_name: refused },
			});
			expect(result.status).toBe(403);
			expect(await api.getCount("Skill", [["skill_name", "=", refused]])).toBe(0);

			const setup = pageOf(page, "skill");
			await setup.goto();
			await expect(setup.newButton).toHaveCount(0);
		}
	);
});
