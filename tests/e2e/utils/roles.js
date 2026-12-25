import "./env";

/** The roles the suite signs in as. The .env variables are <prefix>_EMAIL, _PASS and _NAME. */
export const ROLES = {
	"hr-manager": { prefix: "HR_MANAGER", label: "HR Manager" },
	"hr-user": { prefix: "HR_USER", label: "HR User" },
	interviewer: { prefix: "INTERVIEWER", label: "Interviewer" },
	interviewer2: { prefix: "INTERVIEWER2", label: "Interviewer 2" },
	interviewer3: { prefix: "INTERVIEWER3", label: "Interviewer 3" },
	recruiter: { prefix: "RECRUITER", label: "HR Recruiter" },
	"interviewer-salary": {
		prefix: "INTERVIEWER_SALARY",
		label: "Interviewer with Salary Access",
	},
	admin: { prefix: "ADMIN", label: "Administrator" },
};

const roleInfo = (role) => {
	const info = ROLES[role];
	if (!info) {
		throw new Error(
			`Unknown role "${role}". Expected one of: ${Object.keys(ROLES).join(", ")}`
		);
	}
	return info;
};

export const credentialsFor = (role) => {
	const { prefix } = roleInfo(role);
	return {
		email: (process.env[`${prefix}_EMAIL`] || "").trim(),
		password: (process.env[`${prefix}_PASS`] || "").trim(),
		name: (process.env[`${prefix}_NAME`] || "").trim(),
	};
};

export const hasCredentials = (role) => {
	const { email, password } = credentialsFor(role);
	return Boolean(email && password);
};

/** The .env variables a role still lacks. */
export const missingVariables = (role) => {
	const { prefix } = roleInfo(role);
	return ["EMAIL", "PASS"]
		.map((suffix) => `${prefix}_${suffix}`)
		.filter((variable) => !process.env[variable]);
};

export const roleLabel = (role) => roleInfo(role).label;

/** The first is the one the manual report calls "the Interviewer". */
export const INTERVIEWER_ROLES = ["interviewer", "interviewer2", "interviewer3"];
