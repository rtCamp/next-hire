"""Reads one applicant's resume and stores their match score, with `db.set_value` so no
other save starts."""

import frappe
from frappe.model import table_fields
from frappe.utils import flt

from next_hire.utils import applicant_jobs
from next_hire.utils.constants import JOB_APPLICANT

# Read resume again marks the applicant while it runs; a job that dies never clears it, so it expires.
READING_SECONDS = 10 * 60
# What a match reads, besides the fields scoring with AI sends.
MATCH_INPUTS = ("resume_attachment", "cover_letter", "designation", "job_title", "custom_nh_resume_text")


def on_applicant_update(doc) -> None:
	"""Read the resume again when it or the cover letter changes; match again when a match input changes."""
	from next_hire.utils.ai import ai_settings

	# A new cover letter is checked for instructions aimed at an AI, which reads the resume again.
	if doc.has_value_changed("resume_attachment") or doc.has_value_changed("cover_letter"):
		enqueue(doc.name, parse=True)
	elif doc.has_value_changed("designation") or doc.has_value_changed("job_title"):
		enqueue(doc.name, parse=False)
	elif (settings := ai_settings()) and any(
		doc.has_value_changed(field) for field in settings.candidate_fields
	):
		enqueue(doc.name, parse=False)


def enqueue(applicant: str, parse: bool = True, force_ai: bool = False, reading: str | None = None) -> None:
	"""Queue the read and match after this save. `force_ai` also scores a closed candidate or job."""
	kwargs = {"reading": reading} if reading else {}
	applicant_jobs.queue(applicant, applicant_jobs.RESUME, parse=parse, force_ai=force_ai, **kwargs)


def enqueue_ai(applicant: str, force_ai: bool = False, reading: str | None = None) -> None:
	"""Match again with a new AI answer. A forced answer has its own job ID, so a queued automatic
	job, which leaves a closed candidate out, does not take its place."""
	frappe.enqueue(
		process_applicant,
		queue="long",
		applicant=applicant,
		parse=False,
		new_transaction=True,
		force_ai=force_ai,
		reading=reading,
		job_id=f"next_hire:ai{':forced' if force_ai else ''}:{applicant}",
		deduplicate=True,
	)


def reread(name: str) -> None:
	"""Asked by HR, so a closed candidate or job is scored with AI too."""
	reading = frappe.cache.get_value(_reading_key(name)) or frappe.generate_hash(length=10)
	frappe.cache.set_value(_reading_key(name), reading, expires_in_sec=READING_SECONDS)
	enqueue(name, parse=True, force_ai=True, reading=reading)


def is_reading(applicant: str) -> bool:
	return bool(frappe.cache.get_value(_reading_key(applicant)))


def done_reading(applicant: str, reading: str | None) -> None:
	"""Only the job Read resume again queued clears its mark."""
	if reading and frappe.cache.get_value(_reading_key(applicant)) == reading:
		frappe.cache.delete_value(_reading_key(applicant))


def process_applicant(
	applicant: str,
	parse: bool = True,
	new_transaction: bool = False,
	ask_ai: bool = True,
	force_ai: bool = False,
	reading: str | None = None,
) -> None:
	"""Read the resume and score the applicant. Commits before the write, since a save during the
	read would fail it (MariaDB error 1020)."""
	doc = frappe.get_doc(JOB_APPLICANT, applicant)
	inputs_before = _match_inputs(doc) if new_transaction else None
	# A resume read before the checks existed (no flags) is read again once.
	parse = parse or bool(doc.custom_nh_resume_text and doc.custom_nh_resume_flags is None)
	values = _read_values(doc) if parse else {}
	values.update(_match_values(doc, ask_ai, force_ai))
	# A parse is always written: `doc.update` already holds its values, so they compare equal.
	has_changes = parse or any(_changed(doc.get(field), value) for field, value in values.items())

	if has_changes and new_transaction:
		frappe.db.commit()
		if _inputs_changed(applicant, inputs_before):
			_score_again(applicant, ask_ai, force_ai, reading)
			return
	if has_changes:
		frappe.db.set_value(JOB_APPLICANT, applicant, values, update_modified=False)
	# A run without the model is cleared by `applicant_jobs.run_steps`, which knows if an AI job follows.
	if ask_ai:
		done_reading(applicant, reading)


def _score_again(applicant: str, ask_ai: bool, force_ai: bool, reading: str | None) -> None:
	"""The inputs changed while this ran, so the result is stale. Queued here because this
	job's ID blocks a newer AI job."""
	if not ask_ai:
		return
	frappe.enqueue(
		process_applicant,
		queue="long",
		applicant=applicant,
		parse=False,
		new_transaction=True,
		force_ai=force_ai,
		reading=reading,
	)


def _read_values(doc) -> dict:
	from next_hire.utils.resume import find_skills, read_resume
	from next_hire.utils.resume_check import check_text, clean_text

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
	return values


def _match_values(doc, ask_ai: bool, force_ai: bool) -> dict:
	from next_hire.utils.matching import calculate_match

	frappe.flags.next_hire_no_ai_call = not ask_ai
	frappe.flags.next_hire_force_ai = force_ai
	try:
		match = calculate_match(doc)
	finally:
		frappe.flags.next_hire_no_ai_call = False
		frappe.flags.next_hire_force_ai = False
	return {
		"custom_nh_match_score": match["score"] or 0,
		"custom_nh_match_details": frappe.as_json(match["providers"]) if match["providers"] else None,
	}


def _match_inputs(doc) -> dict:
	from next_hire.utils.ai import ai_settings

	settings = ai_settings()
	fields = {*MATCH_INPUTS, *(settings.candidate_fields if settings else ())}
	return {
		field: doc.get(field)
		for field in fields
		if (df := doc.meta.get_field(field)) and df.fieldtype not in table_fields
	}


def _inputs_changed(applicant: str, inputs_before: dict) -> bool:
	saved = frappe.db.get_value(JOB_APPLICANT, applicant, list(inputs_before), as_dict=True) or {}
	return any((saved.get(field) or None) != (value or None) for field, value in inputs_before.items())


def _changed(stored, value) -> bool:
	"""Numbers compare as numbers, JSON as data, empty as empty."""
	if isinstance(value, float) or isinstance(stored, float):
		return flt(stored) != flt(value)
	if isinstance(value, str) and value.startswith(("[", "{")):
		try:
			return frappe.parse_json(stored or "null") != frappe.parse_json(value)
		except ValueError:
			return True
	return (stored or None) != (value or None)


def _reading_key(applicant: str) -> str:
	return f"next_hire:reading_resume:{applicant}"
