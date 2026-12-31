import fs from "fs";
import path from "path";
import { Seeder } from "./seeder";
import { HiringData } from "./hiringData";
import { CREATED_DIR, cleanupRun } from "./cleanupHelper";
import { shareMasters } from "./masters";
import { nowInZone } from "../utils/dateUtils";
import { runId, uniqueEmail, uniqueName } from "../utils/names";
import { hasCredentials } from "../utils/roles";

// A small shared dataset, built once per run by globalSetup. It makes every number of the site
// non-zero and puts one record in each state the pages show, so a @readonly test that compares
// the page with Desk compares real numbers. A test reads it with `loadBaseline()`.
// Every record is tracked in the run's manifest, so globalTeardown deletes it.

const HR = "hr-manager";
const CONCURRENCY = 4;

const runnerPid = () => process.env.E2E_RUN_PID || String(process.pid);
const baselineFile = (pid = runnerPid()) => path.join(CREATED_DIR, `baseline.${pid}.json`);

const isAlive = (pid) => {
	try {
		process.kill(Number(pid), 0);
		return true;
	} catch (err) {
		return err.code === "EPERM";
	}
};

/** A file of a run that crashed is of no use: its pid is gone. */
const removeStaleFiles = () => {
	if (!fs.existsSync(CREATED_DIR)) return;
	for (const name of fs.readdirSync(CREATED_DIR)) {
		const pid = name.match(/^baseline\.(\d+)\.json$/)?.[1];
		if (pid && !isAlive(pid)) fs.rmSync(path.join(CREATED_DIR, name), { force: true });
	}
};

export const removeBaselineFile = () => fs.rmSync(baselineFile(), { force: true });

/**
 * Runs the tasks a few at a time: the site is shared and a burst of requests would slow it for
 * everyone. After a failure it starts no new task and waits for the running ones, so nothing is
 * created after the caller has cleaned up.
 */
const pool = async (tasks) => {
	let next = 0;
	let failure;
	const worker = async () => {
		while (next < tasks.length && !failure) {
			try {
				await tasks[next++]();
			} catch (err) {
				failure ??= err;
			}
		}
	};
	await Promise.all(Array.from({ length: CONCURRENCY }, worker));
	if (failure) throw failure;
};

const ref = (doc, extra) => ({ name: doc.name, ...extra });

