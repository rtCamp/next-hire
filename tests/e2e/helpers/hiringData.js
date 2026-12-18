import { uniqueEmail, uniqueName } from "../utils/names";
import { isRowLockError } from "../utils/api/apiClient";
import { siteDate } from "../utils/dateUtils";
import { hasCredentials } from "../utils/roles";
import { createAsFirstAllowed, getMasters } from "./masters";
import { stripTags } from "../utils/stringUtils";

// Builders for the records a test needs. Each makes the record through the API, tracks it
// for deletion and returns it. Dates are offsets in days from today in the SITE's time zone
// (`day: -1` is yesterday), never fixed dates. See "BUILDERS" in AUTHORING.md.

// The role that creates hiring records unless a call says `as`. It does not depend on the
// role the test runs as: an Interviewer test can still seed a job.
const HR = "hr-manager";
// An Employee is read and made by the Administrator only: HR Manager gets no rows for it.
const needAdmin = (what) => {
	if (!hasCredentials("admin")) {
		throw new Error(
			`${what} needs an Employee, which needs ADMIN_EMAIL and ADMIN_PASS in .env`
		);
	}
};

const nameOf = (doc) => (typeof doc === "string" ? doc : doc.name);
const two = (value) => String(value).padStart(2, "0");
const clock = (minutes) => `${two(Math.floor(minutes / 60))}:${two(minutes % 60)}:00`;

/** The message and the exception type of a failed call, in both of Frappe's error shapes. */
const refusal = (body) => {
	const error = body?.errors?.[0];
	let message = error?.message;
	if (!message) {
		try {
			message = JSON.parse(JSON.parse(body._server_messages)[0]).message;
		} catch {
			message = String(body?.exception ?? JSON.stringify(body)).slice(0, 200);
		}
	}
	const type = error?.type ?? body?.exc_type;
	return `${stripTags(message)}${type ? ` (${type})` : ""}`;
};

const userIds = new Map();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A deadlock or a row lock rolls the request back, so sending it again is safe. Builders run side by side in the baseline. */
const retrying = async (send) => {
	for (let attempt = 1; ; attempt++) {
		try {
			return await send();
		} catch (err) {
			if (attempt >= 4 || !isRowLockError(err.message)) throw err;
			await sleep(1000 * attempt);
		}
	}
};

export class HiringData {
	/**
	 * @param {{ seed: import("./seeder").Seeder, api: ReturnType<typeof import("../utils/api/apiClient").bindApi> }} deps
	 */
	constructor({ seed, api }) {
		this.seed = seed;
		this.api = api;
		this.tracked = new Set();
	}

	/** The masters this run uses: names of the E2E designation, stages, interview types and so on. */
	masters() {
		return getMasters(this.api);
	}

	/** The user id of a role key ("interviewer") or an email. The Administrator is "Administrator". */
	async userOf(who) {
		if (who.includes("@")) return who;
		if (!hasCredentials(who)) {
			throw new Error(
				`No login for "${who}": set its variables in .env, or gate the test on it`
			);
		}
		if (!userIds.has(who)) userIds.set(who, await this.api.as(who).getLoggedUser());
		return userIds.get(who);
	}

