const { test, expect } = require("../playwright.fixture.cjs");
import { gates, roleGate } from "../utils/gates";
import { scaleTimeout } from "../utils/timeouts";
import { minutesToMidnight } from "../utils/dateUtils";
import { uniqueName } from "../utils/names";
import { credentialsFor } from "../utils/roles";
import {
	agree,
	deskPendingFeedback,
	deskSettings,
	deskTimeOff,
	diff,
	ensureLeaveToday,
	homeContext,
} from "./homeData";

// Nudge, Remind, out of office, time off and the empty cards. Each test makes the rows it needs.

const MOCK_FAILURE = {
	status: 500,
	contentType: "application/json",
	body: JSON.stringify({
		exc_type: "ValidationError",
		exception: "frappe.exceptions.ValidationError: E2E forced failure",
		_server_messages: JSON.stringify([JSON.stringify({ message: "E2E forced failure" })]),
	}),
};

const flag = (api, method, name) =>
	api
		.callMethod(`next_hire.api.home.${method}`, {}, { v2: true, httpMethod: "GET" })
		.then((data) => data[name]);

/**
 * Nudge and Remind ask first, say who gets which email, send nothing on Cancel, and a failed send shows an
 * error toast, keeps the dialog and marks nothing as sent. The send is always answered by a mock: no mail leaves.
 */
export const reminderDialogs = (ids, role, { home }) =>
	test(`${ids}: Nudge and Remind dialogs and the failure toast`, async ({
		page,
		api,
		hiring,
	}) => {
		test.skip(
			!(await flag(api, "get_offers", "can_nudge")),
			"Next Hire Settings has no Job Offer Reminder Template (H-40 sets one)"
		);
		test.skip(
			!(await flag(api, "get_pending_feedback", "can_remind")),
			"HR Settings has no feedback reminder template"
		);
		const masters = await hiring.masters();
		const job = await hiring.createJob();
		// The oldest offer and the oldest feedback come first on their cards, so these rows show.
		const offered = await hiring.createApplicant({ job, stage: masters.stages.offer });
		await hiring.createOffer({ applicant: offered, day: -89 });
		const held = await hiring.createApplicant({ job, stage: masters.stages.interview });
		await hiring.createInterview({ applicant: held, panel: ["interviewer"], day: -29 });
		const interviewer = credentialsFor("interviewer");
		const sent = { nudge: 0, remind: 0 };
		await page.route("**/next_hire.api.home.nudge_offer*", (route) => {
			sent.nudge += 1;
			return route.fulfill(MOCK_FAILURE);
		});
		await page.route("**/next_hire.api.home.remind_feedback*", (route) => {
			sent.remind += 1;
			return route.fulfill(MOCK_FAILURE);
		});
		await home().goto();

		// Nudge: a dialog names the candidate and the one a day rule; Cancel sends nothing.
		// A row button carries its row's name ("Nudge <candidate>"), so it is found by that name.
		const nudgeButton = home().offers.getByRole("button", {
			name: `Nudge ${offered.applicant_name}`,
			exact: true,
		});
		await nudgeButton.click();
		const nudge = page.getByRole("dialog", { name: `Nudge ${offered.applicant_name}?` });
		await expect(nudge).toContainText(
			`This emails the job offer reminder to ${offered.applicant_name}. They can get one a day at most.`
		);
		await nudge.getByRole("button", { name: "Cancel" }).click();
		await expect(nudge).toBeHidden();
		expect(sent.nudge).toBe(0);
		// A failed send: an error toast, the dialog stays, the Nudge button is still there.
		await nudgeButton.click();
		await nudge.getByRole("button", { name: "Send reminder" }).click();
		await expect(home().shell.toasts.getByText("E2E forced failure")).toBeVisible();
		await expect(nudge).toBeVisible();
		expect(sent.nudge).toBe(1);
		await nudge.getByRole("button", { name: "Cancel" }).click();
		await expect(nudgeButton).toBeVisible();

		// Remind: the same, for the panel member of the held interview.
		const remindButton = home().pendingFeedback.getByRole("button", {
			name: `Remind ${interviewer.name} about ${held.applicant_name}`,
			exact: true,
		});
		await remindButton.click();
		const remind = page.getByRole("dialog", { name: /^Remind / });
		await expect(remind).toContainText(
			`about ${held.applicant_name}'s interview. They can get one a day at most.`
		);
		await remind.getByRole("button", { name: "Cancel" }).click();
		await expect(remind).toBeHidden();
		expect(sent.remind).toBe(0);
		await remindButton.click();
		await remind.getByRole("button", { name: "Send reminder" }).click();
		await expect(home().shell.toasts.getByText("E2E forced failure").first()).toBeVisible();
		await expect(remind).toBeVisible();
		expect(sent.remind).toBe(1);
	});

