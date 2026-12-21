"""Background work on a Job Applicant after a save, in one job with its steps in order.

1. The stage emails (`pipeline.send_stage_emails`).
2. The resume read and the match score without a new AI answer (`resume.process_applicant`).
3. Only when scoring with AI has to ask the model: a job of its own on the long queue,
   queued once step 2 is committed, that adds the AI assessment.

Two jobs that write the same applicant at once fail on MariaDB's snapshot check (error
1020, "Record has changed since last read"), so Next Hire's work on an applicant runs
one step after the other, each committed. A step that still meets a save from
elsewhere (HR on the page, another app) runs again on its own, so an email already
sent does not go twice; a step that fails otherwise is logged and the next one runs.
"""

import time

import frappe

STAGE_EMAILS = "stage_emails"
RESUME = "resume"
# The steps of a save, in this request, per applicant: {applicant: {step: kwargs}}.
PENDING_FLAG = "next_hire_applicant_steps"
# Tries of a step that meets a save from elsewhere, with a wait of 1, then 2 seconds.
ATTEMPTS = 3


def queue(applicant: str, step: str, **kwargs) -> None:
	"""Run `step` (STAGE_EMAILS or RESUME) for the applicant in its job, which is queued
	when this transaction commits. Nothing is queued when it rolls back."""
	pending = frappe.local.flags.setdefault(PENDING_FLAG, {})
	if applicant not in pending:
		pending[applicant] = {}
		frappe.db.after_commit.add(lambda: _enqueue(applicant))
		frappe.db.after_rollback.add(lambda: pending.pop(applicant, None))
	steps = pending[applicant]
	if step == RESUME:
		# A resume read, or an AI answer for a closed candidate, asked for once in the
		# request is kept.
		for flag in ("parse", "force_ai"):
			kwargs[flag] = bool(kwargs.get(flag) or steps.get(RESUME, {}).get(flag))
		if reading := kwargs.get("reading") or steps.get(RESUME, {}).get("reading"):
			kwargs["reading"] = reading
	steps[step] = kwargs


def _enqueue(applicant: str) -> None:
	steps = frappe.local.flags.get(PENDING_FLAG, {}).pop(applicant, None)
	if steps:
		# The long queue: a large resume can take longer than the default queue allows.
		frappe.enqueue(run_steps, queue="long", applicant=applicant, steps=steps)


def run_steps(applicant: str, steps: dict) -> None:
	from next_hire.utils.pipeline import send_stage_emails
	from next_hire.utils.resume import done_reading, enqueue_ai, process_applicant

	if STAGE_EMAILS in steps:
		_step(send_stage_emails, applicant=applicant, **steps[STAGE_EMAILS])
	if RESUME in steps:
		frappe.flags.next_hire_ai_skipped = False
		_step(process_applicant, applicant=applicant, new_transaction=True, ask_ai=False, **steps[RESUME])
		reading = steps[RESUME].get("reading")
		if frappe.flags.pop("next_hire_ai_skipped", None):
			enqueue_ai(applicant, force_ai=steps[RESUME].get("force_ai", False), reading=reading)
		else:
			# No AI job follows: Read resume again is done.
			done_reading(applicant, reading)


def _step(method, **kwargs) -> None:
	"""One step, committed."""
	# The method's own retry (`utils.retry_on_conflict`) would run the whole job again.
	method = getattr(method, "__wrapped__", method)
	for attempt in range(1, ATTEMPTS + 1):
		try:
			method(**kwargs)
			frappe.db.commit()
			return
		except Exception as error:
			frappe.db.rollback()
			if isinstance(error, frappe.QueryDeadlockError) and attempt < ATTEMPTS:
				time.sleep(attempt)
				continue
			frappe.log_error(title=f"Next Hire: {method.__name__} failed for {kwargs['applicant']}")
			return
