import { CandidateEvaluationPage } from "./candidateEvaluationPage";

/** The Calendar's Schedule interview panel, as the Candidate page's Schedule interview opens it. */
export class CandidateInterviewSchedule extends CandidateEvaluationPage {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		super(page);
		this.panel = page.getByRole("complementary", { name: "Schedule interview" });
		this.dayButtons = this.panel.getByRole("button", {
			name: /^(Today|[A-Z][a-z]{2}) \d+ \d+ free/,
		});
		this.allTimes = this.panel.getByRole("button", { name: "All times" });
		this.timeButtons = this.panel.getByRole("button", {
			name: /^\d{1,2}:\d{2} [AP]M – \d{1,2}:\d{2} [AP]M$/,
		});
		this.addInterviewer = this.panel.getByRole("button", { name: "Add interviewer" });
		this.schedule = this.panel.getByRole("button", { name: "Schedule", exact: true });
	}

	async ready() {
		await this.panel.waitFor();
		await this.shell.waitForLoaded();
	}

	async addPerson(name) {
		await this.addInterviewer.click();
		await this.page.keyboard.type(name);
		await this.page
			.getByRole("option", { name: new RegExp(name) })
			.first()
			.click();
		await this.panel.getByText(name, { exact: true }).waitFor();
	}

	/** The day that is picked, as "YYYY-MM-DD", read from the line "Wed, Nov 18, 2026 · pick a time". */
	async pickedDay() {
		const text = await this.panel
			.getByText(/^[A-Z][a-z]{2}, [A-Z][a-z]{2} \d+, \d{4}/)
			.first()
			.innerText();
		const [, month, day, year] = text.match(/, ([A-Z][a-z]{2}) (\d+), (\d{4})/);
		const index = [
			"Jan",
			"Feb",
			"Mar",
			"Apr",
			"May",
			"Jun",
			"Jul",
			"Aug",
			"Sep",
			"Oct",
			"Nov",
			"Dec",
		].indexOf(month);
		return `${year}-${String(index + 1).padStart(2, "0")}-${day.padStart(2, "0")}`;
	}
}

/** "9:00 AM – 10:00 AM" to the 24 hour "HH:MM:SS" pair Desk holds. */
export const clockPair = (label) => {
	const to24 = (part) => {
		const [, hours, minutes, suffix] = part.match(/(\d+):(\d+) ([AP]M)/);
		const hour = (Number(hours) % 12) + (suffix === "PM" ? 12 : 0);
		return `${String(hour).padStart(2, "0")}:${minutes}:00`;
	};
	const [from, to] = label.split(" – ");
	return { from: to24(from), to: to24(to) };
};