/** A panel member sees no Remind and no Nudge, and the server refuses a reminder from them. */
export const noReminders = (ids, role, { home }) =>
	test(`${ids}: Remind and Nudge are not offered to a panel member`, async ({ api, hiring }) => {
		const masters = await hiring.masters();
		const job = await hiring.createJob();
		const held = await hiring.createApplicant({ job, stage: masters.stages.interview });
		const interview = await hiring.createInterview({
			applicant: held,
			panel: [role, "interviewer2"],
			day: -2,
		});
		await home().goto();
		await expect(
			home()
				.pendingFeedback.getByRole("link", { name: /^Open the evaluation of / })
				.first()
		).toBeVisible();
		await expect(home().page.getByRole("button", { name: /^Remind / })).toHaveCount(0);
		await expect(home().page.getByRole("button", { name: /^Nudge / })).toHaveCount(0);
		// The endpoint refuses too: Remind and Nudge are HR's actions (docs/access-control.md).
		const refused = await api.callApi("/api/method/next_hire.api.home.remind_feedback", {
			method: "POST",
			data: { interview: interview.name, interviewer: await hiring.userOf("interviewer2") },
		});
		expect(refused.ok).toBe(false);
		expect([401, 403]).toContain(refused.status);
	});

/** A pending feedback row for the panel member who has not given feedback, most late first, and no Remind on one's own row. */
export const pendingRows = (ids, role, { home }) =>
	test(`${ids}: Pending feedback lists who owes feedback, most late first`, async ({
		api,
		hiring,
	}) => {
		const masters = await hiring.masters();
		const job = await hiring.createJob();
		const held = await hiring.createApplicant({ job, stage: masters.stages.interview });
		const interview = await hiring.createInterview({
			applicant: held,
			panel: [role, "interviewer"],
			day: -29,
		});
		const ctx = await homeContext({ api, role });
		const canRemind = await flag(api, "get_pending_feedback", "can_remind");
		await home().goto();
		let rows;
		await expect
			.poll(
				async () => {
					await home().reload();
					rows = await home().readPending();
					const mine = (
						await deskPendingFeedback(await homeContext({ api, role }))
					).all.filter((row) => row.interview === interview.name);
					const shown = mine.map((row) =>
						rows.find((item) => `${item.text}|${item.sub}` === row.id)
					);
					return mine.length === 2 && shown.every(Boolean);
				},
				{ timeout: scaleTimeout(60000) }
			)
			.toBe(true);
		const mine = (await deskPendingFeedback(ctx)).all.filter(
			(row) => row.interview === interview.name
		);
		for (const row of mine) {
			const shown = rows.find((item) => `${item.text}|${item.sub}` === row.id);
			expect(shown.sub).toContain(`${masters.interviewTypes.interview}`.split(" ")[0]);
			expect(shown.sub).toContain(job.job_title);
			expect(shown.sub).toContain("29 days overdue");
			// Remind shows on everyone else's row, never on the user's own.
			expect(shown.remind).toBe(canRemind && row.user !== ctx.user);
		}
		// Most late first.
		const days = rows.map((item) => Number(item.sub.match(/(\d+) days? overdue/)?.[1] ?? 0));
		expect(days).toEqual([...days].sort((a, b) => b - a));
	});

