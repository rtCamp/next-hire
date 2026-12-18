import { execFileSync } from "child_process";

/**
 * Another `playwright test` run on this machine, as { pid, started, command } (none when there is none).
 * A second run on one site breaks both: the read-only tests compare numbers that cover the whole
 * site with Desk, and a run clears `test-results` while the other still writes to it (the second
 * run's tests then fail with "ENOENT ... .playwright-artifacts"). Checked from the process list, so
 * it works only where `ps` does (macOS and Linux); anywhere else it finds nothing.
 */
export const otherRuns = () => {
	let lines;
	try {
		lines = execFileSync("ps", ["-A", "-o", "pid=,ppid=,lstart=,command="], {
			encoding: "utf8",
		}).split("\n");
	} catch {
		return [];
	}
	const rows = lines
		.map((line) => line.match(/^\s*(\d+)\s+(\d+)\s+(\w{3} \w{3}\s+\d+ [\d:]+ \d{4})\s+(.*)$/))
		.filter(Boolean)
		.map(([, pid, ppid, started, command]) => ({
			pid: Number(pid),
			ppid: Number(ppid),
			started,
			command,
		}));
	// This run, and the processes that started it (npm, yarn, a shell).
	const mine = new Set();
	for (let pid = process.pid; pid && !mine.has(pid); ) {
		mine.add(pid);
		pid = rows.find((row) => row.pid === pid)?.ppid;
	}
	return rows.filter(
		(row) =>
			!mine.has(row.pid) &&
			/playwright(\.js)?\s+test(\s|$)/.test(row.command) &&
			!/test-server/.test(row.command) &&
			// `npm exec playwright test` and `yarn playwright test` start the runner: it is the run.
			// A shell holds the whole command line too (and a pipe makes a copy of it): not a run either.
			!/^(npm|npx|yarn|pnpm|sh|bash|zsh|dash|fish)$/.test(
				row.command.trim().split(/\s+/)[0].split("/").pop()
			)
	);
};

/** Stops this run, with a clear message, when another one is going on this machine. */
export const assertNoOtherRun = () => {
	if (process.env.E2E_ALLOW_PARALLEL === "1" || process.env.CI) return;
	const [other] = otherRuns();
	if (!other) return;
	throw new Error(
		`Another Playwright run is going on this machine (process ${other.pid}, started ${other.started}).\n` +
			"Two runs on one site make the read-only numbers wrong, and the second clears test-results while the first still writes to it.\n" +
			"Wait for the other run to finish, or stop it. Set E2E_ALLOW_PARALLEL=1 to run anyway."
	);
};
