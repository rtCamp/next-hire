const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { SetupPage } from "../../pageObjects/setupPage";
import {
	appointmentInstalled,
	deskRights,
	seedRecord,
	setupPage,
	withoutAborts,
} from "../../helpers/setupData";
import { gates } from "../../utils/gates";
import { uniqueName } from "../../utils/names";
import { trackRequests } from "../../utils/requests";

// One smoke test per Setup page, as the HR Manager: open the list, add a record in the UI,
// see it in the list, search for it, edit it and delete it. The record is tracked before
// the UI makes it, so it is deleted even when a step fails.
// What each entry changes in the edit step, and how the reopened record shows it.
const EDITS = {
	skill: {
		id: "SM-11",
		value: "E2E smoke edit",
		edit: (dialog, value) => dialog.textbox(/^Description/).fill(value),
		check: (dialog, value) => expect(dialog.textbox(/^Description/)).toHaveValue(value),
	},
	"interview-type": {
		id: "SM-13",
		value: "E2E smoke edit",
		// The Expected Skillset rows have a Description box too. The form's own comes after the tables.
		edit: (dialog, value) =>
			dialog
				.textbox(/^Description/)
				.last()
				.fill(value),
		check: (dialog, value) => expect(dialog.textbox(/^Description/).last()).toHaveValue(value),
	},
	"interview-question": {
		id: "SM-14",
		value: "E2E smoke hint",
		edit: (dialog, value) => dialog.editor("Hints").fill(value),
		check: (dialog, value) => expect(dialog.editor("Hints")).toContainText(value),
	},
	"pipeline-template": {
		id: "SM-15",
		value: "E2E smoke edit",
		edit: (dialog, value) => dialog.textbox(/^Description/).fill(value),
		check: (dialog, value) => expect(dialog.textbox(/^Description/)).toHaveValue(value),
	},
	"email-template": {
		id: "SM-16",
		value: "E2E smoke subject edited",
		edit: (dialog, value) => dialog.textbox(/^Subject \(required\)/).fill(value),
		check: (dialog, value) =>
			expect(dialog.textbox(/^Subject \(required\)/)).toHaveValue(value),
	},
	"rejection-reason": {
		id: "SM-17",
		value: 1,
		edit: (dialog) => dialog.checkbox("Talent pool").check(),
		check: (dialog) => expect(dialog.checkbox("Talent pool")).toBeChecked(),
	},
};

/** A pipeline template needs a stage. It is made first, so it is deleted last. */
const stageFor = async (seed, key) =>
	key === "pipeline-template"
		? (await seed.create("Interview Stage", { stage_name: uniqueName("Smoke Stage") })).name
		: undefined;

/** Adds a record in the UI. The dialog stays open on the saved record, so the title shows its name. */
const addInUi = async (setup, name, stage) => {
	await setup.newButton.click();
	await setup.dialog.waitForForm();
	await setup.dialog.create(setup.entity, name, { stage });
	await expect(setup.dialog.title).toHaveText(name);
	await setup.dialog.closeButton.click();
	await expect(setup.dialog.root).toBeHidden();
	// A reload shows the saved record in the list.
	await setup.goto();
};

/** Opens the record, asks to delete it, confirms, and waits until the dialog is gone. */
const deleteInUi = async (setup, name) => {
	await setup.openRow(name);
	await setup.dialog.deleteButton.click();
	await expect(setup.dialog.deleteQuestion(name)).toBeVisible();
	await setup.dialog.deleteButton.click();
	await expect(setup.dialog.root).toBeHidden();
};

