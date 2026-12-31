#!/usr/bin/env node
/**
 * Shows which .env values are filled in. It never prints a value.
 * Exits 1 when a login for a full run is missing or incomplete, or a password would be cut short.
 *
 *   yarn e2e:env
 */
const fs = require("fs");
const path = require("path");
const dotenv = require("dotenv");

const file = path.resolve(__dirname, "../.env");
if (!fs.existsSync(file)) {
	console.error(".env not found. Make it with:  cp .env.example .env");
	process.exit(1);
}
const raw = fs.readFileSync(file, "utf8");
const values = dotenv.parse(raw);
const has = (key) => Boolean(values[key] && values[key].trim());

// [label, variable prefix, needed for a full run]. Keep in step with utils/roles.js.
const roles = [
	["HR Manager", "HR_MANAGER", true],
	["HR User", "HR_USER", true],
	["Interviewer", "INTERVIEWER", true],
	["Interviewer 2", "INTERVIEWER2", true],
	["Interviewer 3", "INTERVIEWER3", true],
	["HR Recruiter", "RECRUITER", false],
	["Interviewer with Salary Access", "INTERVIEWER_SALARY", false],
	["Administrator", "ADMIN", false],
];

let problems = 0;
const line = (label, text) => console.log(`${label.padEnd(42)} ${text}`);

// An unquoted # ends the value. A # after a space is a comment on purpose.
const cutShort = new Set();
for (const text of raw.split("\n")) {
	const match = text.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
	if (!match) continue;
	const [, key, rest] = match;
	if (!/^["'`]/.test(rest) && /\S#/.test(rest)) cutShort.add(key);
}

console.log("");
line("Site", has("BASE_URL") ? `set (${values.BASE_URL})` : "MISSING BASE_URL");
if (!has("BASE_URL")) problems += 1;
console.log("");

for (const [label, prefix, needed] of roles) {
	const missing = ["EMAIL", "PASS", "NAME"]
		.map((suffix) => `${prefix}_${suffix}`)
		.filter((key) => !has(key));
	const filled = 3 - missing.length;
	let state;
	if (!missing.length) state = "ready";
	else if (!filled) state = needed ? "NOT FILLED IN" : "not set (optional)";
	else state = `INCOMPLETE, missing ${missing.join(", ")}`;
	if (needed && missing.length) problems += 1;
	if (!needed && filled && missing.length) problems += 1;
	line(`${label}${needed ? "" : " (optional)"}`, state);
}

for (const key of cutShort) {
	problems += 1;
	console.log(
		`\nWARNING ${key}: the value has a # and is not in quotes, so it is read only up to the #. Put it in double quotes.`
	);
}

console.log(
	problems
		? "\nNot ready: fix the lines marked above, then run this again."
		: "\nReady: every login for a full run is filled in."
);
process.exit(problems ? 1 : 0);
