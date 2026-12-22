const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { AppShell } from "../../pageObjects/appShell";
import { SettingsDialog } from "../../pageObjects/settingsDialog";
import {
	SETTINGS_FIELDS,
	funnelRows,
	OLD_OFFER_DAY,
	jobNewCount,
	offerExpiresIn,
	readSettings,
	restoreFunnel,
	restoreSettings,
	stageRowsOfDesk,
} from "../../helpers/settingsData";
import { gates } from "../../utils/gates";
import { uniqueName } from "../../utils/names";

// Every test here CHANGES the shared Settings, so it runs only on a throwaway site
// (E2E_THROWAWAY_SITE=1). Each one reads the original first and puts it back in a
// `finally`, through the API, then reads it again. None of them was run on the shared site.
const SAVE = "settings.save_settings";

const openSettings = async (page) => {
	const shell = new AppShell(page);
	const settings = new SettingsDialog(page);
	await shell.goto("/");
	await shell.waitForLoaded();
	await settings.open();
	return { shell, settings };
};

test.describe("HR Manager: Settings, changes that are put back", () => {
	test.beforeEach(async () => {
		test.skip(!gates.throwaway.ok, gates.throwaway.why);
		await allure.story("Settings");
	});

	test("SET-09: General: New for 0, 50 and back to the original", async ({
		page,
		api,
		hiring,
	}) => {
		const original = await readSettings(api, ["fresh_days"]);
		const job = await hiring.createJob();
		await hiring.createApplicant({ job });
		const { settings } = await openSettings(page);

		try {
			// 0 turns New off.
			await settings.newFor.fill("0");
			await settings.saveAndWait("General", SAVE);
			expect((await readSettings(api, ["fresh_days"])).fresh_days).toBe(0);
			await expect.poll(() => jobNewCount(api, job)).toBe(0);

			// A big window counts the candidate we just made.
			await settings.newFor.fill("50");
			await settings.saveAndWait("General", SAVE);
			expect((await readSettings(api, ["fresh_days"])).fresh_days).toBe(50);
			await expect.poll(() => jobNewCount(api, job)).toBeGreaterThanOrEqual(1);

			// Back to the original, through the dialog.
			await settings.newFor.fill(String(original.fresh_days ?? ""));
			await settings.saveAndWait("General", SAVE);
			expect(await readSettings(api, ["fresh_days"])).toEqual(original);
		} finally {
			await restoreSettings(api, original);
		}
	});

	test("SET-10: Offers: Offer expiry empty, 1 and back to the original", async ({
		page,
		api,
		hiring,
	}) => {
		const original = await readSettings(api, ["offer_expiry_days"]);
		const applicant = await hiring.createApplicant({ job: await hiring.createJob() });
		const offer = await hiring.createOffer({ applicant, day: OLD_OFFER_DAY });
		const { settings } = await openSettings(page);
		await settings.openTab("Offers");

		try {
			// Empty: offers do not expire.
			await settings.offerExpiry.fill("");
			await settings.saveAndWait("Offers", SAVE);
			expect((await readSettings(api, ["offer_expiry_days"])).offer_expiry_days).toBeNull();
			await expect.poll(() => offerExpiresIn(api, offer)).toBeNull();

			// 1 day after the offer date, which was 300 days ago: 299 days over.
			await settings.offerExpiry.fill("1");
			await settings.saveAndWait("Offers", SAVE);
			await expect.poll(() => offerExpiresIn(api, offer)).toBe(OLD_OFFER_DAY + 1);

			await settings.offerExpiry.fill(String(original.offer_expiry_days ?? ""));
			await settings.saveAndWait("Offers", SAVE);
			expect(await readSettings(api, ["offer_expiry_days"])).toEqual(original);
		} finally {
			await restoreSettings(api, original);
		}
	});

	test("SET-12: Recruitment funnel: remove the last step, then add it back", async ({
		page,
		api,
	}) => {
		const original = await funnelRows(api);
		test.skip(!original.length, "needs a Recruitment Funnel step");
		const last = original[original.length - 1];
		const { settings } = await openSettings(page);
		await settings.openTab("Recruitment funnel");

		try {
			await settings.removeStep(last.step_name);
			await settings.saveAndWait("Recruitment funnel", "settings.save_funnel");
			expect(await funnelRows(api)).toEqual(original.slice(0, -1));

			await settings.addStep(
				last.step_name,
				last.stages.split(",").map((stage) => stage.trim())
			);
			await settings.saveAndWait("Recruitment funnel", "settings.save_funnel");
			expect(await funnelRows(api)).toEqual(original);
		} finally {
			await restoreFunnel(api, original);
		}
	});

	test("SET-13: All Settings values equal the originals after changing and restoring two of them", async ({
		page,
		api,
	}) => {
		const original = await readSettings(api);
		const stages = await stageRowsOfDesk(api);
		const { settings } = await openSettings(page);

		try {
			// Each tab saves its own fields.
			await settings.newFor.fill("3");
			await settings.saveAndWait("General", SAVE);
			await settings.openTab("Offers");
			await settings.offerExpiry.fill("30");
			await settings.saveAndWait("Offers", SAVE);
			const changed = await readSettings(api);
			expect(changed.fresh_days).toBe(3);
			expect(changed.offer_expiry_days).toBe(30);

			await settings.offerExpiry.fill(String(original.offer_expiry_days ?? ""));
			await settings.saveAndWait("Offers", SAVE);
			await settings.openTab("General");
			await settings.newFor.fill(String(original.fresh_days ?? ""));
			await settings.saveAndWait("General", SAVE);
			expect(await readSettings(api)).toEqual(original);
			expect(await stageRowsOfDesk(api)).toEqual(stages);
		} finally {
			await restoreSettings(api, original);
		}
	});

	test("SET-14: Hiring stages: add, a duplicate is refused, a description is saved, remove", async ({
		page,
		api,
		seed,
	}) => {
		const before = await stageRowsOfDesk(api);
		test.skip(!before.length, "needs one Interview Stage to repeat");
		const name = uniqueName("Temp Stage");
		seed.track("Interview Stage", name);
		const { settings } = await openSettings(page);
		await settings.openTab("Hiring stages");

		// A name that exists is refused and nothing is added.
		await settings.addStage(before[0].name);
		await expect(settings.shell.toasts).toContainText(/already exists|duplicate/i);
		expect(await stageRowsOfDesk(api)).toHaveLength(before.length);

		// A new stage is saved as typed, with its description.
		await settings
			.panel("Hiring stages")
			.getByRole("textbox", { name: "New stage name" })
			.fill(name);
		await settings
			.panel("Hiring stages")
			.getByRole("textbox", { name: "New stage description" })
			.fill("E2E description");
		await settings
			.panel("Hiring stages")
			.getByRole("button", { name: "Add", exact: true })
			.click();
		await expect
			.poll(async () => (await api.getDocument("Interview Stage", name))?.description)
			.toBe("E2E description");

		// The x removes it at once.
		await settings.deleteStageButton(name).click();
		await expect.poll(() => api.getDocument("Interview Stage", name)).toBeNull();
		expect(await stageRowsOfDesk(api)).toEqual(before);
	});

	test("SET-15: Match scoring: the AI switch needs a key, a job field is saved and put back", async ({
		page,
		api,
	}) => {
		const scoring = await api.callMethod(
			"next_hire.api.scoring.get_scoring",
			{},
			{ v2: true, httpMethod: "GET" }
		);
		const original = await api.getDocument("Next Hire Settings", "Next Hire Settings");
		const { settings } = await openSettings(page);
		await settings.openTab("Match scoring");
		const panel = settings.panel("Match scoring");
		const toggle = panel.getByRole("switch", { name: /^Score candidates with AI/ });

		try {
			// Turning AI on can be saved only when a key is saved. Cancel drops it.
			await toggle.click();
			await expect(settings.save("Match scoring")).toBeEnabled({
				enabled: scoring.has_api_key || Boolean(original.ai_match),
			});
			await settings.cancel("Match scoring").click();
			expect(Boolean(await toggle.isChecked())).toBe(Boolean(original.ai_match));

			// Take Description off the fields sent, save, read Desk, and add it back.
			await panel.getByRole("button", { name: "Stop sending Description" }).click();
			await settings.saveAndWait("Match scoring", "scoring.save_scoring");
			expect(
				(await api.getDocument("Next Hire Settings", "Next Hire Settings")).ai_job_fields
			).not.toContain("description");
			await panel.getByRole("button", { name: "Add a field" }).first().click();
			await page.getByRole("option", { name: "Description", exact: true }).first().click();
			await settings.saveAndWait("Match scoring", "scoring.save_scoring");
			expect(
				(await api.getDocument("Next Hire Settings", "Next Hire Settings")).ai_job_fields
			).toBe(original.ai_job_fields);
		} finally {
			await api.updateDocument("Next Hire Settings", "Next Hire Settings", {
				ai_job_fields: original.ai_job_fields,
				ai_match: original.ai_match,
			});
			const restored = await api.getDocument("Next Hire Settings", "Next Hire Settings");
			expect([restored.ai_job_fields, restored.ai_match]).toEqual([
				original.ai_job_fields,
				original.ai_match,
			]);
		}
	});

	test("SET-16: All Settings values equal the originals after a stage is added and removed", async ({
		page,
		api,
		seed,
	}) => {
		const original = await readSettings(api);
		const funnel = await funnelRows(api);
		const stages = await stageRowsOfDesk(api);
		const name = uniqueName("Round Trip Stage");
		seed.track("Interview Stage", name);
		const { settings } = await openSettings(page);
		await settings.openTab("Hiring stages");

		await settings.addStage(name, "E2E round trip");
		await expect.poll(() => api.getDocument("Interview Stage", name)).not.toBeNull();
		await settings.deleteStageButton(name).click();
		await expect.poll(() => api.getDocument("Interview Stage", name)).toBeNull();

		expect(await stageRowsOfDesk(api)).toEqual(stages);
		expect(await readSettings(api)).toEqual(original);
		expect(await funnelRows(api)).toEqual(funnel);
		expect(SETTINGS_FIELDS.length).toBeGreaterThan(0);
	});

	test("SET-28: Hiring stages: a stage that a job uses cannot be deleted, then it can", async ({
		page,
		api,
		seed,
		hiring,
	}) => {
		const masters = await hiring.masters();
		const name = uniqueName("Stage In Use");
		seed.track("Interview Stage", name);
		const { settings } = await openSettings(page);
		await settings.openTab("Hiring stages");
		await settings.addStage(name);
		await expect.poll(() => api.getDocument("Interview Stage", name)).not.toBeNull();
		const job = await hiring.createJob({ stages: [{ stage: name }] });

		// The tab says a stage in use cannot be deleted, and the delete is refused.
		await expect(settings.panel("Hiring stages")).toContainText(
			"A stage in use cannot be deleted"
		);
		await settings.deleteStageButton(name).click();
		await expect(settings.shell.toasts).toContainText(/linked|cannot/i);
		expect(await api.getDocument("Interview Stage", name)).not.toBeNull();

		// Take the stage off the job: now it goes.
		await api.updateDocument("Job Opening", job.name, {
			custom_nh_stages: [{ stage: masters.stages.applied }],
		});
		await settings.deleteStageButton(name).click();
		await expect.poll(() => api.getDocument("Interview Stage", name)).toBeNull();
	});
});
