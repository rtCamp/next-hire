import { expect } from "@playwright/test";
import { ACCESS_ROUTES } from "../helpers/flowData";
import { FlowShell } from "./flowShell";

/** Which doctypes this role may read, from Desk (the boot data of the app comes from the same permissions). */
const readable = async (api) => {
	const result = {};
	for (const doctype of new Set(ACCESS_ROUTES.map((route) => route.doctype).filter(Boolean))) {
		const { ok } = await api.callApi("/api/method/frappe.client.get_count", {
			params: { doctype },
		});
		result[doctype] = ok;
	}
	return result;
};

/**
 * The access flow of one role: the sidebar offers a page when the role reads its doctype
 * (docs/access-control.md, "Three levels of checks"), and the address of every page opens the page
 * or No access with a way home, never a blank page. `must` lists the pages the docs promise this role.
 * `step` is the spec's `test.step`.
 */
export const runAccessFlow = async ({ page, api, must, step }) => {
	const shell = new FlowShell(page);
	const can = await readable(api);
	const allowedRoutes = ACCESS_ROUTES.filter((route) => !route.doctype || can[route.doctype]);
	const deniedRoutes = ACCESS_ROUTES.filter((route) => route.doctype && !can[route.doctype]);
	const refusal = page.getByText("You do not have access to this page");

	await step("Sidebar offers exactly the pages the role can read", async () => {
		await shell.goto("/");
		await expect(page.getByRole("heading", { name: /^Hey / })).toBeVisible();
		await shell.waitForLoaded();
		// Open every collapsed group (Planning, Analytics, Setup) so all links are listed.
		const collapsed = shell.nav.getByRole("button", {
			name: /^(Planning|Analytics|Setup)$/,
			expanded: false,
		});
		for (const group of await collapsed.all()) await group.click();
		// The two appointment pages exist only when frappe_appointment is installed: not part of this check.
		const offered = (await shell.sidebarLinks())
			.map((text) => text.trim())
			.filter((text) => !/^(Appointment Group|User Appointment Availability)$/.test(text));
		expect(offered).toEqual(allowedRoutes.map((route) => route.label));
		for (const label of must) expect(offered).toContain(label);
	});

	for (const route of allowedRoutes) {
		await step(`${route.path} opens the page`, async () => {
			await shell.goto(route.path);
			await expect(shell.nav).toBeVisible();
			await expect(page.getByRole("heading").first()).toBeVisible();
			await expect(refusal).toHaveCount(0);
		});
	}

	for (const route of deniedRoutes) {
		await step(`${route.path} shows No access with a way home`, async () => {
			await shell.goto(route.path);
			await expect(refusal).toBeVisible();
			await expect(page.getByRole("link", { name: "Go to Home" })).toBeVisible();
		});
	}
};
