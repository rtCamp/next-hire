import frappe

from next_hire.api.integrations import PRIMARY, calendar_id
from next_hire.utils.constants import GOOGLE_CALENDAR


def execute():
	"""Google Calendars Next Hire made with `primary` get the user's email, as Desk's do."""
	for row in frappe.get_all(
		GOOGLE_CALENDAR, filters={"google_calendar_id": PRIMARY}, fields=["name", "user"]
	):
		frappe.db.set_value(
			GOOGLE_CALENDAR, row.name, "google_calendar_id", calendar_id(row.user), update_modified=False
		)
