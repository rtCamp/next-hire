"""Forms and lists for the Setup records and Staffing Plan, and for a Job Offer or ToDo opened in
place. Fields follow the doctype meta, as in Desk. Saves go through the document.
"""

import frappe
from frappe import _
from frappe.model.utils.mask import mask_field_value
from frappe.utils import cint

from next_hire.utils import (
	MAX_LIST_ROWS,
	as_time,
	field_filters,
	like_pattern,
	list_count,
	page_size,
	paged,
)
from next_hire.utils.constants import (
	APPOINTMENT_GROUP,
	BRANCH,
	DESIGNATION,
	DOCSTATUS_CANCELLED,
	DOCSTATUS_SUBMITTED,
	EMAIL_TEMPLATE,
	INTERVIEW_PIPELINE_TEMPLATE,
	INTERVIEW_QUESTION,
	INTERVIEW_TYPE,
	JOB_OFFER,
	REJECTION_REASON,
	SCHEDULER_LINK,
	SKILL,
	STAFFING_PLAN,
	STAFFING_PLAN_DETAIL,
	TODO,
)
from next_hire.utils.integrations import frappe_appointment

RECORD_DOCTYPES = (
	BRANCH,
	SKILL,
	DESIGNATION,
	INTERVIEW_TYPE,
	INTERVIEW_QUESTION,
	INTERVIEW_PIPELINE_TEMPLATE,
	EMAIL_TEMPLATE,
	REJECTION_REASON,
)
# Records the app opens in place, from Home and the Candidate page, with no page of their own.
IN_PLACE_DOCTYPES = (JOB_OFFER, TODO)
FORM_DOCTYPES = (*RECORD_DOCTYPES, *IN_PLACE_DOCTYPES, STAFFING_PLAN)
# Layout fields: a section or tab starts a titled group, a column break is ignored.
GROUP_TYPES = ("Section Break", "Tab Break")
LAYOUT_TYPES = (*GROUP_TYPES, "Column Break")
TABLE_TYPES = ("Table", "Table MultiSelect")
# Plural labels that are not the label plus "s".
PLURALS = {BRANCH: "Branches"}
# Field types that hold no value of their own.
NO_VALUE_TYPES = (*LAYOUT_TYPES, "HTML", "Button", "Image", "Fold", "Heading")


# Tables whose rows show only the stock fields, not the columns other apps add.
STOCK_ONLY_TABLES = (STAFFING_PLAN_DETAIL,)

RECORD_SORTS = ("modified", "creation", "name")
# At most this many of a doctype's list view fields show as columns.
MAX_LIST_COLUMNS = 4
# Field types a list column can show as text.
LIST_COLUMN_TYPES = (
	"Data",
	"Select",
	"Link",
	"Int",
	"Float",
	"Currency",
	"Percent",
	"Check",
	"Date",
	"Datetime",
	"Small Text",
	"Read Only",
	"Duration",
)


@frappe.whitelist(methods=["GET"])
def get_records(
	doctype: str,
	search: str | None = None,
	conditions: str | list | None = None,
	sort: str = "modified",
	order: str = "desc",
	limit: int = 20,
	offset: int = 0,
) -> dict:
	"""One page of a Setup list: the records that match `search` (part of the ID or the
	title) and the Filter menu (`conditions`, as in Desk), sorted by `sort` (Last Updated On, Created On or
	ID) in `order`. `columns` are the doctype's list view fields, as Desk shows them."""
	_check_doctype(doctype)
	frappe.has_permission(doctype, "read", throw=True)
	if sort not in RECORD_SORTS or order not in ("asc", "desc"):
		frappe.throw(_("Unknown sort: {0} {1}").format(sort, order))
	meta = frappe.get_meta(doctype)
	title = _title_field(meta)
	columns = _list_columns(meta, title)
	fields = [
		"name",
		"modified",
		*([f"{title} as title"] if title else []),
		*(c["fieldname"] for c in columns),
	]
	limit = page_size(limit, MAX_LIST_ROWS)
	rows = frappe.get_list(
		doctype,
		fields=list(dict.fromkeys(fields)),
		filters=_record_filters(doctype, conditions),
		or_filters=_record_search(meta, search),
		order_by=f"{sort} {order}, name {order}",
		start=max(cint(offset), 0),
		limit=limit + 1,
	)
	return {**paged(rows, limit), "columns": columns}


