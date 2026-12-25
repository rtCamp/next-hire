"""Reads a resume file's text and skills. A .doc file cannot be read without more libraries."""

import html
import io
import re

import frappe
from frappe import _

from next_hire.utils.applicant_match import process_applicant
from next_hire.utils.constants import FILE, SKILL
from next_hire.utils.document_text import odt_text, read_zip_member, rtf_text
from next_hire.utils.rematch import enqueue_rematch_all, enqueue_rematch_open_jobs, rematch_job

# Text kept on the applicant. A resume is a few pages; this keeps a runaway file small.
MAX_TEXT_LENGTH = 100_000
MAX_PDF_PAGES = 20
# DOCX elements that end a line, and the tab.
DOCX_LINE_END = re.compile(r"</w:p>|<w:(?:br|cr)\b[^>]*/>")
DOCX_TAB = re.compile(r"<w:tab\b[^>]*/>")


def read_resume(file_url: str | None) -> tuple[str, list[dict]]:
	"""Text of an attached resume and its flags; empty when there is none or it cannot be read."""
	from next_hire.utils.resume_check import check_resume

	if not file_url:
		return "", []
	name = frappe.db.get_value(FILE, {"file_url": file_url}, "name")
	if not name:
		return "", []
	try:
		content = file_bytes(file_url, frappe.get_doc(FILE, name).get_content())
		text = extract_text(file_url, content)
	except Exception:
		frappe.log_error(f"Next Hire: could not read the resume {file_url}")
		return "", []
	text = re.sub(r"[ \t]+", " ", text)
	text = re.sub(r"\n\s*\n+", "\n\n", text).strip()[:MAX_TEXT_LENGTH]
	return text, check_resume(file_url, content, text)


def extract_text(file_url: str, content: bytes | str) -> str:
	content = file_bytes(file_url, content)
	extension = file_extension(file_url)
	if extension == "rtf":
		return rtf_text(content)
	if isinstance(content, str):
		return content
	if extension == "pdf" or content[:4] == b"%PDF":
		from pypdf import PdfReader

		reader = PdfReader(io.BytesIO(content))
		return "\n".join(page.extract_text() or "" for page in reader.pages[:MAX_PDF_PAGES])
	if extension == "docx":
		xml = read_zip_member(content, "word/document.xml").decode("utf-8", "ignore")
		xml = DOCX_LINE_END.sub("\n", xml)
		xml = DOCX_TAB.sub("\t", xml)
		return html.unescape(re.sub(r"<[^>]+>", "", xml))
	if extension == "odt":
		return odt_text(content)
	if extension in ("txt", "md", ""):
		return content.decode("utf-8", "ignore")
	return ""


def file_bytes(file_url: str, content: bytes | str) -> bytes | str:
	"""`File.get_content` decodes a plain-ASCII PDF or DOCX into a string: give it back its bytes."""
	if isinstance(content, str) and (
		file_extension(file_url) in ("pdf", "docx", "odt") or content.startswith("%PDF")
	):
		return content.encode("latin-1", "replace")
	return content


def validate_resume_type(doc) -> None:
	"""Refuse a .doc as a new resume; a new applicant is let in, so no application is lost."""
	if doc.is_new() or not doc.has_value_changed("resume_attachment"):
		return
	if doc.resume_attachment and file_extension(doc.resume_attachment) == "doc":
		frappe.throw(
			_("Next Hire cannot read a .doc resume. Save it as PDF or DOCX and upload it again."),
			title=_("Resume type not supported"),
		)


def validate_resume_access(doc) -> None:
	"""Its text is copied onto the applicant. A website applicant (Guest) uploads their own file."""
	if frappe.session.user == "Guest" or not doc.resume_attachment:
		return
	if not doc.has_value_changed("resume_attachment"):
		return
	files = frappe.get_all(FILE, filters={"file_url": doc.resume_attachment}, pluck="name")
	if files and not any(frappe.get_doc(FILE, name).has_permission("read") for name in files):
		frappe.throw(
			_("You cannot read the resume {0}").format(doc.resume_attachment), frappe.PermissionError
		)


def file_extension(file_url: str) -> str:
	return file_url.rsplit(".", 1)[-1].lower() if "." in file_url else ""


def find_skills(text: str) -> list[str]:
	"""Skill records named in the text as whole words, case-insensitive."""
	if not text:
		return []
	lowered = text.lower()
	found = []
	for skill in all_skills():
		term = skill.lower().strip()
		if term and re.search(rf"(?<![\w+#.]){re.escape(term)}(?![\w+#])", lowered):
			found.append(skill)
	return found


def all_skills() -> list[str]:
	return frappe.get_all(SKILL, pluck="name", order_by="name asc")


def applicant_skills(doc) -> list[str]:
	return [line.strip() for line in (doc.get("custom_nh_skills") or "").splitlines() if line.strip()]


# Kept one release, with the process_applicant and rematch imports, for jobs queued before the split.
def enqueue_rematch_active() -> None:
	enqueue_rematch_open_jobs(active_only=True)