test.describe("Smoke: Setup pages", () => {
	test.beforeEach(async () => {
		await allure.story("Smoke");
	});

	test(
		"SM-10: Branch: add, find, open and delete (the name is the only column)",
		{ tag: "@pr" },
		async ({ page, seed, api }) => {
			// Branch has one field, its name, so there is nothing to edit: the open record has Save off.
			const watcher = trackRequests(page);
			const setup = new SetupPage(page, setupPage("branch"));
			const name = uniqueName("Smoke Branch");
			seed.track("Branch", name);

			await setup.goto();
			await addInUi(setup, name);
			await expect(setup.row(name)).toBeVisible();

			await setup.search(name);
			await expect(setup.rowLinks).toHaveCount(1);
			await expect(setup.row(name)).toBeVisible();

			await setup.openRow(name);
			await expect(setup.dialog.textbox(setup.entity.nameLabel)).toHaveValue(name);
			await expect(setup.dialog.saveButton).toBeDisabled();
			await setup.dialog.closeButton.click();

			await deleteInUi(setup, name);
			await setup.goto();
			await expect(setup.row(name)).toHaveCount(0);
			expect(withoutAborts(watcher.failures)).toEqual([]);
		}
	);

	for (const [key, edit] of Object.entries(EDITS)) {
		const entity = setupPage(key);

		test(
			`${edit.id}: ${entity.doctype}: add, find, edit and delete (${entity.check})`,
			{ tag: "@pr" },
			async ({ page, seed, api }) => {
				const watcher = trackRequests(page);
				const setup = new SetupPage(page, entity);
				const name = uniqueName(`Smoke ${entity.doctype}`);
				const stage = await stageFor(seed, key);
				seed.track(entity.doctype, name);

				await setup.goto();
				await addInUi(setup, name, stage);
				await expect(setup.row(name)).toBeVisible();

				await setup.search(name);
				await expect(setup.rowLinks).toHaveCount(1);
				await expect(setup.row(name)).toBeVisible();

				await setup.openRow(name);
				await setup.dialog.edit(() => edit.edit(setup.dialog, edit.value));
				await setup.dialog.closeButton.click();
				await expect(setup.dialog.root).toBeHidden();

				// After a reload the record opens with the saved value.
				await setup.goto();
				await setup.search(name);
				await setup.openRow(name);
				await edit.check(setup.dialog, edit.value);
				await setup.dialog.closeButton.click();
				await expect(setup.dialog.root).toBeHidden();

				await deleteInUi(setup, name);
				await setup.goto();
				await expect(setup.row(name)).toHaveCount(0);
				expect(withoutAborts(watcher.failures)).toEqual([]);
			}
		);
	}

	test(
		"SM-12: Designation: find and open a record, with Save and Delete as Desk allows (the name)",
		{ tag: "@pr" },
		async ({ page, seed, api }) => {
			// The rights of a role on Designation differ by site (HR Manager can only read it on the
			// shared site), so the buttons are compared with Desk's answer. The record is made by
			// the Administrator, because the role may not create one.
			test.skip(!gates.admin.ok, gates.admin.why);
			const watcher = trackRequests(page);
			const setup = new SetupPage(page, setupPage("designation"));
			const rights = await deskRights(api, "Designation", ["create", "write", "delete"]);
			const { name } = await seedRecord(seed, "designation", "Smoke Designation", {
				role: "admin",
			});

			await setup.goto();
			await expect(setup.newButton).toHaveCount(Number(rights.create));
			await setup.search(name);
			await expect(setup.rowLinks).toHaveCount(1);
			await expect(setup.row(name)).toBeVisible();

			await setup.openRow(name);
			await expect(setup.dialog.textbox(setup.entity.nameLabel)).toHaveValue(name);
			await expect(setup.dialog.saveButton).toHaveCount(Number(rights.write));
			await expect(setup.dialog.deleteButton).toHaveCount(Number(rights.delete));
			expect(withoutAborts(watcher.failures)).toEqual([]);
		}
	);

	for (const [id, key] of [
		["SM-18", "appointment-group"],
		["SM-19", "appointment-availability"],
	]) {
		const entity = setupPage(key);

		test(
			`${id}: ${entity.doctype}: the list opens (${entity.check})`,
			{ tag: "@pr" },
			async ({ page, api }) => {
				// Both pages need a Google Calendar record to add one, so the smoke test only opens the list.
				test.skip(
					!(await appointmentInstalled(api)),
					"frappe_appointment is not installed"
				);
				const watcher = trackRequests(page);
				const setup = new SetupPage(page, entity);

				await setup.goto();
				await expect(setup.newButton).toBeVisible();
				await expect.poll(() => setup.total()).toBe(await api.getCount(entity.doctype));
				await watcher.settled();
				expect(withoutAborts(watcher.failures)).toEqual([]);
			}
		);
	}
});
