"""Next Hire Settings, and the values other modules derive from them."""

from datetime import datetime, timedelta
from urllib.parse import quote

import frappe
from frappe.utils import cint, now_datetime

from next_hire.utils.constants import ALWAYS_CLOSED_STATUSES, NEXT_HIRE_SETTINGS

# Monday is 0. Saturday and Sunday do not count as working days.
WEEKEND = (5, 6)


def get_settings():
	return frappe.get_cached_doc(NEXT_HIRE_SETTINGS)


def closed_statuses() -> tuple[str, ...]:
	"""The Job Applicant statuses that end a candidate's process: the always closed ones,
	which are not stored, and those picked in Next Hire Settings (`closed_statuses`).
	Every other status is active."""
	picked = (get_settings().closed_statuses or "").splitlines()
	return ALWAYS_CLOSED_STATUSES + tuple(
		status for status in picked if status and status not in ALWAYS_CLOSED_STATUSES
	)


def fresh_since(now: datetime | None = None) -> datetime | None:
	"""The time from which an application counts as new: `fresh_days` working days
	before now. With 1, an application from Friday 10:00 is still new on Monday 9:00.
	None when `fresh_days` is 0, so nothing is new."""
	days = cint(get_settings().fresh_days)
	if days <= 0:
		return None
	since = now or now_datetime()
	while days:
		since -= timedelta(days=1)
		if since.weekday() not in WEEKEND:
			days -= 1
	return since


# The careers site's job path when Next Hire Settings has none.
DEFAULT_CAREERS_JOB_PATH = "/job/{name}/"


def careers_job_url(name: str, route: str | None = None) -> str | None:
	"""The address of a job's post on the careers site of Next Hire Settings, or None
	when no careers site is set. `{name}` and `{route}` in the job path are filled in."""
	settings = get_settings()
	site = (settings.careers_site_url or "").rstrip("/")
	if not site:
		return None
	path = settings.careers_job_path or DEFAULT_CAREERS_JOB_PATH
	path = path.replace("{name}", quote(name, safe="")).replace("{route}", quote(route or name, safe="/"))
	return site + "/" + path.lstrip("/")
