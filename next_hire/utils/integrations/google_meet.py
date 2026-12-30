"""Google Meet transcripts and recordings, read through the Meet REST API with the organizer's
Google Calendar sign-in. The API deletes transcript entries 30 days after the call, so they are
copied into an Interview Notes record as soon as Meet has made them."""

import re
from datetime import datetime, timedelta
from urllib.parse import parse_qs, urlsplit
from zoneinfo import ZoneInfo

import frappe
import requests
from bs4 import BeautifulSoup
from frappe import _
from frappe.integrations.google_oauth import GoogleOAuth
from frappe.utils import convert_utc_to_system_timezone, get_datetime, get_system_timezone
from frappe.utils.html_utils import sanitize_html

from next_hire.utils.constants import GOOGLE_CALENDAR

API = "https://meet.googleapis.com/v2"
# A transcript's time headings in a Gemini notes document ("00:12:05").
TIMESTAMP = re.compile(r"^\d{1,2}:\d{2}(:\d{2})?$")
# The longest line read as a tab's dateline ("Dec 29, 2026", "29 décembre 2026").
DATELINE_CHARS = 40
# Survey and help pages a Gemini notes document links to.
GOOGLE_HELP_HOSTS = {"support.google.com", "google.qualtrics.com", "www.google.com"}
# The Meet API deletes a call's transcript entries this many days after it.
KEEP_DAYS = 30
TIMEOUT = 30
PAGE_SIZE = 100
# Meet's state of a transcript or recording whose file is ready.
FILE_GENERATED = "FILE_GENERATED"
# A call may start early, or be left and joined again (a new conference record of the same space).
EARLY = timedelta(hours=1)
LATE = timedelta(hours=2)


def meeting_code(link: str) -> str:
	"""`abc-defg-hij` of https://meet.google.com/abc-defg-hij."""
	return urlsplit(link).path.strip("/").split("/")[-1]


def fetch_meeting(calendar: str, link: str, starts_on: datetime, ends_on: datetime) -> dict | None:
	"""The call's transcript lines, recording link, Gemini notes link and times, or None while the
	call is on or Meet is still making its transcript or recording. Gemini notes are not waited
	for: they may fail on their own. A call that never took place gives empty values."""
	token = _access_token(calendar)
	records = _list(
		token,
		"conferenceRecords",
		"conferenceRecords",
		{
			"filter": f'space.meeting_code = "{meeting_code(link)}"'
			f' AND start_time >= "{_utc(starts_on - EARLY)}" AND start_time <= "{_utc(ends_on + LATE)}"'
		},
	)
	if not records:
		return {
			"transcript": [],
			"participants": [],
			"recording_link": None,
			"meeting_notes_link": None,
		}
	if any(not record.get("endTime") for record in records):
		return None
	transcripts = _children(token, records, "transcripts")
	recordings = _children(token, records, "recordings")
	if any(item.get("state") != FILE_GENERATED for item in transcripts + recordings):
		return None
	started_on = min(_parse(record["startTime"]) for record in records)
	speakers = {row["name"]: _display_name(row) for row in _children(token, records, "participants")}
	participants = sorted({name for name in speakers.values() if name})
	lines = [
		{
			"speaker": speakers.get(entry.get("participant"), ""),
			"at": int((_parse(entry["startTime"]) - started_on).total_seconds()),
			"text": entry.get("text", ""),
		}
		for transcript in transcripts
		for entry in _list(token, f"{transcript['name']}/entries", "transcriptEntries")
		if entry.get("startTime")
	]
	return {
		"transcript": sorted(lines, key=lambda line: line["at"]),
		"participants": participants,
		"recording_link": next(
			(row["driveDestination"]["exportUri"] for row in recordings if row.get("driveDestination")),
			None,
		),
		**_gemini_notes(token, records),
		"started_on": _local(started_on),
		"ended_on": _local(max(_parse(record["endTime"]) for record in records)),
	}


def _gemini_notes(token: str, records: list[dict]) -> dict:
	"""The link to the newest finished "Take notes with Gemini" document of the call, or None."""
	try:
		notes = _children(token, records, "smartNotes")
	except requests.HTTPError:
		# Smart notes are a newer part of the Meet API; the transcript does not depend on them.
		return {"meeting_notes_link": None}
	done = [row for row in notes if row.get("state") == FILE_GENERATED and row.get("docsDestination")]
	if not done:
		return {"meeting_notes_link": None}
	newest = max(done, key=lambda row: row.get("endTime", ""))["docsDestination"]
	return {"meeting_notes_link": newest.get("exportUri")}


