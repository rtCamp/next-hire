import { runId } from "../utils/names";
import { cleanupRun } from "../helpers/cleanupHelper";
import { removeBaselineFile } from "../helpers/baseline";

/** Deletes what the tests did not. An error here must not hide the test results. */
const globalTeardown = async () => {
	try {
		const left = await cleanupRun(runId());
		removeBaselineFile();
		if (left.length) {
			console.warn(
				`${left.length} record(s) of this run are still there. The next run's setup deletes them.`
			);
		}
	} catch (err) {
		console.warn(`Teardown could not finish: ${err.message}`);
	}
};

export default globalTeardown;
