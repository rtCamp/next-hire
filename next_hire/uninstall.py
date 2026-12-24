"""Uninstall hook: removes what `install.py` adds to HRMS and ERPNext doctypes. Frappe removes
only records linked to the app's module, and these are not."""

import frappe

from next_hire.install import (
	DOCTYPE_PROPERTY_SETTERS,
	INDEXES,
	JOB_LEVEL_1_ROLES,
	PROPERTY_SETTERS,
	custom_fields,
)
from next_hire.patches.remove_unused_indexes import _drop_index
from next_hire.utils.constants import (
	JOB_OPENING,
	JOB_OPENING_APPROVED,
	JOB_OPENING_CLOSED,
	JOB_OPENING_DRAFT,
)


def before_uninstall():
	close_unapproved_jobs()
	delete_customisations()
	# DDL commits, so it runs last.
	drop_indexes()


def close_unapproved_jobs():
	# Stock Job Opening has only Open and Closed.
	frappe.db.set_value(
		JOB_OPENING,
		{"status": ("in", [JOB_OPENING_DRAFT, JOB_OPENING_APPROVED])},
		"status",
		JOB_OPENING_CLOSED,
		update_modified=False,
	)


def delete_customisations():
	"""Delete the custom fields, property setters and level 1 Job Opening rules. Level 0 read
	rules stay: a site may rely on them."""
	for doctype, fields in custom_fields().items():
		for field in fields:
			frappe.delete_doc(
				"Custom Field",
				f"{doctype}-{field['fieldname']}",
				force=True,
				ignore_permissions=True,
				ignore_missing=True,
			)
	frappe.db.delete("Property Setter", {"name": ("in", property_setter_names())})
	# Keep the rules when a site has its own level 1 fields on Job Opening.
	if not any(field.permlevel == 1 for field in frappe.get_meta(JOB_OPENING, cached=False).fields):
		frappe.db.delete(
			"Custom DocPerm",
			{"parent": JOB_OPENING, "permlevel": 1, "role": ("in", list(JOB_LEVEL_1_ROLES))},
		)
	frappe.clear_cache()


def property_setter_names() -> list[str]:
	names = [f"{doctype}-{field}-{prop}" for doctype, field, prop, *_ in PROPERTY_SETTERS]
	names += [f"{doctype}-main-{prop}" for doctype, prop, *_ in DOCTYPE_PROPERTY_SETTERS]
	names += [
		f"{doctype}-{fields[0]}-search_index"
		for doctype, indexes in INDEXES.items()
		for fields in indexes
		if len(fields) == 1
	]
	return names


def drop_indexes():
	for doctype, indexes in INDEXES.items():
		for fields in indexes:
			_drop_index(doctype, "_".join(fields) + "_index")
