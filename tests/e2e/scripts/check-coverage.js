#!/usr/bin/env node
/**
 * Checks the specs against data/inventory.json, the manual tests marked for automation.
 * Each one needs exactly one automated test, titled "<id>: ...". No id may repeat or be invented.
 *
 *   yarn e2e:coverage                 exit 1 on a duplicate or an unknown id
 *   yarn e2e:coverage --strict        also exit 1 when a test is missing
 *   yarn e2e:coverage --page home     list the missing tests of these pages (comma separated)
 */
const { execFileSync } = require("child_process");
const path = require("path");
const inventory = require("../data/inventory.json");

const root = path.resolve(__dirname, "..");
const args = process.argv.slice(2);
const strict = args.includes("--strict");
const pageArg = args.indexOf("--page");
const onlyPages = pageArg >= 0 ? args[pageArg + 1].split(",") : null;

// A test counts only if the suite loads, so read it from `playwright test --list`.
const listed = JSON.parse(
	execFileSync("npx", ["playwright", "test", "--list", "--reporter=json"], {
		cwd: root,
		encoding: "utf8",
		maxBuffer: 256 * 1024 * 1024,
		stdio: ["ignore", "pipe", "inherit"],
	})
);

if (listed.errors?.length) {
	console.error("Some spec files do not load:");
	for (const error of listed.errors) console.error(`  ${error.message}`);
	process.exit(1);
}

const found = new Map();
// One test may cover several report ids that repeat the same check: "H-70, H-109: ...".
const idPattern = /^([A-Z]+-N?\d+[a-z]?(?:, [A-Z]+-N?\d+[a-z]?)*):/;
// Tests beyond the report: smoke (SM-01), flows (FL-01, or FL-15a when one flow runs once per role or page) and new ones (H-N01).
const isAdded = (id) => /^(SM|FL)-\d+[a-z]?$|^[A-Z]+-N\d+$/.test(id);
const walk = (suite, project) => {
	for (const spec of suite.specs || []) {
		const ids = spec.title.match(idPattern)?.[1].split(", ");
		if (!ids) {
			console.error(`No test id in the title: "${spec.title}" (${spec.file})`);
			process.exitCode = 1;
			continue;
		}
		for (const id of ids) {
			const entries = found.get(id) || [];
			entries.push({ title: spec.title, file: spec.file });
			found.set(id, entries);
		}
	}
	for (const child of suite.suites || []) walk(child, project);
};
for (const suite of listed.suites) walk(suite);

const expected = inventory.filter((test) => test.auto === "To do" && test.st !== "Ignored");
const expectedIds = new Set(expected.map((test) => test.id));
const knownIds = new Set(inventory.map((test) => test.id));

let failed = false;

const duplicates = [...found].filter(([, entries]) => entries.length > 1);
for (const [id, entries] of duplicates) {
	failed = true;
	console.error(`Duplicate id ${id}: ${entries.map((entry) => entry.file).join(", ")}`);
}

const addedIds = [...found.keys()].filter(isAdded);
for (const id of found.keys()) {
	if (isAdded(id)) continue;
	if (!knownIds.has(id)) {
		failed = true;
		console.error(`Unknown id ${id}: it is not in data/inventory.json`);
	} else if (!expectedIds.has(id)) {
		const test = inventory.find((entry) => entry.id === id);
		failed = true;
		console.error(
			`${id} is automated but the inventory marks it "${test.auto}" / "${test.st}"`
		);
	}
}

const pages = [...new Set(expected.map((test) => test.page))].filter(
	(page) => !onlyPages || onlyPages.includes(page)
);
let missingTotal = 0;
let expectedTotal = 0;
console.log("\npage              expected  written  missing");
for (const page of pages) {
	const ids = expected.filter((test) => test.page === page).map((test) => test.id);
	const missing = ids.filter((id) => !found.has(id));
	expectedTotal += ids.length;
	missingTotal += missing.length;
	console.log(
		`${page.padEnd(17)} ${String(ids.length).padStart(8)} ${String(
			ids.length - missing.length
		).padStart(8)} ${String(missing.length).padStart(8)}`
	);
	if (missing.length && onlyPages) console.log(`  missing: ${missing.join(", ")}`);
}
console.log(
	`${"total".padEnd(17)} ${String(expectedTotal).padStart(8)} ${String(
		expectedTotal - missingTotal
	).padStart(8)} ${String(missingTotal).padStart(8)}`
);

console.log(`added beyond the report (smoke, flows, new): ${addedIds.length}`);

if (strict && missingTotal) failed = true;
process.exit(failed ? 1 : 0);
