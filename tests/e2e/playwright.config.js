// @ts-check
const { defineConfig, devices } = require("@playwright/test");
const path = require("path");

require("dotenv").config({ path: path.resolve(__dirname, ".env"), quiet: true });

// Raise TEST_TIMEOUT_FACTOR on a slow runner.
const TIMEOUT_FACTOR = Number(process.env.TEST_TIMEOUT_FACTOR || (process.env.CI ? 3 : 2));

// 1440 x 900 is the base size of every test.
const desktop = {
	...devices["Desktop Chrome"],
	viewport: { width: 1440, height: 900 },
};

// A project that sets its own `grep` (the read-only ones) gets that one, and not the `--grep` of the command
// line. So a run with `--grep @pr` would still run every read-only test. This reads the command line's
// `--grep` (or `-g`) and adds it to the read-only projects' own, so one `--grep` reaches every phase.
const commandLineGrep = () => {
	const args = process.argv;
	for (let i = 0; i < args.length; i++) {
		if (args[i] === "--grep" || args[i] === "-g") return args[i + 1];
		if (args[i].startsWith("--grep=")) return args[i].slice("--grep=".length);
	}
	return undefined;
};
// The read-only projects take the `--grep` as words, such as `@pr`, or `@pr|@smoke` for either: each
// alternative is escaped, so a regular expression in it matches literally there.
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const readonlyGrep = () => {
	const asked = commandLineGrep();
	if (!asked) return /@readonly/;
	const pattern = asked
		.replace(/^\/(.*)\/[a-z]*$/, "$1")
		.split("|")
		.map(escapeRegExp)
		.join("|");
	// Both must match, in any order.
	return new RegExp(`^(?=.*@readonly)(?=.*(?:${pattern}))`, "i");
};

const ROLES = ["hr-manager", "hr-user", "interviewer", "interviewer2", "interviewer3"];

const roleProject = (role, extra) => ({
	testDir: `./specs/${role}`,
	use: { ...desktop },
	metadata: { TEST_ROLE: role },
	...extra,
});

module.exports = defineConfig({
	globalSetup: "./globals/globalSetup.js",
	globalTeardown: "./globals/globalTeardown.js",

	// Both scale together, so a longer expect timeout does not become a test timeout.
	timeout: 40000 * TIMEOUT_FACTOR,
	expect: { timeout: 5000 * TIMEOUT_FACTOR },

	testDir: "./specs",
	outputDir: "test-results",
	fullyParallel: true,
	forbidOnly: !!process.env.CI,

	// One retry on CI. The workflow fails a test that needed it (--fail-on-flaky-tests).
	retries: process.env.CI ? 1 : 0,

	// A shared staging site, so few workers.
	workers: Number(process.env.E2E_WORKERS || 4),

	maxFailures: process.env.CI ? 10 : undefined,

	reporter: [
		["html", { open: "never", outputFolder: "playwright-report" }],
		["json", { outputFile: "results.json" }],
		["list"],
		[
			"allure-playwright",
			{
				resultsDir: "allure-results",
				detail: true,
			},
		],
	],

	use: {
		baseURL: (process.env.BASE_URL || "").replace(/\/+$/, ""),
		timezoneId: process.env.E2E_TIMEZONE || undefined,
		trace: "retain-on-failure",
		// The whole page, so the failing part shows even when it is below the fold.
		screenshot: { mode: "only-on-failure", fullPage: true },
		video: "retain-on-failure",
		launchOptions: {
			slowMo: Number(process.env.SLOW_MO || 0),
		},
	},

	// Three phases, in order. A project starts only when the projects it depends on passed.
	projects: [
		// 1. Smoke: the app is up and the Setup lists work. If it fails, nothing else runs.
		{
			name: "smoke-chromium",
			testDir: "./specs/smoke",
			use: { ...desktop },
			metadata: { TEST_ROLE: "hr-manager" },
		},
		// 2. Tests tagged @readonly change nothing. They compare numbers that cover the whole
		//    site (tiles, counts) with Desk, so no test that changes data may run beside them.
		...ROLES.map((role) =>
			roleProject(role, {
				name: `${role}-readonly`,
				grep: readonlyGrep(),
				dependencies: ["smoke-chromium"],
			})
		),
		// 3. Every other test. It creates its own data and checks only that data.
		...ROLES.map((role) =>
			roleProject(role, {
				name: `${role}-chromium`,
				grepInvert: /@readonly/,
				dependencies: ROLES.map((name) => `${name}-readonly`),
			})
		),
	],
});