def clean_gemini_notes(html: str) -> str:
	"""The notes part of a Gemini notes document exported as HTML, in plain tags. The export also
	holds a quick-notes copy, the transcript (shown from the Meet API), survey and help lines,
	and Google's inline styles; these are left out."""
	soup = BeautifulSoup(sanitize_html(html, always_sanitize=True), "html.parser")
	sections = [[]]
	for tag in soup.find_all(["h2", "h3", "p", "ul", "ol"]):
		if tag.find_parent(["ul", "ol", "p"]):
			continue
		if tag.name == "h2" and tag.get_text(strip=True):
			sections.append(_dateline(sections[-1]))
		sections[-1].append(tag)
	notes = [section for section in sections if not _is_transcript(section)]
	if not notes:
		return ""
	chosen = max(
		notes,
		key=lambda section: (
			sum(tag.name == "h3" for tag in section),
			any(tag.get_text(strip=True) for tag in section),
		),
	)
	if first := next((i for i, tag in enumerate(chosen) if tag.name == "h3"), None):
		chosen = chosen[first:]
	return "".join(
		str(_plain(tag)) for tag in chosen if not _is_boilerplate(tag) and tag.get_text(strip=True)
	)


def _dateline(section: list) -> list:
	"""Take the short line just above a tab's title (its date) off the tab before it."""
	filled = [i for i, tag in enumerate(section) if tag.get_text(strip=True)]
	if (
		filled
		and section[filled[-1]].name == "p"
		and len(section[filled[-1]].get_text(strip=True)) <= DATELINE_CHARS
	):
		return [section.pop(filled[-1])]
	return []


def _is_transcript(section: list) -> bool:
	return any(tag.name == "h3" and TIMESTAMP.match(tag.get_text(strip=True)) for tag in section)


def _is_boilerplate(tag) -> bool:
	"""A survey, help or "see more" line: its links all go to Google's own pages."""
	links = [_target(link.get("href", "")) for link in tag.find_all("a")]
	return bool(links) and all(urlsplit(link).hostname in GOOGLE_HELP_HOSTS for link in links)


def _plain(tag):
	for node in [tag, *tag.find_all(True)]:
		if node.name == "a" and (link := _target(node.get("href", ""))).startswith(("http://", "https://")):
			node.attrs = {"href": link, "target": "_blank", "rel": "noopener noreferrer"}
		elif (
			node.name == "span"
			and (style := node.get("style", "").replace(" ", ""))
			and ("font-weight:700" in style or "font-style:italic" in style)
		):
			node.name, node.attrs = "strong" if "font-weight:700" in style else "em", {}
		elif node.name in ("a", "span"):
			node.unwrap()
		else:
			node.attrs = {}
	return tag


def _target(link: str) -> str:
	"""The address behind a google.com/url?q= redirect, which Docs puts on every link."""
	parts = urlsplit(link)
	if parts.hostname == "www.google.com" and parts.path == "/url":
		return parse_qs(parts.query).get("q", [""])[0]
	return link


def _access_token(calendar: str) -> str:
	account = frappe.get_doc(GOOGLE_CALENDAR, calendar)
	settings = account.validate()
	answer = requests.post(
		GoogleOAuth.OAUTH_URL,
		data={
			"client_id": settings.client_id,
			"client_secret": settings.get_password("client_secret", raise_exception=False),
			"refresh_token": account.get_password("refresh_token", raise_exception=False),
			"grant_type": "refresh_token",
		},
		timeout=TIMEOUT,
	).json()
	if not answer.get("access_token"):
		frappe.throw(_("Google sign-in of {0} failed: {1}").format(calendar, answer.get("error")))
	return answer["access_token"]


def _children(token: str, records: list[dict], kind: str) -> list[dict]:
	return [row for record in records for row in _list(token, f"{record['name']}/{kind}", kind)]


def _list(token: str, path: str, key: str, params: dict | None = None) -> list[dict]:
	"""Every page of a Meet list call."""
	rows, page = [], None
	while True:
		response = requests.get(
			f"{API}/{path}",
			headers={"Authorization": f"Bearer {token}"},
			params={**(params or {}), "pageSize": PAGE_SIZE, **({"pageToken": page} if page else {})},
			timeout=TIMEOUT,
		)
		response.raise_for_status()
		answer = response.json()
		rows += answer.get(key, [])
		page = answer.get("nextPageToken")
		if not page:
			return rows


def _display_name(participant: dict) -> str:
	for kind in ("signedinUser", "anonymousUser", "phoneUser"):
		if participant.get(kind, {}).get("displayName"):
			return participant[kind]["displayName"]
	return ""


def _parse(value: str) -> datetime:
	return datetime.fromisoformat(value.replace("Z", "+00:00"))


def _utc(value: datetime) -> str:
	local = get_datetime(value).replace(tzinfo=ZoneInfo(get_system_timezone()))
	return local.astimezone(ZoneInfo("UTC")).strftime("%Y-%m-%dT%H:%M:%SZ")


def _local(value: datetime) -> datetime:
	return convert_utc_to_system_timezone(value).replace(tzinfo=None)
