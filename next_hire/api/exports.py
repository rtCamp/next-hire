"""Export of the Candidates, Jobs and Offers lists as Excel or CSV, from the Export dialog.

The file has the list's filters and sort, and the fields the user picked. A short list
is written in the request. A long one is written by a background job into a private
file, kept for KEEP_SECONDS, and the user gets a notification that downloads it.
"""

import base64
import csv
import hashlib
import io
import json
from collections.abc import Callable
from dataclasses import dataclass
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import frappe
from frappe import _
from frappe.utils import get_url, today
from frappe.utils.background_jobs import is_job_enqueued
from frappe.utils.xlsxutils import make_xlsx

from next_hire.api.candidates import _list_filters, _search_filters, candidate_page
from next_hire.api.jobs import _filters as job_list_filters
from next_hire.api.jobs import job_page
from next_hire.api.offers import _list_filters as offer_list_filters
from next_hire.api.offers import offer_page
from next_hire.utils import check_export, check_read, list_count
from next_hire.utils.constants import (
	APP_NAME,
	APP_ROUTE,
	EXPORT_FOLDER,
	FILE,
	JOB_APPLICANT,
	JOB_OFFER,
	JOB_OPENING,
	NOTIFICATION_ALERT,
	NOTIFICATION_LOG,
)
from next_hire.utils.export_fields import (
	RECORD_PREFIX,
	Field,
	candidate_fields,
	job_fields,
	offer_fields,
	record_fields,
)
from next_hire.utils.integrations.frappe_appointment import without_default_port

INLINE_ROWS = 200
MAX_ROWS = 50_000
PAGE_ROWS = 1000
KEEP_SECONDS = 2 * 60 * 60
JOB_TIMEOUT = 30 * 60
FOLDER_PATH = f"Home/{EXPORT_FOLDER}"
EXPORT_PARAM = "export"
SAVEPOINT = "next_hire_export"

READY = "ready"
RUNNING = "running"
FAILED = "failed"
MISSING = "missing"

FORMATS = ("csv", "xlsx")
XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


@dataclass(frozen=True)
class ExportList:
	doctype: str
	title: str
	params: tuple[str, ...]
	filters: Callable[[dict], tuple[list, list | None]]
	page: Callable[..., dict]
	page_fields: Callable[[], list[Field]]
	filename: Callable[[dict], str]

	def fields(self) -> list[Field]:
		page = self.page_fields()
		return [*page, *record_fields(self.doctype, {field.label.lower() for field in page})]


def _candidate_filters(p: dict) -> tuple[list, list | None]:
	filters = _list_filters(
		p.get("job"),
		p.get("status"),
		p.get("conditions"),
		p.get("overdue"),
		p.get("search"),
		p.get("all_jobs"),
	)
	return filters, _search_filters(p.get("search"))


def _job_filters(p: dict) -> tuple[list, None]:
	filters = job_list_filters(
		p.get("state"), p.get("search"), p.get("department"), p.get("conditions"), p.get("designation")
	)
	return filters, None


def _offer_filters(p: dict) -> tuple[list, list | None]:
	return offer_list_filters(
		p.get("column"),
		p.get("search"),
		p.get("department"),
		p.get("designation"),
		p.get("approval_status"),
		p.get("conditions"),
	)


LISTS = {
	"candidates": ExportList(
		doctype=JOB_APPLICANT,
		title="Candidates",
		params=("job", "status", "search", "conditions", "overdue", "all_jobs", "sort", "order"),
		filters=_candidate_filters,
		page=candidate_page,
		page_fields=candidate_fields,
		filename=lambda p: f"candidates-{p.get('job') or 'all'}-{today()}",
	),
	"jobs": ExportList(
		doctype=JOB_OPENING,
		title="Jobs",
		params=("state", "search", "department", "conditions", "designation", "sort", "order"),
		filters=_job_filters,
		page=job_page,
		page_fields=job_fields,
		filename=lambda p: f"jobs-{today()}",
	),
	"offers": ExportList(
		doctype=JOB_OFFER,
		title="Offers",
		params=(
			"column",
			"search",
			"department",
			"designation",
			"approval_status",
			"conditions",
			"sort",
			"order",
		),
		filters=_offer_filters,
		page=offer_page,
		page_fields=offer_fields,
		filename=lambda p: f"offers-{today()}",
	),
}


@frappe.whitelist(methods=["GET"])
@frappe.read_only()
def get_export_fields(list_name: str) -> dict:
	spec = _get_list(list_name)
	return {
		"doctype": spec.doctype,
		"fields": [{"key": f.key, "label": f.label, "column": f.column} for f in spec.fields()],
	}