/** An interviewer of today's interview on approved leave today counts as out of office. */
export const outOfOffice = (ids, role, { home, panelist }) =>
	test(`${ids}: Out of office counts the panel members on approved leave today`, async ({
		api,
		hiring,
	}) => {
		test.skip(!gates.admin.ok, gates.admin.why);
		test.skip(!roleGate(panelist).ok, roleGate(panelist).why);
		const tz = await api.getSiteTimeZone();
		test.skip(minutesToMidnight(tz) < 20, "too close to midnight in the site's time zone");
		const masters = await hiring.masters();
		const job = await hiring.createJob();
		const applicant = await hiring.createApplicant({ job, stage: masters.stages.interview });
		await hiring.createInterview({ applicant, panel: [panelist], day: 0, hour: 22 });
		const onLeave = await ensureLeaveToday({
			hiring,
			ctx: await homeContext({ api, role }),
			who: panelist,
		});
		test.skip(!onLeave, "Today is a holiday, so no leave can be made for it");
		await home().goto();
		await expect
			.poll(
				async () => {
					await home().reload();
					const line = home()
						.schedule.getByText(/interviewers? out of office today/)
						.first();
					const page = (await line.count())
						? Number((await line.innerText()).match(/^(\d+)/)[1])
						: 0;
					const ctx = await homeContext({ api, role });
					return diff(await deskOutOfOffice(ctx), page);
				},
				{ timeout: scaleTimeout(60000) }
			)
			.toEqual([]);
		expect(
			Number(
				(
					await home()
						.schedule.getByText(/interviewers? out of office today/)
						.first()
						.innerText()
				).match(/^(\d+)/)[1]
			)
		).toBeGreaterThanOrEqual(1);
	});

/** Panel members of today's interviews with approved leave today: the number Home shows. */
const deskOutOfOffice = async (ctx) => {
	const interviews = await ctx.api.getDocList(
		"Interview",
		[
			["scheduled_on", "=", ctx.today],
			["status", "!=", "Cancelled"],
			["docstatus", "!=", 2],
		],
		{ fields: ["name"] }
	);
	if (!interviews.length) return 0;
	const members = await ctx.hr
		.callApi("/api/method/frappe.client.get_list", {
			params: {
				doctype: "Interview Detail",
				parent: "Interview",
				fields: ["interviewer"],
				filters: [["parent", "in", interviews.map((row) => row.name)]],
				limit_page_length: 0,
			},
		})
		.then((result) => result.body.message);
	const users = [...new Set(members.map((row) => row.interviewer).filter(Boolean))];
	const employees = await ctx.lookup.getDocList("Employee", [["user_id", "in", users]], {
		fields: ["name"],
	});
	if (!employees.length) return 0;
	const leaves = await ctx.lookup.getDocList(
		"Leave Application",
		[
			["employee", "in", employees.map((row) => row.name)],
			["status", "=", "Approved"],
			["from_date", "<=", ctx.today],
			["to_date", ">=", ctx.today],
			["docstatus", "=", 1],
		],
		{ fields: ["employee"] }
	);
	return new Set(leaves.map((row) => row.employee)).size;
};

/** The time-off card lists the balances of the user's allocations (a seeded one shows its days). */
export const timeOffBalances = (ids, role, { home }) =>
	test(`${ids}: Time-off balances match Desk`, async ({ api, hiring }) => {
		test.skip(!gates.admin.ok, gates.admin.why);
		const ctx = await homeContext({ api, role });
		const before = await deskTimeOff(ctx);
		test.skip(
			!before.employee,
			"this user has no active Employee, so Home has no balances to show"
		);
		const masters = await hiring.masters();
		await hiring.createLeaveAllocation({ employee: role, days: 7 });
		await home().goto();
		await expect
			.poll(
				async () => {
					await home().reload();
					const desk = await deskTimeOff(await homeContext({ api, role }));
					const cards = await home().readTimeOff();
					return diff(
						Object.fromEntries(
							Object.entries(desk.totals).map(([type, total]) => [
								type,
								`of ${total} days available`,
							])
						),
						Object.fromEntries(cards.map((card) => [card.leaveType, card.of]))
					);
				},
				{ timeout: scaleTimeout(60000) }
			)
			.toEqual([]);
		const cards = await home().readTimeOff();
		expect(cards.find((card) => card.leaveType === masters.paidLeaveType)?.of).toMatch(
			/^of \d+(\.\d)? days available$/
		);
	});

/** The Request time off link opens a new Leave Application in Desk, in a new tab. */
export const requestTimeOffLink = (ids, role, { home }) =>
	test(`${ids}: Request time off link`, async ({ api }) => {
		const { employee } = await deskTimeOff(await homeContext({ api, role }));
		test.skip(!employee, "this user has no active Employee, so Home hides the link");
		await home().goto();
		const link = home().timeOff.getByRole("link", { name: "Request time off" });
		await expect(link).toHaveAttribute("href", "/desk/leave-application/new");
		await expect(link).toHaveAttribute("target", "_blank");
		await expect(link).toHaveAttribute("rel", /noopener/);
	});

