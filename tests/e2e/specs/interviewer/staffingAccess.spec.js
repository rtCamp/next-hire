const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { StaffingPage } from "../../pageObjects/staffingPage";
import { tabThrough } from "../../pageObjects/staffingChecks";
import {
	createDesignation,
	createPlan,
	deskCan,
	formRights,
	plansNamed,
} from "../../helpers/staffingData";
import { uniqueName } from "../../utils/names";

/** The index of the first label that starts with each text, in the order given. */
const positions = (labels, texts) =>
	texts.map((text) => labels.findIndex((label) => label.startsWith(text)));
const increasing = (numbers) => numbers.every((n, i) => n >= 0 && (i === 0 || n > numbers[i - 1]));

test.describe("Interviewer: Staffing plans, what the role may do", () => {
	/** @type {StaffingPage} */ let staffing;

	test.beforeEach(async ({ page }) => {
		// The shared site is slow under many runs: three times the time.
		test.slow();
		await allure.story("Staffing plans");
		staffing = new StaffingPage(page);
	});

	test("SP-43: A draft plan: the page offers the Interviewer only what the role may do", async ({
		api,
		seed,
		hiring,
	}) => {
		const plan = await createPlan({ seed, hiring, api });
		const form = await formRights(api, plan.name);
		// Reads and may be allowed to write (Q-C9); never submits, cancels or deletes.
		expect(form).toMatchObject({ delete: false, submit: false, cancel: false, docstatus: 0 });
		expect(form.write).toBe(await deskCan(api, "write", plan.name));

		await staffing.goto(`?q=${encodeURIComponent(plan.name)}`);
		await expect(staffing.newButton).toHaveCount(0);
		await staffing.openRow(plan.name);
		await expect(staffing.dialog.vacancies(1)).toBeEnabled({ enabled: form.write });
		await expect(staffing.dialog.deleteButton).toHaveCount(0);
		await expect(staffing.dialog.submitButton).toHaveCount(0);
		await expect(staffing.dialog.cancelPlanButton).toHaveCount(0);
	});

	test(
		"SP-N12: The server refuses a plan the Interviewer creates or deletes, and a form for a new plan",
		{ tag: "@pr" },
		async ({ api, seed, hiring }) => {
			const plan = await createPlan({ seed, hiring, api });
			const designation = await createDesignation({ seed, api });
			const name = uniqueName("Interviewer refused");
			const { company } = await hiring.masters();

			const created = await api.callApi("/api/method/frappe.client.insert", {
				method: "POST",
				data: {
					doc: {
						doctype: "Staffing Plan",
						__newname: name,
						company,
						from_date: plan.from_date,
						to_date: plan.to_date,
						staffing_details: [{ designation, vacancies: 1 }],
					},
				},
			});
			expect(created.status).toBe(403);
			expect(await plansNamed(api, name)).toEqual([]);

			const deleted = await api.callApi("/api/method/frappe.client.delete", {
				method: "POST",
				data: { doctype: "Staffing Plan", name: plan.name },
			});
			expect(deleted.status).toBe(403);
			expect(await api.getDocument("Staffing Plan", plan.name)).not.toBeNull();

			const form = await api.callApi(
				"/api/v2/method/next_hire.api.records.get_record_form",
				{
					params: { doctype: "Staffing Plan" },
				}
			);
			expect(form.status).toBe(403);
		}
	);

	test("SP-27: The whole page by keyboard for the Interviewer, with a visible focus", async ({
		page,
		api,
		seed,
		hiring,
	}) => {
		const plan = await createPlan({ seed, hiring, api });
		await staffing.goto(`?q=${encodeURIComponent(plan.name)}`);
		await expect(staffing.rowLinks).toHaveCount(1);

		const { stops, wrapped } = await tabThrough(page, { limit: 60 });
		const labels = stops.map((stop) => stop.label);
		const order = stops.map((stop) => stop.order);
		// Focus reaches the end and leaves it: no trap. There is no New button and no checkbox.
		expect(wrapped).toBe(true);
		expect(order).toEqual([...order].sort((a, b) => a - b));
		expect(new Set(order).size).toBe(order.length);
		expect(
			increasing(
				positions(labels, [
					"Refresh",
					"Search Staffing Plan",
					"All plans",
					"Filter",
					plan.name,
				])
			),
			labels.join(" | ")
		).toBe(true);
		expect(labels.some((label) => label.startsWith("New Staffing Plan"))).toBe(false);
		expect(labels.some((label) => label.startsWith("Select "))).toBe(false);
		// The sidebar's scroll area has no ring (B-NEW-SP1, SP-N06 of HR Manager): left out here.
		expect(
			stops
				.filter((stop) => !stop.ring && stop.label !== "scroll area")
				.map((stop) => stop.label)
		).toEqual([]);
	});
});