@frappe.whitelist(methods=["GET"])
def get_records_count(
	doctype: str, search: str | None = None, conditions: str | list | None = None, exact: bool = False
) -> dict:
	"""The number of records `get_records` lists with the same filters. See `list_count`."""
	_check_doctype(doctype)
	frappe.has_permission(doctype, "read", throw=True)
	return list_count(
		doctype,
		_record_filters(doctype, conditions),
		or_filters=_record_search(frappe.get_meta(doctype), search),
		exact=exact,
	)


def _record_search(meta, search: str | None) -> list | None:
	if not search or not search.strip():
		return None
	pattern = like_pattern(search.strip())
	title = _title_field(meta)
	return [["name", "like", pattern], *([[title, "like", pattern]] if title else [])]


def _record_filters(doctype: str, conditions) -> list:
	rows = frappe.parse_json(conditions) if isinstance(conditions, str) else conditions
	return field_filters(doctype, rows)


def _title_field(meta) -> str | None:
	return meta.title_field if meta.title_field and meta.title_field != "name" else None


def _list_columns(meta, title: str | None) -> list[dict]:
	"""The doctype's In List View fields the user can read, after the title, as Desk's
	list view shows them. A `status` Select comes first, as Desk's status indicator."""
	readable = meta.get_permlevel_access("read")
	# A doctype named after a field ("field:question") shows that field as the Name already.
	named_by = (
		(meta.autoname or "").removeprefix("field:") if (meta.autoname or "").startswith("field:") else None
	)
	status = meta.get_field("status")
	shown = [
		df
		for df in meta.fields
		if df.in_list_view
		and df.fieldname not in (title, named_by, "status")
		and df.fieldtype in LIST_COLUMN_TYPES
		and df.permlevel in readable
	]
	if status and status.fieldtype == "Select" and status.permlevel in readable:
		shown.insert(0, status)
	return [
		{"fieldname": df.fieldname, "label": _(df.label), "fieldtype": df.fieldtype}
		for df in shown[:MAX_LIST_COLUMNS]
	]


@frappe.whitelist(methods=["GET"])
def get_record_form(doctype: str, name: str | None = None, defaults: str | dict | None = None) -> dict:
	"""The form of a record, or of a new one, with its fields in Desk's order and its values.
	`defaults` fills a new record's editable fields."""
	_check_doctype(doctype)
	if name:
		frappe.has_permission(doctype, "read", doc=name, throw=True)
		doc = frappe.get_doc(doctype, name)
	else:
		frappe.has_permission(doctype, "create", throw=True)
		doc = frappe.new_doc(doctype)
	meta = frappe.get_meta(doctype)
	fields = _form_fields(meta, doc)
	if not name and defaults:
		defaults = frappe.parse_json(defaults) if isinstance(defaults, str) else defaults
		if not isinstance(defaults, dict):
			frappe.throw(_("defaults must be an object"))
		_apply_defaults(doc, fields, defaults)
	values = {}
	for field in fields:
		fieldname = field.get("fieldname")
		if not fieldname or field["fieldtype"] in NO_VALUE_TYPES:
			continue
		if field["fieldtype"] in TABLE_TYPES:
			columns = field["columns"]
			values[fieldname] = [
				{
					"name": row.name,
					**{
						column["fieldname"]: _form_value(column, row.get(column["fieldname"]))
						for column in columns
					},
				}
				for row in doc.get(fieldname)
			]
		else:
			values[fieldname] = _form_value(field, doc.get(fieldname))
	if name:
		_mask(meta, fields, values)
	draft = not name or doc.docstatus == 0
	editable_after_submit = doc.docstatus == DOCSTATUS_SUBMITTED and any(
		not field["read_only"]
		for field in fields
		if field.get("fieldname") and field["fieldtype"] not in NO_VALUE_TYPES
	)
	return {
		"name": doc.name if name else None,
		"fields": fields,
		"values": values,
		"needs_name": not name and (meta.autoname or "").lower() == "prompt",
		"hide_empty_read_only": bool(frappe.get_system_settings("hide_empty_read_only_fields")),
		# A submitted or cancelled record is read only, as in Desk.
		"can_write": (draft or editable_after_submit)
		and (bool(doc.has_permission("write")) if name else True),
		"can_delete": bool(name and draft and doc.has_permission("delete")),
		"docstatus": doc.docstatus if name else 0,
		"is_submittable": bool(meta.is_submittable),
		"can_submit": bool(name and meta.is_submittable and draft and doc.has_permission("submit")),
		"can_cancel": bool(name and doc.docstatus == DOCSTATUS_SUBMITTED and doc.has_permission("cancel")),
		# A cancelled record not yet replaced can be amended, as in Desk.
		"can_amend": bool(
			name
			and doc.docstatus == DOCSTATUS_CANCELLED
			and frappe.has_permission(doc.doctype, "amend")
			and not frappe.db.exists(doc.doctype, {"amended_from": doc.name})
		),
	}


