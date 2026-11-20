"""Resume information: the text of the resume, the skills found in it, what the resume
hides or says to an AI (`next_hire.resume_check`), and the match score.

The resume is read from the applicant's `resume_attachment`: PDF, DOCX, ODT, RTF or
plain text (`next_hire.document_text` reads ODT and RTF). A legacy binary Word file
(.doc) cannot be read without more libraries, so a candidate's resume cannot be changed
to one (`validate_resume_type`); ask for a PDF or DOCX instead. Skills are the Skill records whose name appears in the text as a whole word. The match
score comes from `next_hire.matching`.

Parsing runs in the background after an applicant is created, or when the resume or
the designation changes. Results are written with `db.set_value`, so they do not start
another save.
"""

import io
import re
import zipfile

import frappe
from frappe import _
from frappe.utils import flt

from next_hire.constants import (
	FILE,
	JOB_APPLICANT,
	JOB_OPENING,
	JOB_OPENING_OPEN,
	SKILL,
)
from next_hire.document_text import odt_text, rtf_text
from next_hire.settings import closed_statuses

# Text kept on the applicant. A resume is a few pages; this keeps a runaway file small.
MAX_TEXT_LENGTH = 100_000
# Pages read from a PDF.
MAX_PDF_PAGES = 20


def on_applicant_update(doc, method=None) -> None:
	"""Parse again when the resume changes, and match again when the designation, the job
	or, while scoring with AI is on, a candidate field sent to the model changes."""
	from next_hire.ai import ai_settings

	# After insert, `has_value_changed` is always true. A new cover letter is checked for
	# instructions aimed at an AI, which reads the resume again (cheap).
	if doc.has_value_changed("resume_attachment") or doc.has_value_changed("cover_letter"):
		enqueue(doc.name, parse=True)
	elif doc.has_value_changed("designation") or doc.has_value_changed("job_title"):
		enqueue(doc.name, parse=False)
	elif (settings := ai_settings()) and any(
		doc.has_value_changed(field) for field in settings.candidate_fields
	):
		enqueue(doc.name, parse=False)


def on_job_update(doc, method=None) -> None:
	"""Match the job's candidates again when its required skills change, or, while scoring
	with AI is on, its status or any job field sent to the model (closed jobs are left out)."""
	from next_hire.ai import ai_settings, document_data
	from next_hire.constants import REQUIRED_SKILLS_FIELD

	before = doc.get_doc_before_save()
	if not before:
		return
	skills = [row.skill for row in doc.get(REQUIRED_SKILLS_FIELD) or []]
	changed = skills != [row.skill for row in before.get(REQUIRED_SKILLS_FIELD) or []]
	if not changed and (settings := ai_settings()):
		changed = doc.status != before.status or document_data(doc, settings.job_fields) != document_data(
			before, settings.job_fields
		)
	if changed:
		enqueue_rematch(doc.name)


# Candidates a rematch saves at a time, and how long a job's latest rematch is remembered.
REMATCH_BATCH = 100
REMATCH_REVISION_SECONDS = 24 * 60 * 60
# Model calls one rematch job makes before handing the rest to a new job: a model answer
# takes seconds, and a background job has a time limit.
REMATCH_CALLS_PER_JOB = 40


def enqueue_rematch(job: str, active_only: bool = False) -> None:
	"""Match a job's candidates again in the background, after the current transaction
	commits. Each request is a new revision, remembered in the cache; a run that sees a
	newer revision stops, since the newer run matches every candidate with the latest
	skills. So a skills edit during a run is never lost, which a deduplicated job would
	drop while the first run is still going. With `active_only`, Accepted and Rejected
	candidates are left out."""
	revision = frappe.generate_hash(length=10)
	frappe.db.after_commit.add(
		lambda: frappe.cache.set_value(_rematch_key(job), revision, expires_in_sec=REMATCH_REVISION_SECONDS)
	)
	frappe.enqueue(
		rematch_job,
		queue="long",
		job=job,
		revision=revision,
		active_only=active_only,
		enqueue_after_commit=True,
		job_id=f"next_hire:rematch:{job}:{revision}",
	)