const build = async (api) => {
	const seed = new Seeder(HR);
	const hiring = new HiringData({ seed, api });
	const masters = await hiring.masters();
	shareMasters(masters);
	const tz = await api.getSiteTimeZone();
	const clock = nowInZone(tz);
	const { stages } = masters;
	const skipped = [];

	// Panel members who can give feedback (an Interviewer, or the Administrator when there are too few).
	const reviewers = ["interviewer", "interviewer2", "interviewer3", "admin"]
		.filter(hasCredentials)
		.slice(0, 2);
	if (reviewers.length < 2)
		skipped.push("feedback states (need two logins that may submit feedback)");
	const [first, second] = reviewers;

	const result = { runId: runId(), tz, today: clock.date, masters, skipped };

	// 1. Jobs.
	const [open, urgent, closed, empty] = await Promise.all([
		hiring.createJob({
			title: uniqueName("Base job open"),
			vacancies: 3,
			priority: "High",
			hiringManagers: [HR],
		}),
		hiring.createJob({
			title: uniqueName("Base job urgent"),
			vacancies: 2,
			priority: "Urgent",
			openedDay: -40,
		}),
		hiring.createJob({ title: uniqueName("Base job closed"), vacancies: 1 }),
		hiring.createJob({ title: uniqueName("Base job empty"), vacancies: 1 }),
	]);
	const jobOf = (doc) => ref(doc, { title: doc.job_title });
	result.jobs = {
		open: jobOf(open),
		urgent: jobOf(urgent),
		closed: jobOf(closed),
		empty: jobOf(empty),
	};

	// 2. Candidates. A stage with an interview type makes that candidate's Interview.
	const people = {};
	result.applicants = {};
	const candidate =
		(key, job, extra = {}) =>
		async () => {
			const name = uniqueName(`Base ${key}`);
			const email = uniqueEmail(`base-${key}`);
			const doc = await hiring.createApplicant({ job, name, email, ...extra });
			people[key] = doc;
			result.applicants[key] = ref(doc, { applicantName: name, email, job: job.name });
		};
	const referral = masters.employee ? { referral: true } : null;
	if (!referral)
		skipped.push("referral candidate (needs the Administrator for the E2E Employee)");
	await pool([
		candidate("fresh", open, { stage: stages.applied }),
		candidate("overdue", open, { stage: stages.screening }),
		candidate("today", open, { stage: stages.screening }),
		candidate("held", open, { stage: stages.interview }),
		candidate("waiting", open, { stage: stages.interview }),
		candidate("ready", open, { stage: stages.interview }),
		candidate("disagree", open, { stage: stages.interview }),
		candidate("accepted", open, { stage: stages.interview }),
		candidate("offer", open, { stage: stages.offer }),
		candidate("hold", open, { status: "Hold" }),
		candidate("walkin", urgent, { source: "Walk In" }),
		candidate("declined", urgent, { stage: stages.offer }),
		candidate("rejected", closed),
		candidate("silver", closed),
		...(referral ? [candidate("referral", urgent, referral)] : []),
	]);

	// 3. What happens to them: interviews, feedback, offers, a rejection, a hire. Each line is
	// one chain of calls, so several chains run side by side.
	const found = { interviews: {}, offers: {}, todos: {} };
	const interview = (key, who, args, afterwards) => async () => {
		const doc = await hiring.createInterview({ applicant: people[who], ...args });
		found.interviews[key] = ref(doc, { date: doc.scheduled_on });
		await afterwards?.(doc);
	};
	// One after the other: two feedbacks on one interview at once would fight over its rating.
	const review = async (doc, verdicts) => {
		for (const [role, verdict] of verdicts) {
			await hiring.submitFeedback({ interview: doc, as: role, verdict });
		}
	};
	const offer = (key, who, args) => async () => {
		const doc = await hiring.createOffer({ applicant: people[who], ...args });
		found.offers[key] = ref(doc, { status: doc.status });
	};
	const todo = (key, args) => async () => {
		const doc = await hiring.createTodo(args);
		found.todos[key] = ref(doc, { description: doc.description });
	};

	// Not the HR User on a panel: on staging its profile picture is a missing file, and Home would
	// log a failed request for it. A test that needs the HR User on a panel makes its own.
	const solo = reviewers.slice(0, 1);
	const panel = [...solo, reviewers[1] ?? HR];
	const interviewers = ["interviewer", "interviewer2", "interviewer3"].filter(hasCredentials);
	const todayPanel = interviewers.length > 1 ? interviewers : [...interviewers, HR];
	// Feedback can only be given for an interview that has started, so these are in the past.
	const past = reviewers.length === 2;
	const heldToday = clock.hour >= 2;
	const soon = clock.hour <= 21;
	if (!heldToday)
		skipped.push("interview held earlier today (it is before 02:00 in the site's time zone)");
	if (!soon) skipped.push("interview later today (it is after 21:59 in the site's time zone)");

	// The long chains start first, so they do not end last.
	const long = [];
	const chains = [
		() => hiring.setStageSince({ applicant: people.overdue, day: -10 }),
		interview("future", "fresh", {
			day: 2,
			hour: 11,
			type: masters.interviewTypes.screening,
			panel: solo,
		}),
		interview("held", "held", { day: -1, hour: 10, panel }),
		interview("cancelled", "hold", { day: -2, hour: 15, status: "Cancelled", panel: solo }),
		offer("awaiting", "offer", { day: -3 }),
		offer("declined", "declined", { day: -1, status: "Rejected" }),
		async () => {
			await hiring.rejectApplicant({ applicant: people.rejected });
			await hiring.rejectApplicant({
				applicant: people.silver,
				reason: masters.talentPoolReason,
			});
			await hiring.setJobStatus({ job: closed, status: "Closed" });
		},
		todo("managerOverdueLinked", {
			assignee: HR,
			day: -3,
			link: { doctype: "Job Applicant", name: people.fresh.name },
		}),
		todo("managerOverdue", { assignee: HR, day: -1 }),
		todo("managerToday", { assignee: HR, day: 0 }),
		todo("managerTodayLinked", {
			assignee: HR,
			day: 0,
			link: { doctype: "Job Opening", name: open.name },
		}),
		todo("managerLater", { assignee: HR, day: 3 }),
		todo("userOverdue", { assignee: "hr-user", day: -2 }),
		todo("userTodayLinked", {
			assignee: "hr-user",
			day: 0,
			link: { doctype: "Job Applicant", name: people.today.name },
		}),
		...(hasCredentials("interviewer")
			? [
					todo("interviewerToday", { assignee: "interviewer", day: 0 }),
					todo("interviewerOverdue", { assignee: "interviewer", day: -1 }),
			  ]
			: []),
		async () => {
			const submitted = await hiring.createStaffingPlan({ submit: true });
			const draft = await hiring.createStaffingPlan({});
			result.plans = { submitted: ref(submitted), draft: ref(draft) };
		},
	];
	if (soon) {
		chains.push(
			interview("today", "today", {
				day: 0,
				hour: clock.hour + 1,
				type: masters.interviewTypes.screening,
				panel: todayPanel,
			})
		);
	}
	if (heldToday) {
		chains.push(interview("heldToday", "hold", { day: 0, hour: clock.hour - 2, panel: solo }));
	}
	if (hasCredentials("admin")) {
		chains.push(async () => {
			// A person cannot have two leaves on one day, and another run may have taken one of them.
			for (const employee of interviewers) {
				try {
					const leave = await hiring.createLeave({ employee, day: 0 });
					result.leave = ref(leave, { employee: leave.employee, who: employee });
					return;
				} catch (err) {
					// On a holiday HRMS counts no day for a leave without pay, and refuses the leave.
					if (/are holidays/.test(err.message)) {
						skipped.push(
							"leave today (today is a holiday, and HRMS refuses a leave on it)"
						);
						return;
					}
					if (!/already applied/.test(err.message)) throw err;
				}
			}
			skipped.push("leave today (no Interviewer login, or each already has leave today)");
		});
	} else {
		skipped.push("leave today (the Employee lookup needs the Administrator)");
	}
	if (past) {
		long.push(
			interview("waiting", "waiting", { day: -3, hour: 14, panel: [first, HR] }, (doc) =>
				review(doc, [[first, "Yes"]])
			),
			interview("ready", "ready", { day: -5, hour: 11, panel: reviewers }, (doc) =>
				review(doc, [
					[first, "Yes"],
					[second, "Yes"],
				])
			),
			interview("disagree", "disagree", { day: -6, hour: 16, panel: reviewers }, (doc) =>
				review(doc, [
					[first, "Strong yes"],
					[second, "No"],
				])
			),
			interview(
				"accepted",
				"accepted",
				{ day: -10, hour: 10, panel: reviewers },
				async (doc) => {
					await review(doc, [
						[first, "Strong yes"],
						[second, "Yes"],
					]);
					await hiring.setInterviewStatus({ interview: doc, status: "Cleared" });
					await hiring.moveStage({ applicant: people.accepted, stage: stages.offer });
					await offer("accepted", "accepted", { day: -2, status: "Accepted" })();
					if (hasCredentials("admin")) {
						const hire = await hiring.createHire({
							applicant: people.accepted,
							day: 0,
						});
						result.hire = ref(hire);
					} else {
						skipped.push("hire (an Employee needs the Administrator)");
					}
				}
			)
		);
	}
	await pool([...long, ...chains]);

	Object.assign(result, found);
	result.records = seed.items.length;
	return result;
};

