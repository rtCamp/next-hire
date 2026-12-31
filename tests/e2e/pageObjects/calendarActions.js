import { expect } from "@playwright/test";
import { escapeRegExp } from "../utils/stringUtils";
import { timeRangeText } from "../helpers/calendarData";

const answerOf = (page, method) =>
	page.waitForResponse((response) => response.url().includes(`calendar.${method}`));

/** The Reschedule and Cancel dialogs of the side panel, and the Undo toast they leave. */
export class CalendarActions {
	/** @param {import('./calendarPage').CalendarPage} cal */
	constructor(cal) {
		this.cal = cal;
		this.page = cal.page;
		this.dialog = cal.rescheduleDialog;
		this.undoButton = cal.shell.toasts.getByRole("button", { name: "Undo" });
		this.notifyBox = this.dialog.getByRole("checkbox", {
			name: "Email the new time to everyone",
		});
		this.saveButton = this.dialog.getByRole("button", {
			name: /^Reschedule( and notify| anyway)?$/,
		});
		this.reason = this.dialog.getByRole("combobox", { name: "Reason" });
		this.cancelReason = cal.cancelDialog.getByRole("textbox", { name: "Reason" });
		this.cancelConfirm = cal.cancelDialog.getByRole("button", { name: "Cancel interview" });
	}

	/** Opens an interview in the side panel (Day view of its date). */
	async open(made) {
		await this.cal.goto(`?view=day&date=${made.date}&event=${made.name}`);
		await expect(this.cal.panelHeading()).toHaveText(made.candidate);
	}

	async openReschedule() {
		await this.cal.panel.getByRole("button", { name: "Reschedule", exact: true }).click();
		await expect(this.dialog).toBeVisible();
	}

	/** A suggested time card of the Reschedule dialog, by its start and end ("14:00", "15:00"). */
	timeCard(from, to) {
		return this.dialog.getByRole("button", {
			name: new RegExp(`^${escapeRegExp(timeRangeText(from, to))}`),
		});
	}

	/** Picks a time, sets the email box and saves. Returns the answer of reschedule_interview. */
	async reschedule({ from, to, notify = false }) {
		await this.openReschedule();
		await this.timeCard(from, to).click();
		await this.notifyBox.setChecked(notify);
		const answered = answerOf(this.page, "reschedule_interview");
		await this.saveButton.click();
		return answered;
	}

	/** Clicks Undo on the toast and returns the answer of the call it makes. */
	async undo(method) {
		const answered = answerOf(this.page, method);
		await this.undoButton.click();
		return answered;
	}

	/** Picks an option of a custom select (a combobox button): opens it and clicks the option. */
	async choose(combobox, option) {
		await combobox.click();
		await this.page.getByRole("option", { name: option, exact: true }).click();
	}

	async openCancel() {
		await this.cal.panel.getByRole("button", { name: "More actions" }).click();
		await this.page.getByRole("menuitem", { name: "Cancel interview" }).click();
		await expect(this.cal.cancelDialog).toBeVisible();
	}

	/** Types a reason in the Cancel dialog and confirms. Returns the answer of cancel_interview. */
	async cancel(reason) {
		await this.cancelReason.fill(reason);
		const answered = answerOf(this.page, "cancel_interview");
		await this.cancelConfirm.click();
		return answered;
	}
}

/** The Schedule interview panel: the candidate, the stages, the day strip, the times and the panel. */
export class SchedulePanel {
	/** @param {import('./calendarPage').CalendarPage} cal */
	constructor(cal) {
		this.cal = cal;
		this.page = cal.page;
		this.root = cal.schedulePanel;
		this.scheduleButton = this.root.getByRole("button", { name: "Schedule", exact: true });
		this.allTimes = this.root.getByRole("button", { name: "All times" });
		this.freeOnly = this.root.getByRole("button", { name: "Free only" });
		this.addInterviewer = this.root.getByRole("button", { name: "Add interviewer" });
		// The line next to the buttons says what is still missing.
		this.missing = this.root.getByText(
			/^(Pick a candidate|Pick a time|Add an interviewer|Loading the candidate|Pick an interview)/
		);
	}

	/** Opens the panel for a candidate, on the week of `iso` when given. */
	async openFor(applicant, iso) {
		await this.cal.goto(`?new=1&applicant=${applicant}${iso ? `&date=${iso}` : ""}`);
		await expect(this.root).toBeVisible();
		await expect(
			this.root.getByRole("button", { name: /^E2E (Screening|Interview)$/ }).first()
		).toBeVisible();
		await this.cal.shell.waitForLoaded();
	}

	stage(name) {
		return this.root.getByRole("button", { name, exact: true });
	}

	/** A free time card by its start and end ("10:00", "11:00"). */
	time(from, to) {
		return this.root.getByRole("button", {
			name: new RegExp(`^${escapeRegExp(timeRangeText(from, to))}$`),
		});
	}

	/** Adds a person to the panel by name. */
	async add(name) {
		await this.addInterviewer.click();
		await this.page.keyboard.type(name);
		await this.page
			.getByRole("option", { name: new RegExp(escapeRegExp(name)) })
			.first()
			.click();
		await expect(this.root.getByRole("button", { name: `Remove ${name}` })).toBeVisible();
	}

	/** Clicks Schedule and returns the answer of schedule_interview. */
	async submit() {
		const answered = answerOf(this.page, "schedule_interview");
		await this.scheduleButton.click();
		return answered;
	}
}
