import { hasCredentials } from "../utils/roles";

// Fixed names, created once and never deleted. A run finds them or creates them. While a run
// is going the baseline links each of them, so Frappe refuses to delete one by mistake.
export const MASTER = {
	designation: "E2E Designation",
	department: "E2E Department",
	branch: "E2E Branch",
	skills: ["E2E Skill", "E2E Skill B"],
	questions: [
		{ question: "E2E Question A", skill: "E2E Skill" },
		{ question: "E2E Question B", skill: "E2E Skill B" },
	],
	// No designation on either: HRMS refuses an Interview whose type is for another designation.
	interviewTypes: { screening: "E2E Interview Type", interview: "E2E Interview Type 2" },
	stages: {
		applied: "E2E Applied",
		screening: "E2E Screening",
		interview: "E2E Interview",
		offer: "E2E Offer",
	},
	pipeline: "E2E Pipeline",
	rejectionReason: "E2E Reason",
	// Rejecting for this one keeps the candidate in the talent pool (a silver medalist).
	talentPoolReason: "E2E Talent Pool Reason",
	// Leave without pay that counts holidays: no balance is needed and any day is allowed.
	leaveType: "E2E Leave",
	// Paid leave, for a Leave Allocation: it gives the time-off card a balance.
	paidLeaveType: "E2E Paid Leave",
	employee: "E2E Employee",
};

// Roles that may create a master, in the order they are tried. HR Manager cannot create a
// Designation and HR User cannot create a Skill or a stage, so one role is not enough
// when there is no Administrator login.
const CREATORS = ["admin", "hr-manager", "hr-user"];
// Every role the suite signs in as can read the masters; this one always has a login.
const READER = "hr-manager";

const find = async (api, doctype, filters, reader = READER) => {
	const [row] = await api
		.as(reader)
		.getDocList(doctype, filters, { fields: ["name"], limit: 1 });
	return row?.name;
};

/** Creates a record as the first role that may. A 403 moves on to the next role. */
export const createAsFirstAllowed = async (api, doctype, data) => {
	const roles = CREATORS.filter(hasCredentials);
	if (!roles.length) throw new Error("No login in .env can create records");
	let refusal;
	for (const role of roles) {
		try {
			return { doc: await api.as(role).createDocument(doctype, data), role };
		} catch (err) {
			if (!/: 403/.test(err.message)) throw err;
			refusal = err;
		}
	}
	throw refusal;
};

/** The name of the record that matches `filters`, created with `data` when there is none. */
const ensure = async (api, doctype, filters, data, reader) => {
	const found = await find(api, doctype, filters, reader);
	if (found) return found;
	try {
		return (await createAsFirstAllowed(api, doctype, data)).doc.name;
	} catch (err) {
		// Another run made it between the lookup and the insert.
		if (!/: 409/.test(err.message)) throw err;
		return find(api, doctype, filters, reader);
	}
};

const byName = (api, doctype, name, data = {}) =>
	ensure(api, doctype, [["name", "=", name]], data);

const build = async (api) => {
	const [company] = await api
		.as(READER)
		.getDocList("Company", [], { fields: ["name"], limit: 1, orderBy: "creation asc" });
	if (!company) throw new Error("This site has no Company: its setup wizard has not run");

	const { skills, questions, stages, interviewTypes } = MASTER;
	// Each group needs the one before it: a link must exist before a record points to it.
	const [
		branch,
		department,
		gender,
		rejectionReason,
		talentPoolReason,
		leaveType,
		paidLeaveType,
	] = await Promise.all([
		byName(api, "Branch", MASTER.branch, { branch: MASTER.branch }),
		ensure(
			api,
			"Department",
			[
				["department_name", "=", MASTER.department],
				["company", "=", company.name],
			],
			{ department_name: MASTER.department, company: company.name }
		),
		find(api, "Gender", []),
		byName(api, "Rejection Reason", MASTER.rejectionReason, {
			reason: MASTER.rejectionReason,
		}),
		byName(api, "Rejection Reason", MASTER.talentPoolReason, {
			reason: MASTER.talentPoolReason,
			talent_pool: 1,
		}),
		byName(api, "Leave Type", MASTER.leaveType, {
			leave_type_name: MASTER.leaveType,
			is_lwp: 1,
			include_holiday: 1,
		}),
		byName(api, "Leave Type", MASTER.paidLeaveType, {
			leave_type_name: MASTER.paidLeaveType,
			include_holiday: 1,
		}),
		...skills.map((skill) => byName(api, "Skill", skill, { skill_name: skill })),
		...Object.values(stages).map((stage) =>
			byName(api, "Interview Stage", stage, { stage_name: stage })
		),
	]);
	await Promise.all([
		...questions.map(({ question, skill }) =>
			byName(api, "Interview Question", question, { question, skill })
		),
		byName(api, "Designation", MASTER.designation, {
			designation_name: MASTER.designation,
			skills: [{ skill: skills[0] }],
		}),
	]);
	const form = {
		expected_skill_set: skills.map((skill) => ({ skill })),
		custom_nh_questions: questions.map(({ question }) => ({ question })),
	};
	await Promise.all(
		Object.values(interviewTypes).map((type) =>
			byName(api, "Interview Type", type, { interview_type_name: type, ...form })
		)
	);

	const stageRows = [
		{ stage: stages.applied },
		{ stage: stages.screening, interview_type: interviewTypes.screening, time_limit: 3 },
		{ stage: stages.interview, interview_type: interviewTypes.interview, time_limit: 5 },
		{ stage: stages.offer },
	];
	await byName(api, "Interview Pipeline Template", MASTER.pipeline, {
		template_name: MASTER.pipeline,
		stages: stageRows,
	});

	// HR Manager cannot read or create an Employee, so only the Administrator can make this one.
	// Without that login the master is left out and the builders that need it say so.
	const employee = hasCredentials("admin")
		? await ensure(
				api,
				"Employee",
				[["employee_name", "=", MASTER.employee]],
				{
					first_name: "E2E",
					last_name: "Employee",
					gender,
					date_of_birth: "1990-01-01",
					date_of_joining: "2024-01-01",
					status: "Active",
					company: company.name,
					branch,
				},
				"admin"
		  )
		: null;

	return {
		company: company.name,
		designation: MASTER.designation,
		// The company's short name is added to a Department's name.
		department,
		branch,
		skills,
		questions,
		interviewTypes,
		stages,
		stageRows,
		pipeline: MASTER.pipeline,
		rejectionReason,
		talentPoolReason,
		leaveType,
		paidLeaveType,
		employee,
		gender,
	};
};

let pending;

/** The masters of this run, found or created once per process. Needs an `api` with `.as(role)`. */
export const getMasters = (api) => {
	if (!pending) {
		// The baseline of globalSetup puts them in the environment, so a worker does not look again.
		pending = (
			process.env.E2E_MASTERS
				? Promise.resolve(JSON.parse(process.env.E2E_MASTERS))
				: build(api)
		).catch((err) => {
			pending = undefined;
			throw err;
		});
	}
	return pending;
};

/** Called by the baseline: workers inherit the environment and read the masters from it. */
export const shareMasters = (masters) => {
	process.env.E2E_MASTERS = JSON.stringify(masters);
};
