const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { FlowCandidate } from "../../pageObjects/flowCandidate";
import { FlowHome } from "../../pageObjects/flowHome";
import { gates } from "../../utils/gates";
import { credentialsFor } from "../../utils/roles";
import { minutesToMidnight, siteDate } from "../../utils/dateUtils";
import { signedInAsRole } from "../../helpers/storageStateHelper";
import { SLOW } from "../../helpers/flowData";
import { scaleTimeout } from "../../utils/timeouts";

test.describe("HR Manager: hire and time-off flows (need the Administrator)", () => {
	test.beforeEach(async () => {
		await allure.story("Flows");
	});

	test("FL-09: The hire", { tag: "@pr" }, async ({ page, browser, api, hiring }) => {
		test.skip(!gates.admin.ok, gates.admin.why);
		test.setTimeout(scaleTimeout(150000));
		const home = new FlowHome(page);
		const candidate = new FlowCandidate(page);
		const m = await hiring.masters();
		const tz = await api.getSiteTimeZone();
		const job = await hiring.createJob({});
		const person = await hiring.createApplicant({ job });
		await hiring.moveStage({ applicant: person, stage: m.stages.offer });
		await hiring.createOffer({ applicant: person, status: "Accepted" });
		const employee = await hiring.createHire({ applicant: person });

		await test.step("Desk: the Employee is linked to the candidate", async () => {
			// The link between the two records is not on any screen, so it stays a Desk read.
			const doc = await api.as("admin").getDocument("Employee", employee.name);
			expect(doc.job_applicant).toBe(person.name);
		});

		await test.step("After a reload the candidate shows Accepted", async () => {
			await candidate.open(person.name);
			await expect(candidate.side).toContainText("Accepted");
		});

		await test.step("HR Manager: Joined equals the hires this role can read in Desk", async () => {
			// The role's Employee rights differ by site: with none the tile is 0, with read it counts the hires.
			const window = [siteDate(tz, -29), siteDate(tz, 0)];
			await expect(async () => {
				await home.open();
				const mine = await api.getCount("Employee", [
					["job_applicant", "is", "set"],
					["date_of_joining", "between", window],
				]);
				// The tile prints its number and its change side by side ("Joined" 2, 2), so the
				// number is read from its own element, as in the Administrator step below.
				const tile = page
					.locator('[data-slot="chart-card"]')
					.filter({ hasText: "Joined" });
				await expect(tile.locator(".tabular-nums > span").first()).toHaveText(
					String(mine),
					{ timeout: 5000 }
				);
			}).toPass({ timeout: 40000 });
			await expect(candidate.shell.nav).toBeVisible();
		});

		await test.step("Administrator: Joined counts the hire and equals Desk", async () => {
			const admin = await signedInAsRole(browser, "admin");
			const adminPage = await admin.newPage();
			const adminHome = new FlowHome(adminPage);
			// Home counts joining dates from 29 days ago up to today: a future joining date is no hire yet.
			const window = [siteDate(tz, -29), siteDate(tz, 0)];
			// Both sides are read in each try: other runs add hires at the same time.
			await expect(async () => {
				await adminHome.open();
				const held = await api.as("admin").getCount("Employee", [
					["job_applicant", "is", "set"],
					["date_of_joining", "between", window],
				]);
				expect(held).toBeGreaterThanOrEqual(1);
				// The tile counts up to its number, so it is read until the number settles.
				const tile = adminPage
					.locator('[data-slot="chart-card"]')
					.filter({ hasText: "Joined" });
				await expect(tile.locator(".tabular-nums > span").first()).toHaveText(
					String(held)
				);
			}).toPass({ timeout: scaleTimeout(60000) });
			await admin.close();
		});
	});

	test("FL-17: Time off and who is out", async ({ page, api, hiring }) => {
		test.skip(!gates.admin.ok, gates.admin.why);
		test.setTimeout(scaleTimeout(150000));
		const tz = await api.getSiteTimeZone();
		test.skip(minutesToMidnight(tz) < 20, "too close to midnight in the site's time zone");
		const today = siteDate(tz, 0);
		// A person cannot have two leaves on one day, and other runs hold the day for some of them.
		const roles = ["interviewer", "interviewer2", "interviewer3"];
		const busy = await Promise.all(
			roles.map(async (role) => {
				const [staff] = await api
					.as("admin")
					.getDocList("Employee", [["user_id", "=", await hiring.userOf(role)]]);
				return api.as("admin").getCount("Leave Application", [
					["employee", "=", staff.name],
					["docstatus", "=", 1],
					["from_date", "<=", today],
					["to_date", ">=", today],
				]);
			})
		);
		const free = roles.find((_, index) => busy[index] === 0);
		test.skip(!free, "every interviewer already has leave today (another run holds the day)");
		const home = new FlowHome(page);
		const m = await hiring.masters();
		const job = await hiring.createJob({});
		const person = await hiring.createApplicant({ job });
		await hiring.moveStage({ applicant: person, stage: m.stages.interview });
		await hiring.createInterview({ applicant: person, panel: [free], day: 0, hour: 22 });
		const away = credentialsFor(free).name;

		await test.step("With approved leave today the line and the avatar show", async () => {
			await hiring.createLeave({ employee: free, day: 0 });
			await home.open();
			await expect(page.getByText(/\d+ interviewers? out of office today/)).toBeVisible(
				SLOW
			);
			// An avatar with no picture file shows initials and has no name of its own: its tooltip names the person.
			const avatars = page
				.getByText(/\d+ interviewers? out of office today/)
				.locator("xpath=..")
				.locator("span.cursor-pointer");
			await expect
				.poll(async () => {
					const names = [];
					for (const avatar of await avatars.all()) {
						await avatar.hover();
						names.push(await page.getByRole("tooltip").first().innerText());
					}
					return names;
				})
				.toContain(away);
		});
	});
});
