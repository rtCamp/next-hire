import frappe
import requests
from frappe.query_builder.functions import Max
from frappe.utils import add_days, add_to_date, cint, getdate, now_datetime

from next_hire.utils import interview_ended
from next_hire.utils.constants import (
	INTERVIEW,
	INTERVIEW_CANCELLED,
	INTERVIEW_NOTES,
	JOB_APPLICANT,
	STATUS_LOG,
)
from next_hire.utils.interview_notes import (
	EMPTY,
	delete_notes,
	keep_days,
	meet_events,
	notes_enabled,
	save_meet_notes,
)
from next_hire.utils.settings import closed_statuses

# Interviews that ended between FETCH_DAYS and SETTLE_MINUTES ago, Meet needs time to make the files
FETCH_DAYS = 2
SETTLE_MINUTES = 30
# Empty or failed tries before the job stops asking; waiting on Meet does not count, Fetch still works.
MAX_TRIES = 3
TRIES_KEY = "next_hire:meet_tries:{}"


def fetch_transcripts() -> None:
	"""Every 10 minutes: for each interview that ended between FETCH_DAYS and SETTLE_MINUTES ago,
	copy its Google Meet transcript and recording link into an Interview Notes record, once Meet
	has made them."""
	if not notes_enabled():
		return
	now = now_datetime()
	interviews = {
		row.name: row
		for row in frappe.get_all(
			INTERVIEW,
			filters={
				"status": ["!=", INTERVIEW_CANCELLED],
				"scheduled_on": ["between", [add_days(getdate(now), -FETCH_DAYS), getdate(now)]],
			},
			fields=["name", "job_applicant", "job_opening", "scheduled_on", "to_time"],
		)
		if interview_ended(row, add_to_date(now, minutes=-SETTLE_MINUTES))
	}
	done = set(
		frappe.get_all(INTERVIEW_NOTES, filters={"interview": ["in", list(interviews)]}, pluck="interview")
	)
	pending = [
		name
		for name in interviews
		if name not in done and cint(frappe.cache.get(_tries_key(name))) < MAX_TRIES
	]
	events = meet_events(pending)
	for name, event in events.items():
		try:
			result = save_meet_notes(interviews[name], event)
		except (requests.RequestException, frappe.ValidationError):
			frappe.log_error(title=f"Next Hire: transcript of {name} failed")
			result = EMPTY
		if result == EMPTY:
			_count_try(name)
		# Each copy stays even when a later call fails.
		frappe.db.commit()  # nosemgrep: frappe-semgrep-rules.rules.frappe-manual-commit


def delete_expired_notes() -> None:
	"""Daily: delete the Interview Notes of candidates whose hiring decision (a closed status)
	is older than Keep Interview Notes For (Next Hire Settings; 0 keeps them). Reopening a
	candidate starts the count again."""
	days = keep_days()
	if not days:
		return
	transcript, applicant, log = (
		frappe.qb.DocType(INTERVIEW_NOTES),
		frappe.qb.DocType(JOB_APPLICANT),
		frappe.qb.DocType(STATUS_LOG),
	)
	decided = (
		frappe.qb.from_(transcript)
		.join(applicant)
		.on(transcript.job_applicant == applicant.name)
		.left_join(log)
		.on(log.applicant == applicant.name)
		.select(transcript.name, applicant.modified, Max(log.changed_on).as_("changed_on"))
		.where(applicant.status.isin(closed_statuses()))
		.groupby(transcript.name, applicant.modified)
		.run(as_dict=True)
	)
	cutoff = add_days(now_datetime(), -days)
	expired = [row.name for row in decided if (row.changed_on or row.modified) < cutoff]
	if expired:
		delete_notes({"name": ["in", expired]})


def _tries_key(interview: str) -> str:
	# A plain counter (`incr`), read raw: `get_value` would try to unpickle it.
	return frappe.cache.make_key(TRIES_KEY.format(interview))


def _count_try(interview: str) -> None:
	key = _tries_key(interview)
	frappe.cache.incr(key)
	# Past FETCH_DAYS the interview is out of the job's window anyway.
	frappe.cache.expire(key, (FETCH_DAYS + 1) * 86400)
