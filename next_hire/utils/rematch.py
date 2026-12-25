"""Matches a job's candidates again when the job changes, in batches on the long queue."""

import time

import frappe

from next_hire.utils.applicant_match import process_applicant
from next_hire.utils.constants import JOB_APPLICANT, JOB_OPENING, JOB_OPENING_OPEN
from next_hire.utils.settings import closed_statuses

# Candidates a rematch saves at a time, and how long a job's latest rematch is remembered.
REMATCH_BATCH = 100
REMATCH_REVISION_SECONDS = 24 * 60 * 60
# A model answer takes seconds to minutes, and the long queue stops a job after 1500 seconds.
REMATCH_CALLS_PER_JOB = 40
REMATCH_SECONDS_PER_JOB = 15 * 60
# Rematches that met a pause of scoring with AI, by job: run again once the pause ends.
PAUSED_REMATCHES_KEY = "next_hire:rematch_after_pause"


def on_job_update(doc) -> None:
	"""Match again when the required skills change or, with scoring with AI on, the status or a job field it sends."""
	from next_hire.utils.ai import ai_settings, document_data
	from next_hire.utils.constants import REQUIRED_SKILLS_FIELD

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


def enqueue_rematch(job: str, active_only: bool = False) -> None:
	"""Each request is a new revision that stops an older run; a deduplicated job would drop an edit made during a run."""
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


def enqueue_rematch_open_jobs(active_only: bool = False) -> None:
	"""Closed jobs are left out: scoring with AI skips them, so their candidates keep their match."""
	for job in frappe.get_all(JOB_OPENING, filters={"status": JOB_OPENING_OPEN}, pluck="name"):
		enqueue_rematch(job, active_only=active_only)


def enqueue_rematch_all() -> None:
	"""Reads every Job Applicant row, so run it by hand in a quiet hour:
	`bench --site <site> execute next_hire.utils.rematch.enqueue_rematch_all`."""
	for job in frappe.get_all(
		JOB_APPLICANT, filters={"job_title": ("is", "set")}, pluck="job_title", distinct=True
	):
		enqueue_rematch(job)


def rematch_job(
	job: str, revision: str | None = None, before: str | None = None, active_only: bool = False
) -> None:
	"""Match a job's candidates again without reading their resumes, handing the rest (`before`) to
	a new job when this one runs out of calls or time."""
	from next_hire.utils.ai import ai_paused

	started = time.monotonic()
	filters = {"job_title": job}
	if active_only:
		filters["status"] = ("not in", closed_statuses())
	if before:
		filters["creation"] = ("<", before)
	# Newest first: with a daily limit on scoring with AI, recent applicants come first.
	applicants = frappe.get_all(
		JOB_APPLICANT, filters=filters, fields=["name", "creation"], order_by="creation desc"
	)
	calls = 0
	parked = False
	for count, row in enumerate(applicants, start=1):
		if count % REMATCH_BATCH == 1 and _superseded(job, revision):
			return
		try:
			process_applicant(row.name, parse=False, new_transaction=True)
		except frappe.QueryDeadlockError:
			raise
		except Exception:
			# One bad record, such as malformed stored JSON, must not stop the job's other candidates.
			frappe.log_error(f"Next Hire: could not match {row.name} again")
		if frappe.flags.pop("next_hire_ai_called", None):
			calls += 1
			frappe.db.commit()
		elif count % REMATCH_BATCH == 0:
			frappe.db.commit()
		if not parked and ai_paused():
			# Candidates scored from here on keep their old AI answer until the run after the pause.
			frappe.cache.hset(PAUSED_REMATCHES_KEY, job, active_only)
			parked = True
		out_of_time = time.monotonic() - started > REMATCH_SECONDS_PER_JOB
		if (calls >= REMATCH_CALLS_PER_JOB or out_of_time) and count < len(applicants):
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
	latest = frappe.cache.get_value(_rematch_key(job))
	return bool(revision and latest and latest != revision)