def _apply_defaults(doc, fields: list[dict], defaults: dict) -> None:
	"""Set the new record's fields from `defaults`, skipping read-only fields. A table
	takes its rows, each with the columns the form shows."""
	for field in fields:
		fieldname = field.get("fieldname")
		if (
			not fieldname
			or fieldname not in defaults
			or field["fieldtype"] in NO_VALUE_TYPES
			or field["read_only"]
		):
			continue
		value = defaults[fieldname]
		if field["fieldtype"] in TABLE_TYPES:
			columns = [column["fieldname"] for column in field["columns"]]
			rows = [row for row in (value or []) if isinstance(row, dict)] if isinstance(value, list) else []
			doc.set(fieldname, [{column: row.get(column) for column in columns} for row in rows])
		else:
			doc.set(fieldname, value)


def _table_rows(doc, fieldname: str, rows: list[dict], columns: list[str]) -> list:
	"""The table's rows from the form: a row it had keeps its hidden and read-only cells
	(the CTC break-up's summary flag), with only the editable cells taken from the form.
	Rows are numbered in the form's order; a row sent twice is kept once."""
	existing = {row.name: row for row in doc.get(fieldname)}
	seen = set()
	result = []
	for row in rows:
		name = row.get("name") if isinstance(row.get("name"), str) else None
		if name and name in seen:
			continue
		seen.add(name)
		cells = {column: row.get(column) for column in columns}
		kept = existing.get(name) if name else None
		if kept:
			kept.update(cells)
		result.append(kept or cells)
	for position, row in enumerate(result, start=1):
		if isinstance(row, dict):
			row["idx"] = position
		else:
			row.idx = position
	return result


@frappe.whitelist(methods=["POST"])
def save_record(
	doctype: str, values: str | dict, name: str | None = None, new_name: str | None = None
) -> str:
	"""Create the record, or save `name`, from the form's values, and return its name.
	Only fields the form shows and the user may change are set. `new_name` names a new
	record whose doctype asks for it."""
	_check_doctype(doctype)
	values = frappe.parse_json(values) if isinstance(values, str) else values
	if name:
		doc = frappe.get_doc(doctype, name)
	else:
		frappe.has_permission(doctype, "create", throw=True)
		doc = frappe.new_doc(doctype)
	meta = frappe.get_meta(doctype)
	for field in _form_fields(meta, doc):
		fieldname = field.get("fieldname")
		if (
			not fieldname
			or field["fieldtype"] in NO_VALUE_TYPES
			or field["read_only"]
			or fieldname not in values
		):
			continue
		value = values[fieldname]
		if field["fieldtype"] in TABLE_TYPES:
			columns = [column["fieldname"] for column in field["columns"] if not column["read_only"]]
			rows = [row for row in (value or []) if any(row.get(column) for column in columns)]
			_check_required_cells(field, rows)
			doc.set(fieldname, _table_rows(doc, fieldname, rows, columns))
		else:
			doc.set(fieldname, value)
	if doctype in BEFORE_SAVE and doc.docstatus == 0:
		BEFORE_SAVE[doctype](doc)
	if name:
		doc.save()
	else:
		if (meta.autoname or "").lower() == "prompt" and not (new_name or "").strip():
			frappe.throw(_("Name is required"))
		doc.insert(set_name=(new_name or "").strip() or None)
	return doc.name


@frappe.whitelist(methods=["POST"])
def submit_record(doctype: str, name: str) -> None:
	"""Submit a saved draft of a submittable record. Frappe checks the submit permission."""
	_check_doctype(doctype)
	frappe.get_doc(doctype, name).submit()


@frappe.whitelist(methods=["POST"])
def cancel_record(doctype: str, name: str) -> None:
	"""Cancel a submitted record. Frappe checks the cancel permission and the links to it."""
	_check_doctype(doctype)
	frappe.get_doc(doctype, name).cancel()


