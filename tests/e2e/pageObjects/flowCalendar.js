import { expect } from "@playwright/test";
import { FlowShell } from "./flowShell";

/** The Calendar: day view, the Schedule interview panel, the event panel, Reschedule and Cancel. */
export class FlowCalendar {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.shell = new FlowShell(page);

		this.grid = page.getByRole("region", { name: "Calendar", exact: true });
		this.schedulePanel = page.getByRole("complementary", { name: "Schedule interview" });
		this.eventPanel = page.getByRole("complementary", { name: "Interview details" });
		this.rescheduleDialog = page.getByRole("dialog", { name: "Reschedule interview" });
		this.cancelDialog = page.getByRole("dialog", { name: "Cancel interview" });
	}

	/** Day view of a date (YYYY-MM-DD), with an event open when given. */
	async openDay(date, event) {
		await this.shell.goto(`/calendar?view=day&date=${date}${event ? `&event=${event}` : ""}`);
		await expect(this.page.getByRole("radio", { name: "Day" })).toBeChecked();
		await this.shell.waitForLoaded();
	}

	/** The event button of a candidate in the grid: "<candidate> <time range> · <type>". */
	event(candidateName) {
		return this.grid.getByRole("button", {
			name: new RegExp(`^${escapeRegExp(candidateName)} `),
		});
	}

	/** Opens the Schedule interview panel for a candidate (the Candidate page's link does the same). */
	async openSchedule(applicant) {
		await this.shell.goto(`/calendar?new=1&applicant=${applicant}`);
		await expect(this.schedulePanel).toBeVisible();
		await this.shell.waitForLoaded();
	}

	/** Schedule panel: the day button of a date. The button reads "Wed 18 19 free". */
	dayButton(weekday, day) {
		return this.schedulePanel.getByRole("button", { name: new RegExp(`^${weekday} ${day} `) });
	}

	get scheduleButton() {
		return this.schedulePanel.getByRole("button", { name: "Schedule", exact: true });
	}

	/** Free time buttons of a panel or dialog: "11:00 AM – 12:00 PM" (+ "Everyone free" in the dialog). */
	timeButtons(container) {
		return container.getByRole("button", {
			name: /^\d{1,2}:\d{2} [AP]M – \d{1,2}:\d{2} [AP]M/,
		});
	}

	/** Adds an interviewer by their full name through the "Add interviewer" picker. */
	async addInterviewer(fullName) {
		const added = this.schedulePanel.getByText(fullName, { exact: true });
		// A pick that starts while the panel is still redrawing is lost, so the whole pick is made again
		// until the person shows in the panel.
		await expect(async () => {
			if (await added.isVisible()) return;
			await this.page.keyboard.press("Escape");
			await this.schedulePanel.getByRole("button", { name: "Add interviewer" }).click();
			await this.page.keyboard.type(fullName.split(" ").slice(-2).join(" "));
			const option = this.page
				.getByRole("option", { name: new RegExp(escapeRegExp(fullName)) })
				.first();
			await expect(option).toBeVisible({ timeout: 5000 });
			// The keyboard, not a click: a toast can sit over the list and take the click.
			await this.page.keyboard.press("Enter");
			await expect(added).toBeVisible({ timeout: 5000 });
		}).toPass({ timeout: 45000 });
	}

	/** The undo button of a toast. */
	get undoButton() {
		return this.shell.toasts.getByRole("button", { name: "Undo" });
	}
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
