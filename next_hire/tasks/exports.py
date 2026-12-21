"""Deletes old list exports."""

import frappe
from frappe.utils import add_to_date, now_datetime

from next_hire.api.exports import EXPORT_PARAM, FOLDER_PATH, KEEP_SECONDS
from next_hire.utils.constants import APP_NAME, FILE, NOTIFICATION_ALERT, NOTIFICATION_LOG


def delete_old_exports() -> None:
	"""Hourly: delete export files older than KEEP_SECONDS, with their "ready" notices.
	A failed export's notice has no file and stays."""
	cutoff = add_to_date(now_datetime(), seconds=-KEEP_SECONDS)
	old_files = frappe.get_all(
		FILE, filters={"folder": FOLDER_PATH, "is_folder": 0, "creation": ["<", cutoff]}, pluck="name"
	)
	for name in old_files:
		frappe.delete_doc(FILE, name, ignore_permissions=True)
	frappe.db.delete(
		NOTIFICATION_LOG,
		{
			"app": APP_NAME,
			"type": NOTIFICATION_ALERT,
			# Only a ready notice has this param: `urlencode` writes any other "=" as %3D.
			"link": ["like", f"%{EXPORT_PARAM}=%"],
			"creation": ["<", cutoff],
		},
	)
