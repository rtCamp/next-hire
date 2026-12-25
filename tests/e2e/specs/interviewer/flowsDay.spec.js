const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { FlowCalendar } from "../../pageObjects/flowCalendar";
import { FlowCandidate } from "../../pageObjects/flowCandidate";
import { FlowHome } from "../../pageObjects/flowHome";
import { SLOW, widenHomeCards } from "../../helpers/flowData";
import { nowInZone, siteDate } from "../../utils/dateUtils";
import { scaleTimeout } from "../../utils/timeouts";
import { uniqueName } from "../../utils/names";

test.describe("Interviewer: working day flow", () => {
	test.beforeEach(async () => {
		await allure.story("Flows");
	});

	test("FL-14: The interviewer's working day", async ({ page, api, seed, hiring }) => {
		test.setTimeout(scaleTimeout(150000));
		const tz = await api.getSiteTimeZone();
		test.skip(nowInZone(tz).weekday === 0, "tomorrow is in next week on a Sunday");
		const home = new FlowHome(page);
		const calendar = new FlowCalendar(page);
		const candidate = new FlowCandidate(page);
		const m = await hiring.masters();
		const job = await hiring.createJob({ hiringManagers: ["hr-manager"] });
		const make = async (panel, day, hour) => {
			const applicant = await hiring.createApplicant({ job });
			await hiring.moveStage({ applicant, stage: m.stages.interview });
			const interview = await hiring.createInterview({ applicant, panel, day, hour });
			return { applicant, interview };
		};
		const held = await make(["interviewer"], -1, 10);
		const mine = await make(["interviewer"], 1, 11);
		const notMine = await make(["interviewer2"], 1, 14);
		const todo = await hiring.createTodo({
			assignee: "interviewer",
			description: uniqueName("Interviewer ToDo"),
		});
		const tomorrow = siteDate(tz, 1);

		await test.step("Home shows their own interviews, pending feedback, ToDos and time off", async () => {
			await widenHomeCards(page);
			// Tomorrow only: the week list is capped at 20 rows, and other tests add interviews to this week.
			await home.open(`?schedule=day&day=${tomorrow}`);
			await expect(home.scheduleLink(mine.applicant.applicant_name)).toBeVisible();
			await expect(home.scheduleLink(notMine.applicant.applicant_name)).toHaveCount(0);
			await expect(home.pendingRow(held.applicant.applicant_name)).toBeVisible();
			await expect(page.getByRole("button", { name: todo.description })).toBeVisible();
			await expect(
				page.getByRole("heading", { name: "Your time-off balances" })
			).toBeVisible();
		});

		await test.step("Home has no Jobs, Applicants, Nudge or Remind", async () => {
			await expect(page.getByRole("heading", { name: "Jobs", exact: true })).toHaveCount(0);
			await expect(page.getByRole("heading", { name: /^Applicants to review/ })).toHaveCount(
				0
			);
			await expect(page.getByRole("heading", { name: /^Offers in flight/ })).toHaveCount(0);
			await expect(page.getByRole("button", { name: "Nudge" })).toHaveCount(0);
			await expect(page.getByRole("button", { name: "Remind" })).toHaveCount(0);
			await expect(page.getByText("Open roles")).toHaveCount(0);
		});

		await test.step("Calendar: My interviews shows only theirs", async () => {
			await calendar.openDay(tomorrow);
			await expect(calendar.event(mine.applicant.applicant_name)).toBeVisible(SLOW);
			// Even on All interviews the server sends an Interviewer only the interviews they are on.
			await expect(calendar.event(notMine.applicant.applicant_name)).toHaveCount(0);
			await page.getByRole("button", { name: "All interviews" }).click();
			await page.getByText("My interviews", { exact: true }).click();
			await expect(calendar.event(notMine.applicant.applicant_name)).toHaveCount(0);
			await expect(calendar.event(mine.applicant.applicant_name)).toBeVisible();
		});

		await test.step("They evaluate from Pending feedback", async () => {
			await home.open();
			await home.pendingRow(held.applicant.applicant_name).click();
			await expect(candidate.evaluateDialog).toBeVisible();
		});

		const refusal = page.getByText("You do not have access to this page");
		const readable = async (doctype) =>
			(await api.callApi("/api/method/frappe.client.get_count", { params: { doctype } })).ok;
		const pages = [
			["/jobs", "Job Opening"],
			["/staffing-plans", "Staffing Plan"],
			["/setup/skills", "Skill"],
		];
		const can = await Promise.all(pages.map(([, doctype]) => readable(doctype)));
		const allowedPages = pages.filter((_, index) => can[index]);
		const deniedPages = pages.filter((_, index) => !can[index]);

		await test.step("A candidate they are not on the panel for follows Job Applicant permission", async () => {
			// Docs: the route needs read on Job Applicant, which the Interviewer has.
			await candidate.open(notMine.applicant.name);
			await expect(candidate.heading(notMine.applicant.applicant_name)).toBeVisible();
		});

		for (const [path] of allowedPages) {
			await test.step(`${path} follows Desk: the page opens`, async () => {
				await candidate.shell.goto(path);
				await expect(page.getByRole("heading").first()).toBeVisible();
				await expect(refusal).toHaveCount(0);
			});
		}

		for (const [path] of deniedPages) {
			await test.step(`${path} follows Desk: No access with a way home`, async () => {
				await candidate.shell.goto(path);
				await expect(refusal).toBeVisible();
				await expect(page.getByRole("link", { name: "Go to Home" })).toBeVisible();
			});
		}
		await seed.trackWhere("ToDo", [["name", "=", todo.name]], { role: "interviewer" });
	});
});