@frappe.whitelist(methods=["POST"])
def amend_record(doctype: str, name: str) -> str:
	"""Desk's Amend: a draft copy of a cancelled record that replaces it, named after it
	(`<name>-1`). It is changed and submitted like any draft. It needs the amend and
	create permissions; a record is amended once"""
	_check_doctype(doctype)
	frappe.has_permission(doctype, "amend", throw=True)
	doc = frappe.get_doc(doctype, name)
	if doc.docstatus != DOCSTATUS_CANCELLED:
		frappe.throw(_("Only a cancelled {0} can be amended.").format(_(doctype)))
	if replaced_by := frappe.db.get_value(doctype, {"amended_from": name}, "name"):
		frappe.throw(_("{0} is already amended as {1}.").format(name, replaced_by))
	amended = frappe.copy_doc(doc)
	amended.amended_from = name
	amended.docstatus = 0
	if before_save := BEFORE_SAVE.get(doctype):
		before_save(amended)
	amended.insert()
	return amended.name


def _staffing_counts(doc) -> None:
	"""Each row's current employees and open jobs of its designation, as Desk's form
	fills them when a designation is picked. HRMS adds them to the planned vacancies."""
	from hrms.hr.doctype.staffing_plan.staffing_plan import get_designation_counts

	for row in doc.get("staffing_details") or []:
		counts = (
			get_designation_counts(row.designation, doc.company) if row.designation and doc.company else None
		)
		row.current_count = cint(counts.get("employee_count")) if counts else 0
		row.current_openings = cint(counts.get("job_openings")) if counts else 0


FORM_HIDDEN_FIELDS = {
	JOB_OFFER: (
		"custom_nh_approval_status",
		"custom_nh_approval_step",
		"custom_nh_approval_tab",
		"custom_nh_approval_chain",
		"custom_nh_approval_log",
	)
}


# Fills read-only values before a save
BEFORE_SAVE = {STAFFING_PLAN: _staffing_counts}


def form_doctypes() -> tuple[str, ...]:
	"""The doctypes these endpoints serve: FORM_DOCTYPES, and frappe_appointment's
	booking pages and interviewer availability when it is installed."""
	return (*FORM_DOCTYPES, *frappe_appointment.app_doctypes())


def _check_doctype(doctype: str) -> None:
	if doctype not in form_doctypes():
		frappe.throw(_("{0} is not a hiring record").format(doctype), frappe.PermissionError)


def _check_required_cells(field: dict, rows: list[dict]) -> None:
	"""Refuse a row with a required cell left empty, with the row and the column. Desk
	checks it after the doctype's own validate, which may fail on the empty cell first
	(frappe_appointment reads every slot's times)."""
	for index, row in enumerate(rows, start=1):
		for column in field["columns"]:
			if (
				column["reqd"]
				and column["fieldtype"] != "Check"
				and row.get(column["fieldname"]) in (None, "")
			):
				frappe.throw(
					_("{0}: {1} is required in row {2}").format(_(field["label"]), column["label"], index),
					frappe.MandatoryError,
				)


def _mask(meta, fields: list[dict], values: dict) -> None:
	"""As in Desk, mask fields restricted by the user's Role Permissions in the record and its child tables, preventing edits"""
	masked = {df.fieldname: df for df in meta.get_masked_fields()}
	for field in fields:
		fieldname = field.get("fieldname")
		if fieldname in masked:
			field["read_only"] = True
			values[fieldname] = mask_field_value(masked[fieldname], values.get(fieldname))
		if field["fieldtype"] not in TABLE_TYPES or not fieldname:
			continue
		child = {
			df.fieldname: df
			for df in frappe.get_meta(field["options"]).get_masked_fields(parenttype=meta.name)
		}
		for column in field.get("columns") or []:
			if column["fieldname"] in child:
				column["read_only"] = True
		for row in values.get(fieldname) or []:
			for column, df in child.items():
				if column in row:
					row[column] = mask_field_value(df, row[column])


def _form_value(field: dict, value):
	"""A value as the form edits it. The database returns a Time as a timedelta, which
	JSON writes as "9:00:00": the form gets "09:00:00"."""
	if field["fieldtype"] == "Time" and value not in (None, ""):
		parsed = as_time(value)
		return parsed.strftime("%H:%M:%S") if parsed else None
	return value


