"""Send the Email Queue to Mailpit every few seconds, until the process is stopped.

Next Hire sends mail with `frappe.sendmail`, which only writes an Email Queue row. Frappe's
scheduler sends the rows with its "all" job, by default every 4 minutes, and only the ones older
than 10 seconds (the undo window). The email tests wait for the mail in Mailpit, so the workflow
runs this loop next to the scheduler. Mail then arrives 10 to 12 seconds after the app queued it.

Run from the bench directory, in the background:

	PYTHONPATH=$GITHUB_WORKSPACE/tests/e2e/ci \
	bench --site test_site execute "__import__('mail_flush').run()"
"""

import time
import traceback

import frappe
from frappe.email.queue import flush
from frappe.utils.messages import clear_messages

INTERVAL_SECONDS = 2
CHECK_SUBJECT = "E2E CI mail check"


def run():
	while True:
		try:
			flush()
		except Exception:
			# One bad row must not stop the loop. The traceback goes to the log of the workflow.
			traceback.print_exc()
			frappe.db.rollback()
		# End the transaction. Otherwise the connection keeps its first snapshot and never sees new rows.
		frappe.db.commit()
		clear_messages()
		time.sleep(INTERVAL_SECONDS)


def queue_check_mail():
	"""Queue one mail for the workflow's delivery check. The workflow looks for this subject in Mailpit."""
	frappe.sendmail(recipients=["ci-mail-check@example.com"], subject=CHECK_SUBJECT, message="<p>ok</p>")
