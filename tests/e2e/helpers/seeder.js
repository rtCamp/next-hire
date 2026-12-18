import { runId } from "../utils/names";
import { createDocument, getDocList, submitDocument } from "../utils/api/apiClient";
import { deleteEntries, recordCreated, recordDeleted } from "./cleanupHelper";

/**
 * Creates records through the API and deletes them when the test ends, pass or fail.
 * Use the `seed` fixture, not this class directly.
 */
export class Seeder {
	/** @param {string} role The role that creates records unless a call says otherwise. */
	constructor(role) {
		this.role = role;
		this.items = [];
	}

	/**
	 * Remembers a record for cleanup and writes it to the run's file. Pass `creation` when you
	 * have it: Frappe hands a deleted number to the next record, and `creation` tells them apart.
	 */
	track(doctype, name, role = this.role, creation) {
		this.items.push({ doctype, name, role, creation });
		recordCreated(runId(), { doctype, name, role, creation });
	}

	async create(doctype, data, { role = this.role } = {}) {
		const doc = await createDocument(doctype, data, { role });
		this.track(doctype, doc.name, role, doc.creation);
		return doc;
	}

	async submit(doctype, name, { role = this.role } = {}) {
		return submitDocument(doctype, name, { role });
	}

	/** Finds the records the app made (filter on a unique name), tracks them and returns the rows. */
	async trackWhere(doctype, filters, { role = this.role, fields = ["name"] } = {}) {
		const rows = await getDocList(doctype, filters, {
			role,
			fields: [...new Set([...fields, "creation"])],
		});
		for (const row of rows) this.track(doctype, row.name, role, row.creation);
		return rows;
	}

	/** Deletes everything tracked, newest first, a few at a time. What survives is left for the teardown. */
	async cleanup() {
		const { deleted, left } = await deleteEntries([...this.items].reverse());
		for (const { doctype, name, creation } of deleted) {
			recordDeleted(runId(), { doctype, name, creation });
		}
		if (left.length) {
			const names = left.map(({ doctype, name }) => `${doctype} ${name}`).join("\n  ");
			console.warn(`Left for the teardown to delete:\n  ${names}`);
		}
	}
}
