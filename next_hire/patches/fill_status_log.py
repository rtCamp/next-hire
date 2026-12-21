import json

import frappe

from next_hire.utils.constants import JOB_APPLICANT, STATUS_LOG, VERSION

# Version rows read at a time.
BATCH = 5000
STATUS_LOG_FIELDS = (
	"name",
	"creation",
	"modified",
	"owner",
	"modified_by",
	"applicant",
	"from_status",
	"to_status",
	"changed_by",
	"changed_on",
)


def execute():
	"""Status Log rows for the status changes Frappe kept as Version rows, on a site that
	had Track Changes on for Job Applicant, so the history of older candidates stays when
	tracking is turned off. Only applicants that still exist. For an applicant that
	already has Status Log rows, only the changes before its first row are added."""
	logged = dict(
		frappe.get_all(
			STATUS_LOG,
			fields=["applicant", {"MIN": "changed_on", "as": "since"}],
			group_by="applicant",
			order_by=None,
			as_list=True,
		)
	)
	version = frappe.qb.DocType(VERSION)
	applicant = frappe.qb.DocType(JOB_APPLICANT)
	last = ""
	while True:
		rows = (
			frappe.qb.from_(version)
			.join(applicant)
			.on(applicant.name == version.docname)
			.select(version.name, version.docname, version.owner, version.creation, version.data)
			.where(
				(version.ref_doctype == JOB_APPLICANT)
				& version.data.like('%"status"%')
				& (version.name > last)
			)
			.orderby(version.name)
			.limit(BATCH)
			.run(as_dict=True)
		)
		if not rows:
			break
		last = rows[-1].name
		values = [
			(
				frappe.generate_hash(length=10),
				row.creation,
				row.creation,
				row.owner,
				row.owner,
				row.docname,
				old,
				new,
				row.owner,
				row.creation,
			)
			for row in rows
			if row.docname not in logged or row.creation < logged[row.docname]
			for old, new in _status_changes(row.data)
		]
		if values:
			frappe.db.bulk_insert(STATUS_LOG, STATUS_LOG_FIELDS, values)


def _status_changes(data: str | None) -> list[tuple]:
	"""The (old, new) status pairs in a Version row's changes."""
	try:
		changed = json.loads(data or "{}").get("changed") or []
	except (ValueError, AttributeError):
		return []
	return [
		(row[1], row[2])
		for row in changed
		if isinstance(row, list) and len(row) == 3 and row[0] == "status" and row[1] != row[2]
	]