@frappe.whitelist(methods=["POST"])
def export_list(
	list_name: str,
	params: str | dict,
	fields: str | list,
	file_format: str = "csv",
	page: str | None = None,
) -> dict:
	"""Export a list. Returns the file, or `running` with the `id` to poll `get_export`. `page` is
	the URL the notification opens."""
	spec = _get_list(list_name)
	params = _parse_params(spec, params)
	fields = _parse_fields(spec, fields)
	if file_format not in FORMATS:
		frappe.throw(_("Unknown file format: {0}").format(file_format))
	key = _key(list_name, params, fields, file_format)

	kept = _kept_export(key)
	if kept:
		return kept

	filters, or_filters = spec.filters(params)
	if not list_count(spec.doctype, filters, or_filters=or_filters, limit=INLINE_ROWS)["more"]:
		return _export_now(spec, params, fields, file_format)

	_remember(key, {"status": RUNNING}, JOB_TIMEOUT)
	try:
		_enqueue(list_name, params, fields, file_format, key, _page_path(page))
	except Exception:
		frappe.cache.delete_value(_cache_key(key))
		raise
	return {"status": RUNNING, "id": key}


@frappe.whitelist(methods=["GET"])
def get_export(export_id: str) -> dict:
	cached = frappe.cache.get_value(_cache_key(export_id))
	if not cached or (cached["status"] == READY and not _file_exists(cached["file_url"])):
		return {"status": MISSING, "id": export_id}
	if cached["status"] == RUNNING and not is_job_enqueued(_cache_key(export_id)):
		# The worker died or was stopped before the job finished.
		return {"status": FAILED, "error": _("The export failed. Try again."), "id": export_id}
	return {**cached, "id": export_id}


def build_export(
	list_name: str,
	params: dict,
	fields: list[str],
	key: str,
	page: str | None = None,
	file_format: str = "csv",
) -> None:
	"""The background job of `export_list`, run as the user who asked for it."""
	spec = LISTS[list_name]
	frappe.db.savepoint(SAVEPOINT)
	try:
		table, rows, truncated = _read_table(spec, params, fields)
		file = frappe.get_doc(
			{
				"doctype": FILE,
				"file_name": f"{spec.filename(params)}.{file_format}",
				"folder": _export_folder(),
				"is_private": 1,
				"content": _render(table, file_format, _(spec.title)),
			}
		)
		# A private File opens for its owner only, and holds rows the user could read.
		file.insert(ignore_permissions=True)
	except Exception:
		frappe.db.rollback(save_point=SAVEPOINT)
		frappe.log_error(title=f"Next Hire export of {list_name} failed")
		_remember(key, {"status": FAILED, "error": _("The export failed. Try again.")}, KEEP_SECONDS)
		_notify(
			_("Your export of {0} failed. Open the list to try again.").format(_list_label(list_name)), page
		)
		return

	ready = {
		"status": READY,
		"file_url": file.file_url,
		"file_name": file.file_name,
		"rows": rows,
		"truncated": truncated,
	}
	# After the commit: before it, `get_export` cannot see the File yet and answers missing.
	frappe.db.after_commit.add(lambda: _remember(key, ready, KEEP_SECONDS))
	message = _("Your export of {0} is ready to download ({1} rows).").format(
		_list_label(list_name), f"{rows:,}"
	)
	if truncated:
		message += _(" The first {0} rows: narrow the filters for the rest.").format(f"{rows:,}")
	_notify(message, _with_query(page, **{EXPORT_PARAM: key}))


def _export_now(spec: ExportList, params: dict, fields: list[str], file_format: str) -> dict:
	table, rows, truncated = _read_table(spec, params, fields)
	content = _render(table, file_format, _(spec.title))
	if file_format == "csv":
		file = {"csv": content}
	else:
		file = {"content": base64.b64encode(content).decode(), "content_type": XLSX_TYPE}
	return {
		"status": READY,
		**file,
		"file_name": f"{spec.filename(params)}.{file_format}",
		"rows": rows,
		"truncated": truncated,
	}


def _enqueue(list_name: str, params: dict, fields: list[str], file_format: str, key: str, page) -> None:
	frappe.enqueue(
		build_export,
		queue="long",
		timeout=JOB_TIMEOUT,
		job_id=_cache_key(key),
		deduplicate=True,
		list_name=list_name,
		params=params,
		fields=fields,
		file_format=file_format,
		key=key,
		page=page,
	)


def _read_table(spec: ExportList, params: dict, fields: list[str]) -> tuple[list[list], int, bool]:
	"""Headers and rows, the row count, and whether rows past MAX_ROWS were left out."""
	by_key = {field.key: field for field in spec.fields()}
	picked = [by_key[key] for key in fields]
	record_fieldnames = [key.removeprefix(RECORD_PREFIX) for key in fields if key.startswith(RECORD_PREFIX)]

	table = [[field.label for field in picked]]
	seen, offset, has_more = set(), 0, True
	while has_more and offset < MAX_ROWS:
		page = spec.page(**params, offset=offset, limit=min(PAGE_ROWS, MAX_ROWS - offset))
		offset += len(page["rows"])
		has_more = page["has_more"]
		records = _records(spec.doctype, record_fieldnames, [row["name"] for row in page["rows"]])
		for row in page["rows"]:
			# Pages are read by offset: a row whose sort value changed meanwhile can come twice.
			if row["name"] in seen:
				continue
			seen.add(row["name"])
			row = {**row, "doc": records.get(row["name"], {})}
			table.append([field.value(row) for field in picked])
	return table, len(table) - 1, has_more


