const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { FlowCandidate } from "../../pageObjects/flowCandidate";
import { FlowJobs } from "../../pageObjects/flowJobs";
import { scaleTimeout } from "../../utils/timeouts";
import { FlowCalendar } from "../../pageObjects/flowCalendar";
import { FlowHome } from "../../pageObjects/flowHome";
import {
	SLOW,
	buttonName,
	dayParts,
	hhmm,
	isoOfDayButton,
	rangeToClock,
	shortDay,
	widenHomeCards,
} from "../../helpers/flowData";
import { minutesToMidnight, nowInZone, siteDate } from "../../utils/dateUtils";
import { signedInAsRole } from "../../helpers/storageStateHelper";
import { gates } from "../../utils/gates";
import { credentialsFor } from "../../utils/roles";
import { pageHeader } from "../../utils/pageHeader";

test.describe("HR Manager: pipeline flows", () => {
	test.beforeEach(async () => {
		await allure.story("Flows");
	});

	test(
		"FL-03: The candidate moves through the pipeline",
		{ tag: "@pr" },
		async ({ page, api, seed, hiring }) => {
			test.setTimeout(scaleTimeout(150000));
			const candidate = new FlowCandidate(page);
			const jobs = new FlowJobs(page);
			const manager = credentialsFor("hr-manager").name;
			const m = await hiring.masters();
			const job = await hiring.createJob({});
			const person = await hiring.createApplicant({ job });
			const ja = person.name;
			const fullName = person.applicant_name;
			const stages = [
				m.stages.applied,
				m.stages.screening,
				m.stages.interview,
				m.stages.offer,
			];

			for (let i = 1; i < stages.length; i++) {
				const [from, to] = [stages[i - 1], stages[i]];

				await test.step(`Move ${from} to ${to}`, async () => {
					await candidate.open(ja);
					await expect(candidate.stageLine(from)).toBeVisible();
					await candidate.moveTo(to);
					// The app makes the Interview of a stage with an interview type: tracked for the cleanup.
					await expect(candidate.stageLine(to)).toBeVisible();
					await seed.trackWhere("Interview", [["job_applicant", "=", ja]], {
						role: "hr-manager",
					});

					await expect(candidate.journeyCurrent).toContainText(to);
					await expect(candidate.side).toContainText(
						new RegExp(`Time in stage\\s*0 days(?: of \\d+)?\\s*${to}`)
					);

					// A reload shows the saved stage; the Activity line below names who moved it, and from and to what.
					await candidate.open(ja);
					await expect(candidate.stageLine(to)).toBeVisible();

					await candidate.open(ja, "activity");
					await expect(
						candidate.activity(manager).filter({
							hasText: new RegExp(`moved the candidate\\s*${from}\\s*${to}`),
						})
					).toHaveCount(1);

					await jobs.shell.goto(`/jobs/${job.name}`);
					await expect(jobs.jobHeading(job.job_title)).toBeVisible();
					await expect(
						jobs.boardColumn("Open").getByRole("link", { name: fullName })
					).toBeVisible(SLOW);
					await expect(jobs.boardColumn("Open")).toContainText(to);
				});
			}

			await test.step("Push the stage date back: Overdue shows on the board, the list and the filter", async () => {
				// Offer has no time limit: go back to Interview (limit 5 days), then push its date back.
				await hiring.moveStage({ applicant: ja, stage: m.stages.interview });
				await hiring.setStageSince({ applicant: ja, day: -10 });
				await jobs.shell.goto(`/jobs/${job.name}`);
				await expect(
					jobs.boardColumn("Open").getByRole("link", { name: fullName })
				).toBeVisible(SLOW);
				await expect(jobs.boardColumn("Open")).toContainText("overdue");

				await jobs.shell.goto(`/candidates?job=${job.name}&overdue=1`);
				await expect(page.getByRole("link", { name: fullName, exact: true })).toBeVisible(
					SLOW
				);
				await expect(page.getByRole("row").filter({ hasText: fullName })).toContainText(
					"overdue"
				);
			});

			await test.step("Negative: a closed job refuses a new candidate", async () => {
				const closed = await hiring.createJob({ status: "Closed" });
				await expect(hiring.createApplicant({ job: closed })).rejects.toThrow(
					/closed Job Opening|not open/i
				);
				await jobs.shell.goto(`/jobs/${closed.name}`);
				await expect(jobs.jobHeading(closed.job_title)).toBeVisible();
				await expect(jobs.addCandidateButton).toBeDisabled();
				expect(
					await api.getCount("Job Applicant", [["job_title", "=", closed.name]])
				).toBe(0);
			});
		}
	);

	test(
		"FL-04: The interview is scheduled",
		{ tag: "@pr" },
		async ({ page, browser, api, seed, hiring }) => {
			test.setTimeout(scaleTimeout(150000));
			const tz = await api.getSiteTimeZone();
			// The Schedule panel offers working days only, and Home's "This week" ends on Sunday.
			test.skip(
				[0, 5, 6].includes(nowInZone(tz).weekday),
				"tomorrow is a weekend day or next week"
			);
			const calendar = new FlowCalendar(page);
			const candidate = new FlowCandidate(page);
			const home = new FlowHome(page);
			const m = await hiring.masters();
			const job = await hiring.createJob({ hiringManagers: ["hr-manager"] });
			const person = await hiring.createApplicant({ job });
			const tomorrow = siteDate(tz, 1);
			const { weekday, day } = dayParts(tomorrow);
			// Interviewer 2 and 3: the Interviewer account is a real person, who can be on leave (the Schedule
			// panel counts leave as busy, and then it offers no free time).
			const panel = ["interviewer2", "interviewer3"];
			let slot;

			await test.step("Negative: nothing can be scheduled before a time is picked", async () => {
				await candidate.open(person.name);
				await candidate.scheduleLink.click();
				await expect(calendar.schedulePanel).toBeVisible();
				await expect(calendar.scheduleButton).toBeDisabled();
			});

			await test.step("Schedule interview: type, day, panel and a free time", async () => {
				await calendar.schedulePanel
					.getByRole("button", { name: m.stages.interview, exact: true })
					.click();
				await calendar.dayButton(weekday, day).click();
				for (const role of panel) await calendar.addInterviewer(credentialsFor(role).name);
				const slots = calendar.timeButtons(calendar.schedulePanel);
				await expect(slots.first()).toBeVisible();
				const slotName = await buttonName(slots.first());
				slot = slotName.match(/^\d{1,2}:\d{2} [AP]M – \d{1,2}:\d{2} [AP]M/)[0];
				await calendar.schedulePanel
					.getByRole("button", { name: slotName, exact: true })
					.click();
				await calendar.scheduleButton.click();
				await expect(calendar.schedulePanel).toBeHidden();
			});

			await seed.trackWhere("Interview", [["job_applicant", "=", person.name]], {
				role: "hr-manager",
			});

			await test.step("After a reload the candidate is at the Interview stage and the round shows its slot, type and status", async () => {
				await candidate.open(person.name);
				await expect(candidate.stageLine(m.stages.interview)).toBeVisible();
				await candidate.open(person.name, "interview");
				const tab = page.getByRole("tabpanel", { name: /^Interview/ });
				await expect(tab).toContainText(slot);
				await expect(tab).toContainText(m.interviewTypes.interview);
				await expect(tab).toContainText("Pending");
			});

			await test.step("It shows on the Interview tab, the Calendar and Home This week", async () => {
				await candidate.open(person.name, "interview");
				const tab = page.getByRole("tabpanel", { name: /^Interview/ });
				await expect(tab).toContainText(slot);
				await expect(tab).toContainText("0 of 2 feedback in");
				await expect(tab).toContainText("Tomorrow");
				await calendar.openDay(tomorrow);
				await expect(calendar.event(person.applicant_name)).toContainText(slot);
				await expect(calendar.event(person.applicant_name)).toContainText(
					m.stages.interview
				);
				// The day's tab, not This week: that list shows 20 rows at most, oldest first, and the HR Manager
				// sees every interview of the site.
				await home.open(`?schedule=day&day=${tomorrow}`);
				await expect(home.scheduleLink(person.applicant_name)).toBeVisible();
			});

			// Opens the role's own Home on This week and checks the interview's row after the card has loaded.
			const checkHome = async (role, expected) => {
				const context = await signedInAsRole(browser, role);
				const other = await context.newPage();
				const otherHome = new FlowHome(other);
				await otherHome.open();
				const loaded = other.waitForResponse(
					(response) =>
						/get_interviews/.test(response.url()) && /when=week/.test(response.url())
				);
				await otherHome.scheduleTabs.week.click();
				await loaded;
				await otherHome.shell.waitForLoaded();
				await expect(otherHome.scheduleLink(person.applicant_name)).toHaveCount(expected);
				await context.close();
			};

			await test.step("The panel sees it on their Home, the third interviewer does not", async () => {
				await checkHome("interviewer2", 1);
				await checkHome("interviewer3", 1);
				await checkHome("interviewer", 0);
			});
		}
	);

	test("FL-N04: An interview that ends before it starts is refused", async ({ api, hiring }) => {
		test.fail(
			true,
			"B-NEW-1: Desk saves an Interview whose To Time is before its From Time (no validation)"
		);
		const m = await hiring.masters();
		const job = await hiring.createJob({});
		const person = await hiring.createApplicant({ job });
		await hiring.moveStage({ applicant: person, stage: m.stages.interview });
		const interview = await hiring.createInterview({
			applicant: person,
			panel: ["interviewer"],
			day: 1,
			hour: 11,
		});
		await expect(
			api.updateDocument("Interview", interview.name, {
				from_time: "12:00:00",
				to_time: "11:00:00",
			})
		).rejects.toThrow();
		const doc = await api.getDocument("Interview", interview.name);
		expect([hhmm(doc.from_time), hhmm(doc.to_time)]).toEqual(["11:00", "12:00"]);
	});

	test("FL-05: Reschedule and cancel", { tag: "@pr" }, async ({ page, api, seed, hiring }) => {
		test.setTimeout(scaleTimeout(150000));
		const candidate = new FlowCandidate(page);
		const tz = await api.getSiteTimeZone();
		const today = nowInZone(tz);
		// The Reschedule dialog lists working days only.
		test.skip(
			[5, 6].includes(today.weekday),
			"tomorrow is a weekend day in the site's time zone"
		);
		const calendar = new FlowCalendar(page);
		const m = await hiring.masters();
		const job = await hiring.createJob({});
		const person = await hiring.createApplicant({ job });
		await hiring.moveStage({ applicant: person, stage: m.stages.interview });
		const tomorrow = siteDate(tz, 1);
		const interview = await hiring.createInterview({
			applicant: person,
			// Not the Interviewer account: a real person, who can be on leave and then has no free time.
			panel: ["interviewer2", "interviewer3"],
			day: 1,
			hour: 11,
		});
		const deskTimes = async () => {
			const doc = await api.getDocument("Interview", interview.name);
			return {
				date: doc.scheduled_on,
				from: hhmm(doc.from_time),
				to: hhmm(doc.to_time),
				status: doc.status,
			};
		};
		let moved;

		const reschedule = async () => {
			await calendar.eventPanel.getByRole("button", { name: "Reschedule" }).click();
			await expect(calendar.rescheduleDialog).toBeVisible();
			// The second day button is the next working day after the current one.
			const dayButton = calendar.rescheduleDialog
				.getByRole("button", { name: /^\w{3} \d+ / })
				.nth(1);
			const [, weekday, day] = (await buttonName(dayButton)).match(/^(\w{3}) (\d+)/);
			await dayButton.click();
			const slot = calendar.timeButtons(calendar.rescheduleDialog).first();
			await expect(slot).toBeVisible();
			// Click by name: the list can refresh once the panel's busy times load.
			const slotName = await buttonName(slot);
			const times = rangeToClock(slotName);
			await calendar.rescheduleDialog
				.getByRole("button", { name: slotName, exact: true })
				.click();
			await calendar.rescheduleDialog
				.getByRole("checkbox", { name: "Email the new time to everyone" })
				.uncheck();
			await calendar.rescheduleDialog
				.getByRole("button", { name: /^Reschedule/ })
				.last()
				.click();
			return {
				date: isoOfDayButton(tomorrow, weekday, Number(day)),
				from: times[0],
				to: times[1],
			};
		};

		await test.step("Reschedule shows an Undo toast, Undo restores the old time", async () => {
			await calendar.openDay(tomorrow, interview.name);
			await expect(calendar.eventPanel).toContainText(person.applicant_name);
			moved = await reschedule();
			await expect(calendar.undoButton).toBeVisible();
			await expect.poll(deskTimes).toMatchObject(moved);
			await calendar.undoButton.click();
			await expect
				.poll(deskTimes)
				.toMatchObject({ date: tomorrow, from: "11:00", to: "12:00", status: "Pending" });
		});

		await test.step("Reschedule again without Undo: Calendar and the panel's Home show the new time", async () => {
			await calendar.openDay(tomorrow, interview.name);
			moved = await reschedule();
			await expect.poll(deskTimes).toMatchObject(moved);
			await calendar.openDay(moved.date);
			await expect(calendar.event(person.applicant_name)).toBeVisible();
			await expect(calendar.event(person.applicant_name)).toContainText(m.stages.interview);
		});

		const cancel = async (reason) => {
			await calendar.openDay(moved.date, interview.name);
			await calendar.eventPanel.getByRole("button", { name: "More actions" }).click();
			await page.getByRole("menuitem", { name: "Cancel interview" }).click();
			await calendar.cancelDialog.getByRole("textbox", { name: "Reason" }).fill(reason);
			await calendar.cancelDialog.getByRole("button", { name: "Cancel interview" }).click();
			// Cancelling emails the candidate and updates the calendar, so a busy site can take longer than 10 s.
			await expect(calendar.undoButton).toBeVisible({ timeout: scaleTimeout(60000) });
		};

		await test.step("Cancel, then Undo the cancel", async () => {
			await cancel("E2E the panel is away");
			await expect.poll(deskTimes).toMatchObject({ status: "Cancelled" });
			await calendar.undoButton.click();
			await expect.poll(deskTimes).toMatchObject({ status: "Pending" });
		});

		await test.step("Cancel for good: Desk says Cancelled and the Candidate page keeps the history", async () => {
			await cancel("E2E candidate withdrew");
			await expect.poll(deskTimes).toMatchObject({ status: "Cancelled" });
			// The reason is kept on the interview as a comment ("Cancelled. Reason: …"), read from Desk.
			await expect
				.poll(async () =>
					(
						await api.as("admin").getDocList("Comment", [
							["reference_doctype", "=", "Interview"],
							["reference_name", "=", interview.name],
							["content", "like", "%Cancelled. Reason: E2E candidate withdrew%"],
						])
					).map((row) => row.name)
				)
				.toHaveLength(1);
			await candidate.open(person.name, "activity");
			// The Activity feed still lists the interview that was scheduled for the candidate.
			await expect(candidate.activity(/scheduled/i).first()).toBeVisible();
		});

		await seed.trackWhere("Interview", [["job_applicant", "=", person.name]], {
			role: "hr-manager",
		});

		await test.step("Negative: a cancelled interview takes no feedback", async () => {
			const held = await hiring.createInterview({
				applicant: person,
				panel: ["interviewer"],
				day: -1,
				hour: 10,
				type: m.interviewTypes.screening,
			});
			await hiring.setInterviewStatus({ interview: held, status: "Cancelled" });
			const evaluation = await api
				.as("interviewer")
				.callApi("/api/v2/method/next_hire.api.evaluation.get_evaluation", {
					params: { interview: held.name },
				});
			expect(evaluation.body.data.blocker).toMatch(
				/This interview is cancelled, so its evaluations are closed/
			);
			await expect(
				hiring.submitFeedback({ interview: held, as: "interviewer" })
			).rejects.toThrow(/cancelled|evaluations are closed/i);
			expect(await api.getCount("Interview Feedback", [["interview", "=", held.name]])).toBe(
				0
			);
		});
	});

	test("FL-08: The offer", { tag: "@pr" }, async ({ page, api, seed, hiring }) => {
		test.setTimeout(scaleTimeout(150000));
		const tz = await api.getSiteTimeZone();
		test.skip(minutesToMidnight(tz) < 20, "too close to midnight in the site's time zone");
		const candidate = new FlowCandidate(page);
		const home = new FlowHome(page);
		const m = await hiring.masters();
		const job = await hiring.createJob({});
		const person = await hiring.createApplicant({ job });
		await hiring.moveStage({ applicant: person, stage: m.stages.offer });
		await seed.trackWhere("Interview", [["job_applicant", "=", person.name]], {
			role: "hr-manager",
		});
		const offer = await hiring.createOffer({ applicant: person });

		await test.step("Home Offers in flight lists the candidate with the offer date and a badge", async () => {
			await widenHomeCards(page);
			await home.open();
			const row = home.offerButton(person.applicant_name);
			await expect(row).toBeVisible();
			// The row holds the name, the designation, the offer date and the expiry (or waiting) badge.
			const card = row.locator("xpath=..");
			await expect(card).toContainText(m.designation);
			await expect(card).toContainText(`sent ${shortDay(siteDate(tz, 0))}`);
			await expect(card).toContainText(
				/Expires in \d+ days?|Expires today|Expired|Waiting|Sent (today|yesterday|\d+ days? ago)/i
			);
		});

		await test.step("Candidate page shows the offer", async () => {
			await candidate.open(person.name);
			await expect(
				pageHeader(page)
					.getByRole("button", { name: "View job offer" })
					.or(pageHeader(page).getByRole("link", { name: "View job offer" }))
			).toBeVisible();
		});

		await test.step("The offer is accepted through the API", async () => {
			await hiring.acceptOffer({ offer });
			await home.open();
			await expect(home.offerButton(person.applicant_name)).toHaveCount(0);
			await candidate.open(person.name);
			await expect(candidate.side).toContainText("Accepted");
		});
	});

	test("FL-N08: Nudge asks first and Cancel sends nothing", async ({
		page,
		api,
		seed,
		hiring,
	}) => {
		test.skip(!gates.mail.ok, gates.mail.why);
		test.setTimeout(scaleTimeout(150000));
		const home = new FlowHome(page);
		const m = await hiring.masters();
		const job = await hiring.createJob({});
		const person = await hiring.createApplicant({ job });
		await hiring.moveStage({ applicant: person, stage: m.stages.offer });
		await seed.trackWhere("Interview", [["job_applicant", "=", person.name]], {
			role: "hr-manager",
		});
		const offer = await hiring.createOffer({ applicant: person });

		await widenHomeCards(page);
		await home.open();
		const row = home
			.offerButton(person.applicant_name)
			.locator("xpath=ancestor::div[.//button[normalize-space()='Nudge']][1]");
		await row.getByRole("button", { name: "Nudge" }).click();
		const dialog = page.getByRole("dialog");
		await expect(dialog).toContainText(person.email_id);
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await expect(dialog).toBeHidden();
		expect(await api.getCount("Communication", [["reference_name", "=", offer.name]])).toBe(0);
	});
});