/**
 * Builds the baseline once per run. A failure stops the run: tests that need it would fail
 * in confusing ways, and what was made is deleted first. `E2E_BASELINE=off` skips it (the
 * tests that read it then fail with a clear message).
 */
export const ensureBaseline = async ({ api }) => {
	if (process.env.E2E_BASELINE === "off") {
		console.log("Baseline skipped: E2E_BASELINE=off");
		return null;
	}
	removeStaleFiles();
	const started = Date.now();
	try {
		const baseline = await build(api);
		fs.mkdirSync(CREATED_DIR, { recursive: true });
		fs.writeFileSync(baselineFile(), JSON.stringify(baseline, null, 1));
		const seconds = Math.round((Date.now() - started) / 1000);
		console.log(`Baseline: ${baseline.records} records in ${seconds} s.`);
		for (const line of baseline.skipped) console.log(`Baseline skipped: ${line}`);
		return baseline;
	} catch (err) {
		await cleanupRun(runId()).catch(() => {});
		throw new Error(
			`The baseline data could not be built, so the run stops: ${err.message}\nWhat it made was deleted. Set E2E_BASELINE=off to run without it.`,
			{ cause: err }
		);
	}
};

/** The baseline of this run: the names of its jobs, candidates, interviews, offers, ToDos and so on. */
export const loadBaseline = () => {
	const file = baselineFile();
	if (!fs.existsSync(file)) {
		throw new Error(
			`No baseline for this run (${file}). globalSetup builds it, unless E2E_BASELINE=off.`
		);
	}
	return JSON.parse(fs.readFileSync(file, "utf-8"));
};
