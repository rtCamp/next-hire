import fs from "fs";
import path from "path";
import { hasCredentials } from "../utils/roles";
import { authPath } from "../utils/authPaths";
import { deleteDocument, getDocList, removeDocument } from "../utils/api/apiClient";

// Each created record is written to data/created/<run id>.<runner pid>.ndjson, and a record a test
// deleted gets a line with `deleted: true`. The file lets the teardown, or a later run, delete what
// a crash left behind. The pid tells a later run whether the run is still going: it never deletes a
// live run's records. Frappe hands a deleted number to the next record, so an entry also holds the
// record's `creation` time: a record with the same name but another creation is not ours.
export const CREATED_DIR = path.resolve(__dirname, "../data/created");

const POOL_SIZE = 6;
const MAX_PASSES = 4;

const runnerPid = () => process.env.E2E_RUN_PID || String(process.pid);

const manifestPath = (id) => path.join(CREATED_DIR, `${id}.${runnerPid()}.ndjson`);

const isProcessAlive = (pid) => {
	try {
		process.kill(Number(pid), 0);
		return true;
	} catch (err) {
		// EPERM means the process exists but belongs to someone else.
		return err.code === "EPERM";
	}
};

const append = (id, entry) => {
	fs.mkdirSync(CREATED_DIR, { recursive: true });
	fs.appendFileSync(manifestPath(id), `${JSON.stringify(entry)}\n`);
};

/** One small append is safe across workers. */
export const recordCreated = (id, entry) => append(id, entry);

/** Marks a record as deleted, so the teardown does not look for it again. */
export const recordDeleted = (id, entry) => append(id, { ...entry, deleted: true });

const entryKey = ({ doctype, name, creation }) => `${doctype}\u0000${name}\u0000${creation ?? ""}`;

/** The entries still to delete, newest first. A `deleted` line cancels the entry before it. */
const readLive = (file) => {
	let text;
	try {
		text = fs.readFileSync(file, "utf-8");
	} catch (err) {
		// Another run's sweep may delete the file between the listing and the read.
		if (err.code === "ENOENT") return [];
		throw err;
	}
	const live = new Map();
	for (const line of text.split("\n").filter(Boolean)) {
		const entry = JSON.parse(line);
		if (entry.deleted) live.delete(entryKey(entry));
		else live.set(entryKey(entry), entry);
	}
	return [...live.values()].reverse();
};

/** The Administrator when there is one (the other roles may lack the right to delete), else the creator. */
export const deleteRoleFor = (createdBy) => (hasCredentials("admin") ? "admin" : createdBy);

/** Runs `worker` over `items`, `limit` at a time. */
const inPool = async (items, limit, worker) => {
	const queue = [...items];
	await Promise.all(
		Array.from({ length: Math.min(limit, queue.length) }, async () => {
			while (queue.length) await worker(queue.shift());
		})
	);
};

/**
 * Frappe refuses to delete an Interview while a Calendar Event points at it, and scheduling or
 * rescheduling through the app makes one. Deletes those Events first. Tries the deleting role,
 * then the creator, because an Event can be private to the user who made it.
 */
const removeInterviewEvents = async (interview, roles) => {
	for (const role of new Set(roles)) {
		if (!fs.existsSync(authPath(role, true))) continue;
		try {
			const events = await getDocList(
				"Event",
				[
					["reference_doctype", "=", "Interview"],
					["reference_docname", "=", interview],
				],
				{ role, fields: ["name"] }
			);
			for (const { name } of events) await deleteDocument("Event", name, { role });
		} catch (err) {
			console.warn(`Could not clear the Events of ${interview} as ${role}: ${err.message}`);
		}
	}
};

/**
 * Deletes records, a few at a time. A record that another one still points at is tried again
 * on a later pass, once that one is gone. Returns what was deleted and what survived.
 */
export const deleteEntries = async (entries) => {
	let pending = entries;
	const left = [];
	const deleted = [];
	for (let pass = 1; pass <= MAX_PASSES && pending.length; pass++) {
		const retry = [];
		await inPool(pending, POOL_SIZE, async (entry) => {
			const role = deleteRoleFor(entry.role);
			if (!fs.existsSync(authPath(role, true))) {
				left.push(entry);
				return;
			}
			try {
				if (entry.doctype === "Interview" && pass === 1) {
					await removeInterviewEvents(entry.name, [role, entry.role]);
				}
				const result = await removeDocument(entry.doctype, entry.name, {
					role,
					creation: entry.creation,
				});
				if (result.deleted) {
					deleted.push(entry);
					return;
				}
				if (/LinkExistsError/.test(result.reason)) {
					retry.push(entry);
					return;
				}
				console.warn(`Could not delete ${entry.doctype} ${entry.name}: ${result.reason}`);
				left.push(entry);
			} catch (err) {
				console.warn(`Could not delete ${entry.doctype} ${entry.name}: ${err.message}`);
				left.push(entry);
			}
		});
		pending = retry;
	}
	for (const entry of pending) {
		console.warn(
			`Could not delete ${entry.doctype} ${entry.name}: still linked after ${MAX_PASSES} passes`
		);
		left.push(entry);
	}
	return { deleted, left };
};

/** Deletes what a manifest lists and rewrites the file with what survived. */
const cleanManifest = async (file) => {
	const { left } = await deleteEntries(readLive(file));
	if (left.length) {
		fs.writeFileSync(file, `${left.map((entry) => JSON.stringify(entry)).join("\n")}\n`);
	} else {
		fs.rmSync(file, { force: true });
	}
	return left;
};

export const cleanupRun = async (id) => {
	const file = manifestPath(id);
	if (!fs.existsSync(file)) return [];
	return cleanManifest(file);
};

/** Deletes what finished or crashed runs left behind. A run that is still going is left alone. */
export const sweepOldRuns = async (currentId) => {
	if (!fs.existsSync(CREATED_DIR)) return;
	for (const name of fs.readdirSync(CREATED_DIR)) {
		const match = name.match(/^(.+)\.(\d+)\.ndjson$/);
		if (!match || match[1] === currentId || isProcessAlive(match[2])) continue;
		const left = await cleanManifest(path.join(CREATED_DIR, name));
		console.log(
			left.length
				? `Earlier run ${name}: ${left.length} record(s) could not be deleted yet.`
				: `Earlier run ${name}: its leftover records were deleted.`
		);
	}
};