def _form_fields(meta, doc) -> list[dict]:
	"""The fields Desk shows, in its order, without layout-only fields and groups left empty.
	A field shows once: a site's Custom Field that repeats a field's name (Email Template's
	`reference_doctype`) puts it in the meta twice."""
	fields = []
	seen = set()
	for df in meta.fields:
		# A Button runs Desk form code, which Next Hire does not have.
		if (
			df.hidden
			or df.fieldtype in ("Column Break", "Button")
			or df.fieldname in seen
			or df.fieldname in FORM_HIDDEN_FIELDS.get(meta.name, ())
		):
			continue
		seen.add(df.fieldname)
		if df.fieldtype in GROUP_TYPES:
			# A group starts at its break; drop the previous one if nothing followed it, but keep a tab that opens with a section: the offer form steps by tab.
			if (
				fields
				and fields[-1]["fieldtype"] in GROUP_TYPES
				and not (fields[-1]["fieldtype"] == "Tab Break" and df.fieldtype == "Section Break")
			):
				fields.pop()
			if df.label:
				fields.append({"fieldtype": df.fieldtype, "label": _(df.label)})
			continue
		field = _field(df, doc)
		if (
			df.fieldname == SCHEDULER_LINK
			and meta.name == INTERVIEW_TYPE
			and frappe_appointment.installed()
			and frappe.has_permission(APPOINTMENT_GROUP, "read")
		):
			# Pick a booking page instead of pasting its link. Users who cannot read
			# appointment groups keep the link field.
			field.update(
				fieldtype="Select",
				options=frappe_appointment.booking_page_options(doc.get(SCHEDULER_LINK) if doc else None),
			)
		if df.fieldtype in TABLE_TYPES:
			child_meta = frappe.get_meta(df.options)
			stock_only = df.options in STOCK_ONLY_TABLES
			field["columns"] = [
				_column(child, doc)
				for child in child_meta.fields
				if not child.hidden
				and child.fieldtype not in NO_VALUE_TYPES
				and not (
					stock_only
					and child.get("is_custom_field")
					and not child.fieldname.startswith("custom_nh_")
				)
			]
		fields.append(field)
	if fields and fields[-1]["fieldtype"] in GROUP_TYPES:
		fields.pop()
	return fields


def _column(df, doc) -> dict:
	"""A child table's column. On a submitted record, as Desk: only a column allowed on
	submit stays editable, even in a table that is."""
	column = _field(df, None)
	if doc is not None and doc.docstatus == DOCSTATUS_SUBMITTED and not df.allow_on_submit:
		column["read_only"] = True
	return column


def _field(df, doc) -> dict:
	read_only = bool(df.read_only)
	# As Desk: a submitted record keeps only its "allow on submit" fields editable.
	if (
		doc is not None
		and doc.docstatus
		and not (doc.docstatus == DOCSTATUS_SUBMITTED and df.allow_on_submit)
	):
		read_only = True
	if doc is not None and not read_only:
		read_only = not doc.has_permlevel_access_to(df.fieldname, df, permission_type="write")
	# The field a saved record is named after (an Interview Question's text) cannot change:
	# the name stays, and past records link to it.
	description = _(df.description) if df.description else None
	names_record = frappe.get_meta(df.parent).autoname == f"field:{df.fieldname}"
	if doc is not None and not doc.is_new() and doc.meta.autoname == f"field:{df.fieldname}":
		read_only = True
		description = _("A saved record is named after this field, so it cannot change.")
	return {
		"fieldname": df.fieldname,
		"label": _(df.label) if df.label else df.fieldname,
		"fieldtype": df.fieldtype,
		"options": [option for option in (df.options or "").split("\n") if option]
		if df.fieldtype == "Select"
		else df.options,
		"reqd": bool(df.reqd) or names_record,
		"read_only": read_only,
		"description": description,
		"depends_on": df.depends_on or None,
		"mandatory_depends_on": df.mandatory_depends_on or None,
		"read_only_depends_on": df.read_only_depends_on or None,
		# "link_field.target": Desk fills this field from the linked record when the link changes.
		"fetch_from": df.fetch_from or None,
		"fetch_if_empty": bool(df.fetch_if_empty),
		# Desk's grid shows a child table's `in_list_view` columns, `columns` wide (1 to 10).
		"in_list_view": bool(df.in_list_view),
		"is_custom_field": bool(df.get("is_custom_field")),
		"columns_width": cint(df.columns) or None,
	}
