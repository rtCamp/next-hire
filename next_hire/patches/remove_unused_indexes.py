import frappe
from frappe.utils import get_table_name

from next_hire.utils.constants import JOB_OFFER, STATUS_LOG

# Indexes an earlier version added, by doctype.
REMOVED_INDEXES = {
	JOB_OFFER: ("job_applicant", "job_applicant_index"),
	STATUS_LOG: ("changed_on", "changed_on_index"),
}


def execute():
	"""Removes the Job Offer `job_applicant` and Status Log `changed_on` indexes. The
	Search Index Property Setter goes too, so a schema sync does not add the index back."""
	for doctype, (fieldname, index_name) in REMOVED_INDEXES.items():
		frappe.db.delete(
			"Property Setter",
			{"doc_type": doctype, "field_name": fieldname, "property": "search_index"},
		)
		_drop_index(doctype, index_name)
	frappe.clear_cache(doctype=JOB_OFFER)


def _drop_index(doctype: str, index_name: str):
	table = get_table_name(doctype)
	if not frappe.db.has_index(table, index_name):
		return
	if frappe.db.db_type == "postgres":
		frappe.db.sql_ddl(f'DROP INDEX IF EXISTS "{index_name}"')
	else:
		frappe.db.sql_ddl(f"ALTER TABLE `{table}` DROP INDEX `{index_name}`")