def enqueue_rematch_active() -> None:
	"""Match the active candidates (not Accepted or Rejected) of every open job, one
	background job per job. After the required skills are filled on a new install or by
	the patch, so the candidates HR works with get a score without a run over every
	applicant the site ever had. The others are scored when their job, resume or
	designation changes, or all at once with `enqueue_rematch_all`."""
	for job in frappe.get_all(JOB_OPENING, filters={"status": JOB_OPENING_OPEN}, pluck="name"):
		enqueue_rematch(job, active_only=True)


def enqueue_rematch_all() -> None:
	"""Match every candidate of every job again, one background job per job. A manual
	run for a site that wants scores on closed jobs and past candidates too:

	    bench --site <site> execute next_hire.resume.enqueue_rematch_all

	It reads every Job Applicant row, so run it in a quiet hour on a large site."""
	for job in frappe.get_all(
		JOB_APPLICANT, filters={"job_title": ("is", "set")}, pluck="job_title", distinct=True
	):
		enqueue_rematch(job)


def enqueue_rematch_open_jobs() -> None:
	"""Match the candidates of every open job again, one background job per job. After the
	Match scoring settings change: scoring with AI leaves closed jobs out, so their
	candidates keep their match."""
	for job in frappe.get_all(JOB_OPENING, filters={"status": JOB_OPENING_OPEN}, pluck="name"):
		enqueue_rematch(job)


def rematch_job(
	job: str, revision: str | None = None, before: str | None = None, active_only: bool = False
) -> None:
	"""Match every candidate of a job again, or with `active_only` the ones not Accepted
	or Rejected, without reading their resumes again. A
	background job; it commits every REMATCH_BATCH candidates and after every model
	answer, so a large job keeps its progress if it fails (a score is only recalculated,
	so a partial run is safe), and it stops when a newer revision was asked for
	(`enqueue_rematch`). After REMATCH_CALLS_PER_JOB model calls it hands the candidates
	created before the last one (`before`) to a new job, so no job outlives its time limit."""
	# Newest first: with a daily limit on scoring with AI, recent applicants come first.
	filters = {"job_title": job}
	if active_only:
		filters["status"] = ("not in", closed_statuses())
	if before:
		filters["creation"] = ("<", before)
	applicants = frappe.get_all(
		JOB_APPLICANT, filters=filters, fields=["name", "creation"], order_by="creation desc"
	)
	calls = 0
	for count, row in enumerate(applicants, start=1):
		if count % REMATCH_BATCH == 1 and _superseded(job, revision):
			return
		process_applicant(row.name, parse=False)
		if frappe.flags.pop("next_hire_ai_called", None):
			calls += 1
			frappe.db.commit()
		elif count % REMATCH_BATCH == 0:
			frappe.db.commit()
		if calls >= REMATCH_CALLS_PER_JOB and count < len(applicants):
			frappe.enqueue(
				rematch_job,
				queue="long",
				job=job,
				revision=revision,
				before=row.creation,
				active_only=active_only,
				job_id=f"next_hire:rematch:{job}:{revision}:{count}",
			)
			return


def _rematch_key(job: str) -> str:
	return f"next_hire:rematch_revision:{job}"


def _superseded(job: str, revision: str | None) -> bool:
	"""A newer rematch of the job was asked for after this one."""
	latest = frappe.cache.get_value(_rematch_key(job))
	return bool(revision and latest and latest != revision)


def enqueue(applicant: str, parse: bool = True) -> None:
	frappe.enqueue(
		process_applicant,
		queue="long",
		applicant=applicant,
		parse=parse,
		enqueue_after_commit=True,
		job_id=f"next_hire:resume:{applicant}",
		deduplicate=True,
	)


