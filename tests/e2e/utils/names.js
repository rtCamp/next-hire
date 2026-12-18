// Records a test creates are named "E2E <run id>.<worker>.<n> ..." so they are unique and easy to find.
export const TEST_PREFIX = "E2E";

let counter = 0;

/** The id of this run. globalSetup sets it and workers inherit it. */
export const runId = () => {
	if (!process.env.E2E_RUN_ID) {
		// Time plus two random characters: two runs that start in the same second get different ids.
		const random = Math.floor(Math.random() * 36 ** 2)
			.toString(36)
			.padStart(2, "0");
		process.env.E2E_RUN_ID = Date.now().toString(36).slice(-4) + random;
	}
	return process.env.E2E_RUN_ID;
};

/** For example "E2E k3x9ab.0.4 Todo". */
export const uniqueName = (label = "") => {
	const worker = process.env.TEST_WORKER_INDEX ?? "m";
	counter += 1;
	return `${TEST_PREFIX} ${runId()}.${worker}.${counter} ${label}`.trim();
};

/** An address on example.com, so nothing real is mailed. */
export const uniqueEmail = (label = "candidate") => {
	const worker = process.env.TEST_WORKER_INDEX ?? "m";
	counter += 1;
	const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, "-");
	return `e2e-${slug}-${runId()}-${worker}-${counter}@example.com`;
};
