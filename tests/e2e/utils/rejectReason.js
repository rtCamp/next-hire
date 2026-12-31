import { expect } from "@playwright/test";

/**
 * The Reason picker of a Reject dialog. The app shows it as a button that starts with the Default
 * rejection reason of Next Hire Settings (it was an empty combobox).
 *
 * @param {import('@playwright/test').Locator} dialog
 */
export const reasonPicker = (dialog) =>
	dialog
		.getByRole("combobox", { name: "Reason" })
		.or(dialog.getByRole("button", { name: /^Reason/ }));

/**
 * Opens the picker and chooses `reason`.
 *
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').Locator} dialog
 * @param {string} reason
 */
export const chooseReason = async (page, dialog, reason) => {
	await reasonPicker(dialog).click();
	await page.getByRole("option", { name: reason, exact: true }).click();
};

/**
 * What the Reject dialog asks for at the start. With a Default rejection reason set in Next Hire Settings,
 * the dialog starts with it and Reject only is on. With none, both buttons are off until a reason is picked.
 * A role that cannot read the setting skips the check.
 */
export const expectReasonRule = async (dialog, api, applicant) => {
	const settings = await api
		.getDocument("Next Hire Settings", "Next Hire Settings")
		.catch(() => null);
	// A role that cannot read the Settings asks the app's own call, which sends the default reason.
	const options =
		!settings && applicant
			? await api
					.callMethod(
						"next_hire.api.candidates.get_rejection_options",
						{ name: applicant },
						{ v2: true, httpMethod: "GET" }
					)
					.catch(() => null)
			: null;
	if (!settings && !options) return;
	const defaultReason = settings ? settings.default_rejection_reason : options.default_reason;
	const buttons = [
		dialog.getByRole("button", { name: "Reject only", exact: true }),
		dialog.getByRole("button", { name: /^Reject and email/ }),
	];
	if (defaultReason) {
		await expect(reasonPicker(dialog)).toContainText(defaultReason);
		for (const button of buttons) await expect(button).toBeEnabled();
		return;
	}
	for (const button of buttons) await expect(button).toBeDisabled();
	await expect(dialog.getByText("Pick a reason to see the email.")).toBeVisible();
};
