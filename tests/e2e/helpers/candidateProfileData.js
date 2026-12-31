import { uniqueEmail, uniqueName } from "../utils/names";
import { createAsFirstAllowed } from "./masters";

// Data and files for the Candidate page tests. Builders for jobs and candidates live in
// hiringData.js: this file only adds what the profile side needs (resume files, reading the
// page's own endpoints, a Stage Log and Status Log read).

const API = "next_hire.api.candidate.";
const read = (api, method, args) =>
	api.callMethod(`${API}${method}`, args, { v2: true, httpMethod: "GET" });

/** The page's `get_candidate` answer, as the role of `api` sees it. */
export const candidateOf = (api, name) => read(api, "get_candidate", { name });
export const documentsOf = (api, name) => read(api, "get_documents", { name });
/** `kinds` is a list such as ["note"], like the page sends it. */
export const activityOf = (api, name, kinds) =>
	read(api, "get_activity", {
		name,
		limit: 50,
		...(kinds?.length ? { kinds: JSON.stringify(kinds) } : {}),
	});

/** The rows of Stage Log or Status Log of a candidate, oldest first (the page's source of truth). */
export const stageLogOf = (api, name) =>
	api.getDocList("Stage Log", [["applicant", "=", name]], {
		fields: ["from_stage", "to_stage", "changed_by", "changed_on"],
		orderBy: "changed_on asc, creation asc",
	});
export const statusLogOf = (api, name) =>
	api.getDocList("Status Log", [["applicant", "=", name]], {
		fields: ["from_status", "to_status", "changed_by", "changed_on"],
		orderBy: "changed_on asc, creation asc",
	});

/** A job and a candidate on it. `job` and `candidate` take the options of the two builders. */
export const seedCandidate = async (hiring, { job = {}, candidate = {} } = {}) => {
	const opening = await hiring.createJob(job);
	const applicant = await hiring.createApplicant({ job: opening, ...candidate });
	return { job: opening, applicant };
};

/**
 * A job with no stages and a candidate on it, or null when the site refuses such a job (the
 * careers app answers "Add at least one stage"): the caller skips the test then.
 */
export const seedWithoutStages = async (hiring) => {
	let job;
	try {
		job = await hiring.createJob({ stages: [] });
	} catch (error) {
		if (/Add at least one stage/.test(error.message)) return null;
		throw error;
	}
	return { job, applicant: await hiring.createApplicant({ job }) };
};

/** Writes fields of the candidate through the API (what a prior edit would have saved). */
export const setFields = (api, name, fields) => api.updateDocument("Job Applicant", name, fields);

// ---- Resume files (made in memory, handed to the file chooser as buffers) ----

const textOf = (skills) => `Resume\n${skills.join("\n")}\n`;

