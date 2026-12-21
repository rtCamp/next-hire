"""Daily offer approval reminders."""

import frappe
from frappe.utils import cint, getdate, today

from next_hire.utils.constants import JOB_OFFER, OFFER_APPROVAL_WAITING
from next_hire.utils.offer_approval import STATUS_FIELD, _remind, enabled
from next_hire.utils.settings import get_settings


def send_approval_reminders() -> None:
	"""Daily: the approvers of each step that has waited `offer_approval_reminder_days`
	working days or more get a reminder, on working days only."""
	if not enabled():
		return
	after = cint(get_settings().offer_approval_reminder_days)
	if after <= 0:
		return
	current = getdate(today())
	names = frappe.get_all(
		JOB_OFFER, filters={"docstatus": 0, STATUS_FIELD: OFFER_APPROVAL_WAITING}, pluck="name"
	)
	for name in names:
		try:
			_remind(name, current, after)
		except Exception:
			# One broken offer must not stop the reminders of the others.
			frappe.log_error(title=f"Offer approval reminder failed for {name}")