	async #today(day = 0) {
		return siteDate(await this.api.getSiteTimeZone(), day);
	}

	/**
	 * Tracks a record once, so a record found twice is not deleted twice. The app made it, so its
	 * creation time is read here: Frappe hands a deleted number to the next record, and the cleanup
	 * uses the time to leave a record that is not ours.
	 */
	async #track(doctype, name, role = HR) {
		if (this.tracked.has(`${doctype}/${name}`)) return;
		this.tracked.add(`${doctype}/${name}`);
		const doc = await this.api
			.as(role)
			.getDocument(doctype, name)
			.catch(() => null);
		this.seed.track(doctype, name, role, doc?.creation);
	}

	async #create(doctype, data, role = HR) {
		const doc = await this.seed.create(doctype, data, { role });
		this.tracked.add(`${doctype}/${doc.name}`);
		return doc;
	}

	#update(doctype, name, data, role = HR) {
		return retrying(() => this.api.as(role).updateDocument(doctype, name, data));
	}

	#submit(doctype, name, role = HR) {
		return retrying(() => this.seed.submit(doctype, name, { role }));
	}

	/** Calls a whitelisted method. A refusal throws with the app's own message, not a traceback. `v2` is Next Hire's API. */
	#call(role, method, args, { v2 = true, get = false } = {}) {
		const url = `/api/${v2 ? "v2/" : ""}method/${method}`;
		return retrying(async () => {
			const { ok, status, body } = await this.api
				.as(role)
				.callApi(url, get ? { params: args } : { method: "POST", data: args });
			if (!ok) throw new Error(`${method} failed for ${role}: ${status} ${refusal(body)}`);
			return v2 ? body.data : body.message;
		});
	}

	/** Tracks the Interview a stage made when the candidate entered it. The app makes it, not the test. */
	async #trackStageInterviews(applicant, role = HR) {
		const rows = await this.api
			.as(role)
			.getDocList("Interview", [["job_applicant", "=", applicant]], { fields: ["name"] });
		for (const { name } of rows) await this.#track("Interview", name, role);
	}

	// ---- Jobs ----

	/**
	 * An open Job Opening with the standard four stages (Applied, Screening, Interview, Offer).
	 * `openedDay: -40` makes it open for 40 days. `status: "Closed"` creates it open, then closes it.
	 * `stages` replaces the rows (`[{ stage, time_limit, interview_type }]`). `hiringManagers` are role keys or emails.
	 */
	async createJob({
		title = uniqueName("Job"),
		vacancies = 2,
		status = "Open",
		priority,
		stages,
		hiringManagers = [],
		openedDay,
		designation,
		department,
		as = HR,
	} = {}) {
		const masters = await this.masters();
		const opened = openedDay === undefined ? undefined : await this.#today(openedDay);
		const managers = await Promise.all(hiringManagers.map((who) => this.userOf(who)));
		const job = await this.#create(
			"Job Opening",
			{
				job_title: title,
				company: masters.company,
				designation: designation ?? masters.designation,
				department: department ?? masters.department,
				status: "Open",
				// Read only in the doctype (it comes from a Job Requisition), but the API saves it.
				vacancies,
				custom_nh_stages: stages ?? masters.stageRows,
				...(priority && { custom_nh_priority: priority }),
				...(managers.length && {
					custom_nh_hiring_managers: managers.map((user) => ({ user })),
				}),
				...(opened && { custom_nh_opened_on: opened, posted_on: `${opened} 09:00:00` }),
			},
			as
		);
		return status === "Open" ? job : this.#update("Job Opening", job.name, { status }, as);
	}

	/** Opens or closes a job. Close it after its candidates are added: a Closed job refuses new ones. */
	setJobStatus({ job, status, as = HR }) {
		return this.#update("Job Opening", nameOf(job), { status }, as);
	}

	// ---- Candidates ----

	/**
	 * A Job Applicant on `job` (a doc or a name). The name and the email are unique unless given.
	 * `stage` puts it in a stage of the job: a stage with an interview type makes its Interview
	 * (tracked here). `referral: true` is source Employee Referral by the E2E Employee (needs the
	 * Administrator); the app then makes an Employee Referral too (tracked here).
	 * A job that is Closed refuses new candidates: add them first, close the job after.
	 */
	async createApplicant({
		job,
		name = uniqueName("Candidate"),
		email = uniqueEmail("candidate"),
		stage,
		status = "Open",
		source,
		referral,
		as = HR,
	}) {
		const masters = await this.masters();
		if (referral && !masters.employee) {
			throw new Error(
				"A referral needs the E2E Employee, which needs an Administrator login"
			);
		}
		const data = {
			applicant_name: name,
			email_id: email,
			job_title: nameOf(job),
			status,
			...(stage && { custom_nh_stage: stage }),
			...(referral && { source: "Employee Referral", source_name: masters.employee }),
			...(source && { source }),
		};
		const created = await this.api.as(as).createDocument("Job Applicant", data);
		// The referral is deleted after the candidate: the candidate links it. Tracked first, so deleted last.
		if (created.employee_referral)
			await this.#track("Employee Referral", created.employee_referral, as);
		await this.#track("Job Applicant", created.name, as);
		await this.#trackStageInterviews(created.name, as);
		return created;
	}

	/** Moves a candidate to a stage of its job, with no stage emails. Returns `{ interview }`, the Interview the stage made (tracked here), or null. */
	async moveStage({ applicant, stage, as = HR }) {
		const result = await this.#call(as, "next_hire.api.candidate.set_stage", {
			name: nameOf(applicant),
			stage,
			send_emails: 0,
		});
		if (result.interview) await this.#track("Interview", result.interview, as);
		return result;
	}

	/** Puts the time the candidate entered the stage `day` days from today (`-10`): past the stage's time limit it shows Overdue. */
	async setStageSince({ applicant, day, as = HR }) {
		const since = `${await this.#today(day)} 09:00:00`;
		return this.#update(
			"Job Applicant",
			nameOf(applicant),
			{ custom_nh_stage_since: since },
			as
		);
	}

	/** Sets a status other than Rejected (Hold, Shortlisted, Replied ...). Rejected needs `rejectApplicant`. */
	setApplicantStatus({ applicant, status, as = HR }) {
		return this.#update("Job Applicant", nameOf(applicant), { status }, as);
	}

	/** Rejects with a reason, as the app's Reject only does: no email. */
	async rejectApplicant({ applicant, reason, as = HR }) {
		const masters = await this.masters();
		const result = await this.#call(as, "next_hire.api.candidates.reject", {
			names: [nameOf(applicant)],
			reason: reason ?? masters.rejectionReason,
			send_email: false,
		});
		if (result.failed.length)
			throw new Error(`Reject failed: ${JSON.stringify(result.failed)}`);
		return result;
	}

	/** A note on the candidate (a Comment), as the Notes box saves it. */
	async addNote({ applicant, text = uniqueName("Note"), as = HR }) {
		const comment = await this.#call(
			as,
			"frappe.desk.form.utils.add_comment",
			{
				reference_doctype: "Job Applicant",
				reference_name: nameOf(applicant),
				content: text,
				comment_email: "",
				comment_by: "",
			},
			{ v2: false }
		);
		await this.#track("Comment", comment.name, as);
		return comment;
	}

	/** Makes `who` (role key or email) the owner of the candidate: the app assigns a ToDo. The ToDo is tracked. */
	async assignOwner({ applicant, who = "hr-user", as = HR }) {
		const user = await this.userOf(who);
		await this.#call(as, "next_hire.api.candidate.set_owner", {
			name: nameOf(applicant),
			user,
		});
		const todos = await this.api.as(as).getDocList(
			"ToDo",
			[
				["reference_type", "=", "Job Applicant"],
				["reference_name", "=", nameOf(applicant)],
			],
			{ fields: ["name"] }
		);
		for (const { name } of todos) await this.#track("ToDo", name, as);
		return user;
	}

	// ---- Interviews and feedback ----

	/**
	 * An Interview for the candidate on day `day` at `hour` (and `minute`) for `minutes`, in the site's
	 * time zone. `panel` is role keys or emails. `type` defaults to the E2E type of the Interview stage:
	 * pass `masters.interviewTypes.screening` for a candidate in Screening. If the candidate already has
	 * an unscheduled Interview of that type (the stage made it), that one is scheduled instead of a second.
	 * `status`: Pending, Under Review, Cleared, Rejected or Cancelled (none of them submits the Interview).
	 */
	async createInterview({
		applicant,
		panel = [],
		day = 0,
		hour = 10,
		minute = 0,
		minutes = 60,
		type,
		status = "Pending",
		as = HR,
	}) {
		const masters = await this.masters();
		const start = hour * 60 + minute;
		if (start + minutes > 24 * 60 - 1)
			throw new Error("The interview must end before midnight");
		const kind = type ?? masters.interviewTypes.interview;
		const users = await Promise.all(panel.map((who) => this.userOf(who)));
		const when = {
			from_time: clock(start),
			to_time: clock(start + minutes),
			...(users.length && {
				interview_details: users.map((interviewer) => ({ interviewer })),
			}),
		};
		const date = await this.#today(day);
		const [waiting] = await this.api.as(as).getDocList(
			"Interview",
			[
				["job_applicant", "=", nameOf(applicant)],
				["interview_type", "=", kind],
				["docstatus", "=", 0],
				["scheduled_on", "is", "not set"],
			],
			{ fields: ["name"] }
		);
		if (waiting) {
			await this.#track("Interview", waiting.name, as);
			return this.#update(
				"Interview",
				waiting.name,
				{ ...when, scheduled_on: date, status },
				as
			);
		}
		const interview = await this.#create(
			"Interview",
			{ interview_type: kind, job_applicant: nameOf(applicant), status: "Pending", ...when },
			as
		);
		// The insert drops the date, so it is set in a second call.
		return this.#update("Interview", interview.name, { scheduled_on: date, status }, as);
	}

	setInterviewStatus({ interview, status, as = HR }) {
		return this.#update("Interview", nameOf(interview), { status }, as);
	}

	/**
	 * Feedback of a panel member, as the Evaluate dialog saves it: every question of the form rated
	 * `verdict` (Strong no, No, Yes, Strong yes), with that recommendation. `skillVerdicts` rates one skill
	 * differently: `{ "E2E Skill": "No" }`. `as` is a role key. Only an Interviewer (or the Administrator)
	 * may submit it, the interview must be on the panel, dated today or before, and not decided.
	 * Returns `{ name, score, interview, role }`.
	 */
	async submitFeedback({
		interview,
		as = "interviewer",
		verdict = "Yes",
		comment = uniqueName("Feedback"),
		skillVerdicts = {},
	}) {
		const name = nameOf(interview);
		const { form } = await this.#call(
			as,
			"next_hire.api.evaluation.get_evaluation",
			{ interview: name },
			{ get: true }
		);
		// A skill with no question is rated as a whole: its question is empty.
		const answers = form.skills.flatMap(({ skill, questions }) =>
			(questions.length ? questions : [{ question: null }]).map(({ question }) => ({
				question,
				skill,
				verdict: skillVerdicts[skill] ?? verdict,
			}))
		);
		const result = await this.#call(as, "next_hire.api.evaluation.submit_evaluation", {
			interview: name,
			recommendation: verdict,
			answers,
			comment,
		});
		await this.#track("Interview Feedback", result.name, as);
		return { ...result, interview: name, role: as };
	}

	// ---- Offers and hires ----

	/**
	 * A Job Offer for the candidate (a doc or a name), submitted unless `submit: false`. `day` is the
	 * offer date (`-3`). `status`: Awaiting Response, Accepted or Rejected. HRMS sets the candidate's
	 * status to Accepted or Rejected with it. A candidate has one open offer for a job and a designation.
	 */
	async createOffer({
		applicant,
		status = "Awaiting Response",
		day = 0,
		submit = true,
		as = HR,
	}) {
		const masters = await this.masters();
		const candidate =
			typeof applicant === "string"
				? await this.api.as(as).getDocument("Job Applicant", applicant)
				: applicant;
		const offer = await this.#create(
			"Job Offer",
			{
				job_applicant: candidate.name,
				applicant_name: candidate.applicant_name,
				applicant_email: candidate.email_id,
				designation: candidate.designation ?? masters.designation,
				company: masters.company,
				offer_date: await this.#today(day),
				status,
				...(status === "Accepted" ? await this.#acceptanceFields(day) : {}),
			},
			as
		);
		if (!submit) return offer;
		const submitted = await this.#submit("Job Offer", offer.name, as);
		// HRMS holds a submitted offer at "Ready to Send" until it is sent. The tests that need one waiting
		// for a reply ("Offers out") set the status they asked for.
		if (submitted.status === status) return submitted;
		return this.#update("Job Offer", offer.name, { status }, as);
	}

	/** Marks an offer Accepted, with the fields the company's app needs for that (see acceptanceFields). */
	async acceptOffer({ offer, day = 0, as = HR }) {
		return this.#update(
			"Job Offer",
			nameOf(offer),
			{ status: "Accepted", ...(await this.#acceptanceFields(day)) },
			as
		);
	}

	/**
	 * The fields the company's app (rtcamp) needs before an offer can be marked Accepted: a joining date,
	 * an HR representative, a reporting manager (an Employee) and the laptop answer. They are set when the
	 * offer is made, while it is a draft, so the later change to Accepted passes. Next Hire does not need them.
	 */
	async #acceptanceFields(day) {
		const masters = await this.masters();
		if (!masters.employee) {
			throw new Error(
				"An Accepted offer needs an Employee for Reporting Manager: the E2E Employee, which needs the Administrator login."
			);
		}
		return {
			custom_joining_date: await this.#today(day + 14),
			custom_hr_owner: await this.userOf("hr-manager"),
			custom_reporting_manager: masters.employee,
			custom_laptop_required: "No",
		};
	}

	/** A hire: an Employee linked to the candidate who joined on day `day`. Needs the Administrator. */
	async createHire({ applicant, day = 0 }) {
		needAdmin("A hire");
		const masters = await this.masters();
		const employee = await this.#create(
			"Employee",
			{
				first_name: uniqueName("Hire"),
				gender: masters.gender,
				date_of_birth: "1990-01-01",
				date_of_joining: await this.#today(day),
				status: "Active",
				company: masters.company,
				job_applicant: nameOf(applicant),
			},
			"admin"
		);
		// Staging makes an Employee Skill Map named like the Employee, a moment after the insert, and
		// Frappe refuses to delete the Employee while it exists. It is tracked now, whether or not it
		// exists yet: deleting a record that is not there counts as done.
		await this.#track("Employee Skill Map", employee.name, "admin");
		return employee;
	}

	// ---- ToDos, leave, staffing ----

	/**
	 * A ToDo for `assignee` (a role key or an email), made as that user. `day` is the due date (`-2` is
	 * overdue). `link` is `{ doctype, name }` of a Job Applicant or a Job Opening: Home lists it with
	 * its title. Without a link it is a plain ToDo, as the Add button makes.
	 */
	async createTodo({
		assignee = HR,
		description = uniqueName("ToDo"),
		day = 0,
		priority = "Medium",
		status = "Open",
		link,
	} = {}) {
		return this.#create(
			"ToDo",
			{
				description,
				allocated_to: await this.userOf(assignee),
				date: await this.#today(day),
				priority,
				status,
				...(link && { reference_type: link.doctype, reference_name: nameOf(link) }),
			},
			assignee.includes("@") ? HR : assignee
		);
	}

	/**
	 * An approved, submitted Leave Application for the Employee of `employee` (a role key or an
	 * email) from day `day` for `days` days. A panel member with leave today is "out of office" on
	 * Home. The Attendance HRMS makes for it is tracked.
	 */
	async createLeave({ employee = "interviewer", day = 0, days = 1, as = "admin" }) {
		needAdmin("A leave");
		const masters = await this.masters();
		const user = await this.userOf(employee);
		const [staff] = await this.api
			.as(as)
			.getDocList("Employee", [["user_id", "=", user]], { fields: ["name"] });
		if (!staff) throw new Error(`${user} has no Employee, so it cannot have leave`);
		const leave = await this.#create(
			"Leave Application",
			{
				employee: staff.name,
				leave_type: masters.leaveType,
				from_date: await this.#today(day),
				to_date: await this.#today(day + days - 1),
				description: uniqueName("Leave"),
				status: "Approved",
			},
			as
		);
		const submitted = await this.#submit("Leave Application", leave.name, as);
		// Frappe refuses to delete a leave while its Attendance exists, so it is tracked after the leave.
		const marks = await this.api
			.as(as)
			.getDocList("Attendance", [["leave_application", "=", leave.name]], {
				fields: ["name"],
			});
		for (const { name } of marks) await this.#track("Attendance", name, as);
		return submitted;
	}

	/**
	 * A submitted Leave Allocation of `days` days of paid leave for the Employee of `employee`: it
	 * gives that person's Home time-off card a balance. It lasts a year around today.
	 */
	async createLeaveAllocation({ employee = "interviewer", days = 12, as = "admin" }) {
		needAdmin("A leave balance");
		const masters = await this.masters();
		const user = await this.userOf(employee);
		const [staff] = await this.api
			.as(as)
			.getDocList("Employee", [["user_id", "=", user]], { fields: ["name"] });
		if (!staff) throw new Error(`${user} has no Employee, so it cannot have a leave balance`);
		const allocation = await this.#create(
			"Leave Allocation",
			{
				employee: staff.name,
				leave_type: masters.paidLeaveType,
				from_date: await this.#today(-30),
				to_date: await this.#today(300),
				new_leaves_allocated: days,
			},
			as
		);
		return this.#submit("Leave Allocation", allocation.name, as);
	}

	/**
	 * A Staffing Plan with one row. Each plan gets its own Designation unless `designation` is given:
	 * HRMS refuses two submitted plans for one designation in overlapping dates. `submit: true` submits it.
	 * `from` and `to` are days from today. The Designation is enabled (`custom_enabled`, where the site
	 * has the field), because the app's pickers list only enabled ones.
	 */
	async createStaffingPlan({
		designation,
		vacancies = 2,
		submit = false,
		from = -30,
		to = 180,
		as = HR,
	} = {}) {
		const masters = await this.masters();
		let planned = designation;
		if (!planned) {
			const { doc, role } = await createAsFirstAllowed(this.api, "Designation", {
				designation_name: uniqueName("Plan designation"),
				custom_enabled: 1,
			});
			await this.#track("Designation", doc.name, role);
			planned = doc.name;
		}
		const plan = await this.#create(
			"Staffing Plan",
			{
				__newname: uniqueName("Staffing plan"),
				company: masters.company,
				from_date: await this.#today(from),
				to_date: await this.#today(to),
				staffing_details: [
					{
						designation: planned,
						number_of_positions: vacancies,
						vacancies,
						estimated_cost_per_position: 1000,
					},
				],
			},
			as
		);
		return submit ? this.#submit("Staffing Plan", plan.name, as) : plan;
	}
}