const EMPTY = [
	["get_interviews", { rows: [] }],
	["get_applicants_to_review", { new: 0, rows: [] }],
	["get_tasks", { total: 0, overdue: 0, rows: [] }],
	[
		"get_offers",
		{
			waiting: 0,
			can_nudge: false,
			rows: [],
			history_days: 90,
			history: { accepted: 0, rejected: 0, waiting: 0 },
		},
	],
	[
		"get_pending_feedback",
		{ total: 0, can_remind: false, overdue: 0, avg_days_to_submit: null, rows: [] },
	],
	["get_evaluations", { rows: [], has_more: false }],
	["get_time_off", { employee: null, rows: [] }],
];

/** Empty cards say what will appear (the answers are mocked, so every card is empty). */
export const emptyCards = (ids, role, { home, staff }) =>
	test(`${ids}: Empty cards explain themselves`, async ({ page }) => {
		for (const [method, data] of EMPTY) {
			await page.route(`**/next_hire.api.home.${method}*`, (route) =>
				route.fulfill({ json: { data } })
			);
		}
		await home().goto();
		const cards = [
			[
				home().schedule,
				"No interviews today",
				"Interviews scheduled for today will show here.",
			],
			[home().todos, "No ToDos", "ToDos assigned to you will show here."],
			[
				home().pendingFeedback,
				"No feedback pending",
				"Interviewers who still owe feedback for a past interview will show here.",
			],
			[
				home().evaluations,
				"No evaluations",
				"Interviews of the last 30 days that wait for a decision will show here.",
			],
			[
				home().timeOff,
				"No leave balances",
				"Your user is not linked to an active employee.",
			],
			// Only the hiring staff has these two cards.
			...[
				[
					home().applicants,
					"No new applicants",
					"New applications will show here for you to review.",
				],
				[
					home().offers,
					"No offers waiting",
					"Offers sent to candidates will show here until they reply.",
				],
			].filter(() => staff),
		];
		const text = async (card, title, description) => {
			await expect(card.getByText(title, { exact: true })).toBeVisible();
			await expect(card.getByText(description, { exact: true })).toBeVisible();
		};
		for (const [card, title, description] of cards) await text(card, title, description);
		await home().evaluations.getByRole("radio", { name: "Ready to decide" }).click();
		await text(
			home().evaluations,
			"Nothing to decide",
			"Interviews with all feedback in will show here."
		);
		await home().scheduleTabs.getByRole("radio", { name: "This week" }).click();
		await text(
			home().schedule,
			"No interviews this week",
			"Interviews from Monday to Sunday will show here."
		);
		await home().scheduleTabs.getByRole("radio", { name: "Past events" }).click();
		await text(
			home().schedule,
			"No past interviews",
			"Interviews that took place will show here."
		);
	});

/**
 * Nudge shows on every offer row when Next Hire Settings has a Job Offer Reminder Template, and Remind on every
 * row but the user's own when HR Settings has the feedback reminder template. The settings are read, not changed
 * (they are shared): the case "template not set" needs a throwaway site and is not run here.
 */
export const templatesShowButtons = (ids, role, { home }) =>
	test(`${ids}: Nudge and Remind follow the templates in Settings`, async ({ api }) => {
		const ctx = await homeContext({ api, role });
		const nudgeSet = (await deskSettings(ctx)).hasOfferTemplate;
		const remindTemplate = await ctx.hr
			.callApi("/api/method/frappe.client.get_single_value", {
				params: {
					doctype: "HR Settings",
					field: "feedback_reminder_notification_template",
				},
			})
			.then((result) => Boolean(result.body?.message));
		await home().goto();
		const offers = await home().readOffers();
		const pending = await home().readPending();
		expect(offers.map((row) => row.nudge)).toEqual(offers.map(() => nudgeSet));
		const own = (await ctx.lookup.getDocument("User", ctx.user)).full_name;
		expect(pending.map((row) => row.remind)).toEqual(
			pending.map((row) => remindTemplate && row.who !== own)
		);
	});

export { agree, uniqueName };