def process_applicant(applicant: str, parse: bool = True) -> None:
	from next_hire.matching import calculate_match
	from next_hire.resume_check import check_text, clean_text

	doc = frappe.get_doc(JOB_APPLICANT, applicant)
	# A resume read before the checks existed (flags never stored) is read again once,
	# so hidden text does not stay in its skills or reach the model.
	parse = parse or bool(doc.custom_nh_resume_text and doc.custom_nh_resume_flags is None)
	values = {}
	if parse:
		text, flags = read_resume(doc.resume_attachment)
		flags += check_text(doc.cover_letter, "cover_letter")
		# Hidden text and words aimed at an AI count for nothing, the skills match included.
		skills = find_skills(clean_text(text, flags))
		values = {
			"custom_nh_resume_text": text or None,
			"custom_nh_skills": "\n".join(skills) or None,
			# "[]" when nothing was found: the resume was checked.
			"custom_nh_resume_flags": frappe.as_json(flags),
		}
		doc.update(values)
	match = calculate_match(doc)
	values.update(
		{
			"custom_nh_match_score": match["score"] or 0,
			"custom_nh_match_details": frappe.as_json(match["providers"]) if match["providers"] else None,
		}
	)
	# A rematch of every candidate writes only the ones whose result changed. A parse is
	# always written: `doc.update` above already holds its values, so they compare equal.
	if parse or any(_changed(doc.get(field), value) for field, value in values.items()):
		_write_results(applicant, values)


# Tries to write an applicant's results when another save changed the row first.
WRITE_ATTEMPTS = 3


def _write_results(applicant: str, values: dict) -> None:
	"""Write the parse and match results to the applicant.

	Reading the resume and asking the model can take seconds. If a user, another job or
	a rematch saves the same applicant in that time, MariaDB (11.6.2+, with
	`innodb_snapshot_isolation`) refuses the write: "Record has changed since last read"
	(1020). A commit before the write starts a new snapshot, and a refused write is tried
	again. The values are only parse and match results, so a later write does not remove
	a user's change. A commit, not a rollback: a rematch keeps earlier results in the
	same transaction."""
	for attempt in range(1, WRITE_ATTEMPTS + 1):
		frappe.db.commit()
		try:
			frappe.db.set_value(JOB_APPLICANT, applicant, values, update_modified=False)
			return
		except frappe.QueryDeadlockError:
			frappe.db.rollback()
			if attempt == WRITE_ATTEMPTS:
				raise


def _changed(stored, value) -> bool:
	"""A stored field value differs from the new one: numbers as numbers, JSON as data,
	empty as empty."""
	if isinstance(value, float) or isinstance(stored, float):
		return flt(stored) != flt(value)
	if isinstance(value, str) and value.startswith(("[", "{")):
		try:
			return frappe.parse_json(stored or "null") != frappe.parse_json(value)
		except ValueError:
			return True
	return (stored or None) != (value or None)


def resume_text(file_url: str | None) -> str:
	"""Plain text of an attached resume. Empty when there is none or it cannot be read."""
	return read_resume(file_url)[0]


def read_resume(file_url: str | None) -> tuple[str, list[dict]]:
	"""Plain text of an attached resume and the flags on it (`resume_check.check_resume`).
	Empty when there is none or it cannot be read."""
	from next_hire.resume_check import check_resume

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
	extension = _extension(file_url)
	if extension == "rtf":
		return rtf_text(content)
	if isinstance(content, str):
		return content
	if extension == "pdf" or content[:4] == b"%PDF":
		from pypdf import PdfReader

		reader = PdfReader(io.BytesIO(content))
		return "\n".join(page.extract_text() or "" for page in reader.pages[:MAX_PDF_PAGES])
	if extension == "docx":
		with zipfile.ZipFile(io.BytesIO(content)) as archive:
			xml = archive.read("word/document.xml").decode("utf-8", "ignore")
		xml = re.sub(r"</w:p>", "\n", xml)
		return re.sub(r"<[^>]+>", "", xml)
	if extension == "odt":
		return odt_text(content)
	if extension in ("txt", "md", ""):
		return content.decode("utf-8", "ignore")
	return ""


def file_bytes(file_url: str, content: bytes | str) -> bytes | str:
	"""`File.get_content` decodes a file that reads as UTF-8 into a string. A PDF or DOCX
	made of plain ASCII (a small one, or one written by a tool) comes back that way too:
	give it back its bytes, so it is read as a document and not as its source."""
	if isinstance(content, str) and (
		_extension(file_url) in ("pdf", "docx", "odt") or content.startswith("%PDF")
	):
		return content.encode("latin-1", "replace")
	return content


