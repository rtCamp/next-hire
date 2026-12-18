import { baseURL } from "../utils/env";
import { ROLES, hasCredentials, roleLabel } from "../utils/roles";
import { runId } from "../utils/names";
import { ensureSession } from "../helpers/storageStateHelper";
import { sweepOldRuns } from "../helpers/cleanupHelper";
import { ensureBaseline } from "../helpers/baseline";
import { bindApi } from "../utils/api/apiClient";
import { assertNoOtherRun } from "../utils/runGuard";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const globalSetup = async () => {
	console.log("Starting global setup...");

	if (!baseURL()) {
		throw new Error(
			"BASE_URL is empty. Copy .env.example to .env and fill it in (the origin only, for example https://nexthire-stage.rt.gw)."
		);
	}
	assertNoOtherRun();

	// Workers inherit both, so every record of this run goes into one file.
	process.env.E2E_RUN_PID = String(process.pid);
	console.log(`Run id: ${runId()} (${baseURL()})`);

	// One role at a time, as each launches a browser. A role that fails here is signed in by the worker that needs it.
	const roles = Object.keys(ROLES).filter(hasCredentials);
	if (!roles.length) {
		throw new Error(
			"No role has a login in .env. Set at least HR_MANAGER_EMAIL and HR_MANAGER_PASS."
		);
	}
	for (const role of Object.keys(ROLES).filter((key) => !roles.includes(key))) {
		console.log(
			`No login for ${roleLabel(role)}: its tests will skip or fail with a clear message.`
		);
	}
	for (const role of roles) {
		for (const isApi of [true, false]) {
			for (let attempt = 1; attempt <= 3; attempt++) {
				try {
					const outcome = await ensureSession(role, isApi);
					console.log(
						`${roleLabel(role)} ${isApi ? "API" : "browser"} session: ${outcome}`
					);
					break;
				} catch (err) {
					console.warn(`Session for ${role}, try ${attempt}: ${err.message}`);
					if (attempt === 3 && role === "hr-manager") throw err;
					await sleep(2000 * attempt);
				}
			}
		}
	}

	await sweepOldRuns(runId());

	// The shared dataset that makes the site's numbers non-zero. A failure stops the run.
	await ensureBaseline({ api: bindApi("hr-manager") });

	console.log("Global setup done.");
};

export default globalSetup;