/** A one page PDF with plain text lines, valid enough for pypdf. */
const pdfBuffer = (lines) => {
	const stream = `BT /F1 12 Tf 20 170 Td 14 TL ${lines
		.map((line) => `(${line.replace(/[()\\]/g, "")}) Tj T*`)
		.join(" ")} ET`;
	const objects = [
		"<< /Type /Catalog /Pages 2 0 R >>",
		"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
		"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
		`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
	];
	let body = "%PDF-1.4\n";
	const offsets = objects.map((object, index) => {
		const at = body.length;
		body += `${index + 1} 0 obj\n${object}\nendobj\n`;
		return at;
	});
	const xref = body.length;
	body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	for (const at of offsets) body += `${String(at).padStart(10, "0")} 00000 n \n`;
	body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
	return Buffer.from(body, "latin1");
};

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c >>> 0;
});
const crc32 = (buffer) => {
	let crc = 0xffffffff;
	for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
	return (crc ^ 0xffffffff) >>> 0;
};

/** A zip with every entry stored (no compression): enough for a DOCX or an ODT. */
const zipBuffer = (entries) => {
	const parts = [];
	const central = [];
	let offset = 0;
	for (const [name, text] of entries) {
		const data = Buffer.from(text, "utf8");
		const nameBytes = Buffer.from(name, "utf8");
		const crc = crc32(data);
		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(20, 4);
		local.writeUInt32LE(crc, 14);
		local.writeUInt32LE(data.length, 18);
		local.writeUInt32LE(data.length, 22);
		local.writeUInt16LE(nameBytes.length, 26);
		parts.push(local, nameBytes, data);
		const entry = Buffer.alloc(46);
		entry.writeUInt32LE(0x02014b50, 0);
		entry.writeUInt16LE(20, 4);
		entry.writeUInt16LE(20, 6);
		entry.writeUInt32LE(crc, 16);
		entry.writeUInt32LE(data.length, 20);
		entry.writeUInt32LE(data.length, 24);
		entry.writeUInt16LE(nameBytes.length, 28);
		entry.writeUInt32LE(offset, 42);
		central.push(entry, nameBytes);
		offset += 30 + nameBytes.length + data.length;
	}
	const directory = Buffer.concat(central);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(entries.length, 8);
	end.writeUInt16LE(entries.length, 10);
	end.writeUInt32LE(directory.length, 12);
	end.writeUInt32LE(offset, 16);
	return Buffer.concat([...parts, directory, end]);
};

const docxBuffer = (lines) =>
	zipBuffer([
		[
			"[Content_Types].xml",
			'<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
		],
		[
			"_rels/.rels",
			'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
		],
		[
			"word/document.xml",
			`<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${lines
				.map((line) => `<w:p><w:r><w:t>${line}</w:t></w:r></w:p>`)
				.join("")}</w:body></w:document>`,
		],
	]);

const odtBuffer = (lines) =>
	zipBuffer([
		["mimetype", "application/vnd.oasis.opendocument.text"],
		[
			"META-INF/manifest.xml",
			'<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>',
		],
		[
			"content.xml",
			`<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.2"><office:body><office:text>${lines
				.map((line) => `<text:p>${line}</text:p>`)
				.join("")}</office:text></office:body></office:document-content>`,
		],
	]);

const TYPES = {
	pdf: { mime: "application/pdf", make: pdfBuffer },
	docx: {
		mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
		make: docxBuffer,
	},
	odt: { mime: "application/vnd.oasis.opendocument.text", make: odtBuffer },
	txt: { mime: "text/plain", make: (lines) => Buffer.from(textOf(lines), "utf8") },
};

/**
 * A small resume of `kind` (pdf, docx, odt or txt) that names `skills`, as a file chooser
 * payload: `{ name, mimeType, buffer }`. The name is unique, so two uploads never collide.
 */
export const resumeFile = (kind = "pdf", skills = ["E2E Skill"]) => {
	const { mime, make } = TYPES[kind];
	const label = uniqueName("resume").replace(/[^A-Za-z0-9]+/g, "-");
	return { name: `${label}.${kind}`, mimeType: mime, buffer: make(skills) };
};

/**
 * Attaches a private file to the candidate as the server would after an upload (a File
 * record with its content), and optionally makes it the resume. Returns the File row.
 */
export const attachFile = async (seed, api, applicant, file, { asResume = false } = {}) => {
	const row = await seed.create("File", {
		file_name: file.name,
		attached_to_doctype: "Job Applicant",
		attached_to_name: applicant,
		is_private: 1,
		content: file.buffer.toString("base64"),
		decode: 1,
	});
	if (asResume) await setFields(api, applicant, { resume_attachment: row.file_url });
	return row;
};

/** Tracks the files the app attached (an upload from the page), so they are deleted first. */
export const trackFilesOf = (seed, applicant) =>
	seed.trackWhere("File", [
		["attached_to_doctype", "=", "Job Applicant"],
		["attached_to_name", "=", applicant],
	]);

/** A link to a file that is not there (a 404 from the site), made unique by the caller's name. */
export const missingFileUrl = (kind = "public") =>
	`/${kind === "private" ? "private/" : ""}files/${uniqueName("missing-resume").replace(
		/[^A-Za-z0-9]+/g,
		"-"
	)}.pdf`;

/** A fresh address for a candidate that needs a known email. */
export const freshEmail = () => uniqueEmail("profile");

/** Today's date in the browser (the page measures "days in stage" on it), "YYYY-MM-DD". */
export const browserToday = (page) => page.evaluate(() => new Date().toLocaleDateString("en-CA"));

/** Whole days from `since` ("YYYY-MM-DD ...") to the browser's `today`, as the Time in stage tile counts them. */
export const daysBetween = (since, today) =>
	Math.max(
		Math.round(
			(new Date(`${today}T00:00:00`) - new Date(`${since.slice(0, 10)}T00:00:00`)) / 86400000
		),
		0
	);

/**
 * A job whose second stage (Offer) has a candidate email template, and the template. The template
 * is made by the first role that may (it is tracked before the job, so it is deleted after it).
 * The candidate starts in the first stage, which has no email.
 */
export const stageEmailJob = async (hiring, seed, api) => {
	const masters = await hiring.masters();
	const subject = uniqueName("Stage mail subject");
	const name = uniqueName("Stage mail");
	const { doc, role } = await createAsFirstAllowed(api, "Email Template", {
		__newname: name,
		name,
		subject,
		response: "<p>Hello from the E2E suite</p>",
	});
	seed.track("Email Template", doc.name, role, doc.creation);
	const job = await hiring.createJob({
		stages: [
			{ stage: masters.stages.applied },
			{ stage: masters.stages.offer, candidate_email_template: doc.name },
		],
	});
	return {
		job,
		template: doc,
		subject,
		stage: masters.stages.offer,
		first: masters.stages.applied,
	};
};

/** "Nov 17" (with the year when it is not this year): the page's short date for "YYYY-MM-DD" or "YYYY-MM-DD HH:MM:SS". */
export const shortDateLabel = (value) => {
	const date = new Date(value.length <= 10 ? `${value}T00:00:00` : value.replace(" ", "T"));
	return date.toLocaleDateString("en-US", {
		month: "short",
		day: "numeric",
		year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
	});
};

/** "3 days of 5", "1 day of 5": the Time in stage text. */
export const daysOfLimit = (days, limit) => `${days} ${days === 1 ? "day" : "days"} of ${limit}`;

/** The bar's color by README: green under 60 percent of the limit, orange up to it, red over it. */
export const barColor = (days, limit) => {
	if (days > limit) return "red";
	return days / limit >= 0.6 ? "orange" : "green";
};

/** A file size as the Documents tab writes it ("19 B", "1.2 KB"). */
export const sizeLabel = (bytes) => {
	if (bytes < 1024) return `${bytes} B`;
	const kb = bytes / 1024;
	return `${kb.toFixed(kb < 10 ? 1 : 0)} KB`;
};

/**
 * The text of an activity line: "<who> <what> <from> <to>". The two badges and the arrow between
 * them have no space in the page's text, so any spacing (or none) matches.
 */
export const activityLine = (who, what, from, to) => {
	const esc = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	return new RegExp(`${esc(who)}\\s*${esc(what)}\\s*${esc(from)}\\s*${esc(to)}`);
};