def _records(doctype: str, fieldnames: list[str], names: list[str]) -> dict[str, dict]:
	meta = frappe.get_meta(doctype)
	fieldnames = [name for name in fieldnames if name == "name" or meta.has_field(name)]
	if not fieldnames or not names:
		return {}
	rows = frappe.get_list(
		doctype,
		fields=list(dict.fromkeys(["name", *fieldnames])),
		filters=[["name", "in", names]],
		limit=len(names),
		order_by=None,
	)
	return {row.name: row for row in rows}


def _render(table: list[list], file_format: str, title: str) -> str | bytes:
	if file_format == "xlsx":
		# `make_xlsx` keeps numbers as numbers and writes formula-like text as text.
		return make_xlsx(table, title).getvalue()
	out = io.StringIO()
	out.write("﻿")  # makes Excel read the file as UTF-8
	csv.writer(out, lineterminator="\n").writerows([_csv_cell(value) for value in row] for row in table)
	return out.getvalue()


def _csv_cell(value):
	# A spreadsheet runs text starting with = + - @ as a formula.
	if isinstance(value, str) and value[:1] in ("=", "+", "-", "@", "\t", "\r"):
		return f"'{value}"
	return "" if value is None else value


def _get_list(list_name) -> ExportList:
	spec = LISTS.get(list_name)
	if not spec:
		frappe.throw(_("Unknown list: {0}").format(list_name))
	check_read(spec.doctype)
	check_export(spec.doctype)
	return spec


def _parse_params(spec: ExportList, params) -> dict:
	params = frappe.parse_json(params)
	if not isinstance(params, dict):
		frappe.throw(_("Export needs the list's params"))
	params = {key: value for key, value in params.items() if key in spec.params and value is not None}
	# A list or dict could carry a filter of its own.
	if any(not isinstance(value, str | int | float | bool) for value in params.values()):
		frappe.throw(_("Export params must be plain values"))
	return params


def _parse_fields(spec: ExportList, fields) -> list[str]:
	fields = frappe.parse_json(fields)
	if not isinstance(fields, list):
		frappe.throw(_("Export needs the fields to write"))
	known = {field.key for field in spec.fields()}
	fields = list(dict.fromkeys(key for key in fields if isinstance(key, str) and key in known))
	if not fields:
		frappe.throw(_("Pick at least one field to export"))
	return fields


def _page_path(page) -> str | None:
	"""Only a path in the app, so the notification cannot link elsewhere."""
	if not isinstance(page, str):
		return None
	parts = urlsplit(page)
	if parts.scheme or parts.netloc or not parts.path.startswith(f"{APP_ROUTE}/") or ".." in parts.path:
		return None
	return urlunsplit(("", "", parts.path, parts.query, ""))


def _with_query(page: str | None, **values) -> str | None:
	if not page:
		return None
	parts = urlsplit(page)
	query = [(key, value) for key, value in parse_qsl(parts.query) if key not in values]
	return urlunsplit(("", "", parts.path, urlencode([*query, *values.items()]), ""))


def _kept_export(key: str) -> dict | None:
	"""A running export, or a finished one whose file is still kept. A failed one is not
	kept, so Export again tries again."""
	cached = frappe.cache.get_value(_cache_key(key))
	if not cached:
		return None
	if cached["status"] == RUNNING and is_job_enqueued(_cache_key(key)):
		return {**cached, "id": key}
	if cached["status"] == READY and _file_exists(cached["file_url"]):
		return {**cached, "id": key}
	return None


def _key(list_name: str, params: dict, fields: list[str], file_format: str) -> str:
	text = json.dumps([list_name, params, fields, file_format], sort_keys=True)
	return hashlib.sha1(text.encode()).hexdigest()[:20]


def _cache_key(key: str) -> str:
	# Per user: two users with the same filters may see different rows.
	return f"next_hire:export:{frappe.session.user}:{key}"


def _remember(key: str, value: dict, seconds: int) -> None:
	frappe.cache.set_value(_cache_key(key), value, expires_in_sec=seconds)


def _file_exists(file_url: str) -> bool:
	return bool(frappe.db.exists(FILE, {"file_url": file_url, "folder": FOLDER_PATH}))


def _export_folder() -> str:
	if not frappe.db.exists(FILE, FOLDER_PATH):
		frappe.get_doc(
			{"doctype": FILE, "file_name": EXPORT_FOLDER, "is_folder": 1, "folder": "Home"}
		).insert(ignore_permissions=True, ignore_if_duplicate=True)
	return FOLDER_PATH


def _notify(subject: str, page: str | None) -> None:
	# An Alert: shown in Notifications, never emailed. It is the user's own notice.
	frappe.get_doc(
		{
			"doctype": NOTIFICATION_LOG,
			"for_user": frappe.session.user,
			"type": NOTIFICATION_ALERT,
			"subject": subject,
			"app": APP_NAME,
			"link": without_default_port(get_url(page)) if page else None,
		}
	).insert(ignore_permissions=True)


def _list_label(list_name: str) -> str:
	return {"candidates": _("the Candidates list"), "offers": _("the Offers list")}.get(
		list_name, _("the Jobs list")
	)