def validate_resume_type(doc) -> None:
	"""Job Applicant validate: refuse a legacy binary Word file (.doc) as the new resume
	of a candidate, since its text cannot be read for the skills and the match. A new
	applicant is let in, so an application from a careers form is never lost; its resume
	simply has no text."""
	if doc.is_new() or not doc.has_value_changed("resume_attachment"):
		return
	if doc.resume_attachment and _extension(doc.resume_attachment) == "doc":
		frappe.throw(
			_("Next Hire cannot read a .doc resume. Save it as PDF or DOCX and upload it again."),
			title=_("Resume type not supported"),
		)


def _extension(file_url: str) -> str:
	return file_url.rsplit(".", 1)[-1].lower() if "." in file_url else ""


def find_skills(text: str) -> list[str]:
	"""Skill records named in the text, as whole words, case-insensitive. In Skill order."""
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


@frappe.whitelist(methods=["POST"])
def refresh(name: str) -> None:
	"""Parse the resume and match again now, for the Recalculate action."""
	frappe.has_permission(JOB_APPLICANT, "write", doc=name, throw=True)
	enqueue(name, parse=True)


# Contact details a resume shows near its top, read by `resume_fields`.
EMAIL_PATTERN = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
PHONE_PATTERN = re.compile(r"\+?\d[\d\s().-]{8,}\d")
# A phone number has this many digits, with the country code.
PHONE_DIGITS = (10, 15)
# The name is looked for in the first lines only.
NAME_LINES = 6
NAME_WORD = re.compile(r"^[A-Za-z][A-Za-z.'-]*$")
NOT_A_NAME = ("resume", "curriculum", "vitae", "profile", "cv")
# Hook of functions `fn(text, file_url) -> dict` that read more fields from a resume.
RESUME_PARSERS_HOOK = "next_hire_resume_parsers"


def resume_fields(text: str, file_url: str | None = None) -> dict:
	"""Fields read from a resume's text, to fill the Add candidate form: `values`
	(first_name, last_name, email, phone, and whatever the hook's parsers add)
	and `check`, the fields that are a guess and should be checked.

	Next Hire reads the contact details with patterns, and the name from the first lines.
	Apps add better parsers (an AI or a parsing service) through the
	`next_hire_resume_parsers` hook; a later parser's values replace earlier ones."""
	values, check = {}, set()
	if not text:
		return {"values": values, "check": []}
	if email := EMAIL_PATTERN.search(text):
		values["email"] = email.group(0).lower()
	for match in PHONE_PATTERN.finditer(text):
		digits = re.sub(r"\D", "", match.group(0))
		if PHONE_DIGITS[0] <= len(digits) <= PHONE_DIGITS[1]:
			values["phone"] = re.sub(r"\s+", " ", match.group(0)).strip()
			check.add("phone")
			break
	if name := _name_line(text):
		values["first_name"], _, values["last_name"] = name.partition(" ")
		check.add("first_name")

	for method in frappe.get_hooks(RESUME_PARSERS_HOOK):
		try:
			found = frappe.get_attr(method)(text, file_url) or {}
		except Exception:
			frappe.log_error(f"Next Hire: resume parser {method} failed")
			continue
		values.update({key: value for key, value in (found.get("values") or found).items() if value})
		check.update(found.get("check") or [])
	return {"values": values, "check": sorted(check & set(values))}


def _name_line(text: str) -> str | None:
	"""The first of the top lines that reads as a name: two to four words of letters."""
	lines = [line.strip() for line in text.splitlines() if line.strip()][:NAME_LINES]
	for line in lines:
		words = line.split()
		if not 2 <= len(words) <= 4 or len(line) > 40:
			continue
		if any(word.lower().strip(".:") in NOT_A_NAME for word in words):
			continue
		if all(NAME_WORD.match(word) for word in words):
			return " ".join(word.capitalize() if word.isupper() else word for word in words)
	return None
