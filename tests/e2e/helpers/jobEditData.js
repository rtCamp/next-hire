import zlib from "zlib";
import { uniqueEmail, uniqueName } from "../utils/names";

// Data helpers for the Job page's edit side: small upload files made in memory (so nothing
// sits on disk and every run has its own emails) and readers for what the page saved.

const crc = (buffer) => zlib.crc32(buffer);

/** A zip with every entry stored (no compression): enough for a DOCX or XLSX. */
const zip = (entries) => {
	const files = [];
	const central = [];
	let offset = 0;
	for (const [name, text] of Object.entries(entries)) {
		const data = Buffer.from(text, "utf8");
		const path = Buffer.from(name, "utf8");
		const header = Buffer.alloc(30);
		header.writeUInt32LE(0x04034b50, 0);
		header.writeUInt16LE(20, 4);
		header.writeUInt32LE(crc(data), 14);
		header.writeUInt32LE(data.length, 18);
		header.writeUInt32LE(data.length, 22);
		header.writeUInt16LE(path.length, 26);
		files.push(header, path, data);
		const entry = Buffer.alloc(46);
		entry.writeUInt32LE(0x02014b50, 0);
		entry.writeUInt16LE(20, 4);
		entry.writeUInt16LE(20, 6);
		entry.writeUInt32LE(crc(data), 16);
		entry.writeUInt32LE(data.length, 20);
		entry.writeUInt32LE(data.length, 24);
		entry.writeUInt16LE(path.length, 28);
		entry.writeUInt32LE(offset, 42);
		central.push(entry, path);
		offset += header.length + path.length + data.length;
	}
	const size = central.reduce((sum, part) => sum + part.length, 0);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(Object.keys(entries).length, 8);
	end.writeUInt16LE(Object.keys(entries).length, 10);
	end.writeUInt32LE(size, 12);
	end.writeUInt32LE(offset, 16);
	return Buffer.concat([...files, ...central, end]);
};

const xml = (text) =>
	String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A one page PDF that shows `lines` as text (the app reads it with pypdf). */
export const pdfBuffer = (lines) => {
	const escape = (text) => text.replace(/[\\()]/g, "\\$&");
	const content = [
		"BT",
		"/F1 12 Tf",
		"16 TL",
		"72 720 Td",
		...lines.map((line) => `(${escape(line)}) Tj T*`),
		"ET",
	].join("\n");
	const objects = [
		"<< /Type /Catalog /Pages 2 0 R >>",
		"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
		"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
		`<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
	];
	let pdf = "%PDF-1.4\n";
	const offsets = [];
	objects.forEach((body, index) => {
		offsets.push(Buffer.byteLength(pdf));
		pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
	});
	const table = Buffer.byteLength(pdf);
	pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	pdf += offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("");
	pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`;
	return Buffer.from(pdf, "latin1");
};

/** A DOCX with one paragraph per line (the app reads word/document.xml). */
export const docxBuffer = (lines) =>
	zip({
		"[Content_Types].xml":
			'<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
		"_rels/.rels":
			'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
		"word/document.xml": `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${lines
			.map((line) => `<w:p><w:r><w:t>${xml(line)}</w:t></w:r></w:p>`)
			.join("")}</w:body></w:document>`,
	});

/** A CSV with quoted cells. `rows` is a list of lists, the first one the column names. */
export const csvText = (rows) =>
	`${rows
		.map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
		.join("\n")}\n`;

/** An XLSX with one sheet of inline strings. `rows` is a list of lists, the first one the column names. */
export const xlsxBuffer = (rows) => {
	const letter = (index) => String.fromCharCode(65 + index);
	const sheet = rows
		.map(
			(row, r) =>
				`<row r="${r + 1}">${row
					.map(
						(cell, c) =>
							`<c r="${letter(c)}${r + 1}" t="inlineStr"><is><t>${xml(
								cell
							)}</t></is></c>`
					)
					.join("")}</row>`
		)
		.join("");
	return zip({
		"[Content_Types].xml":
			'<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
		"_rels/.rels":
			'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
		"xl/workbook.xml":
			'<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>',
		"xl/_rels/workbook.xml.rels":
			'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
		"xl/worksheets/sheet1.xml": `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheet}</sheetData></worksheet>`,
	});
};

/** The shape `setInputFiles` takes. */
export const upload = (name, mimeType, buffer) => ({
	name,
	mimeType,
	buffer: Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer, "utf8"),
});

/** A resume PDF or DOCX of a person with a unique email: the name line has letters only, as the reader needs. */
export const resumeFile = ({
	kind = "pdf",
	name = "Quentin Samplewright",
	email = uniqueEmail("resume"),
	phone = "+91 98765 43210",
	skills = [],
} = {}) => {
	const lines = [name, email, phone, "Senior engineer at Samplesoft", ...skills];
	const file =
		kind === "pdf"
			? upload(`${uniqueName("resume")}.pdf`, "application/pdf", pdfBuffer(lines))
			: upload(
					`${uniqueName("resume")}.docx`,
					"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
					docxBuffer(lines)
			  );
	return { file, email, name, phone };
};

/** The columns the import template has, in the template's order. */
export const TEMPLATE_COLUMNS = [
	"Full name",
	"Email",
	"Phone",
	"Country",
	"Current title",
	"Current company",
	"Resume link",
	"Source",
	"Notes",
];

/** The Job Applicants of a job, as the API holds them, newest first. */
export const applicantsOf = (api, job, fields = ["name", "applicant_name", "email_id"]) =>
	api.getDocList("Job Applicant", [["job_title", "=", job]], {
		fields,
		orderBy: "creation desc",
	});

/** The name of the Job Opening whose title is `title`: a title edit may rename the job. */
export const jobNamed = async (api, title) => {
	const [row] = await api.getDocList("Job Opening", [["job_title", "=", title]], {
		fields: ["name"],
		limit: 1,
	});
	return row?.name;
};
