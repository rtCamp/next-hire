"""Sends an Email Template and logs it on a document's timeline, and the account Next
Hire's emails go out from.

Frappe picks the Email Account that sends by the sender's address: an outgoing account
with that address, else the site's default outgoing account, with the sender kept as
the From header. So "the account" is a sender string, `Name <address>`, and every
email Next Hire sends passes one: the template's (`next_hire_email_options`), else
the Outgoing Email Account of Next Hire Settings (`default_sender`), else None, which
Frappe fills with the site's default account.
"""

from email.utils import formataddr

import frappe
from frappe.desk.form.load import get_document_email
from frappe.email.doctype.email_account.email_account import EmailAccount
from frappe.email.email_body import get_message_id
from frappe.utils import get_string_between, parse_addr

from next_hire.utils.constants import COMMUNICATION, EMAIL_ACCOUNT, EMAIL_TEMPLATE
from next_hire.utils.settings import get_settings

# Functions called with (template, context) that return email options: `sender`
# and `send_after`. An app can keep its own sender address or delivery time.
EMAIL_OPTIONS_HOOK = "next_hire_email_options"


def default_sender() -> str | None:
	"""The sender of the Outgoing Email Account of Next Hire Settings, `Name <address>`,
	or None when none is set (or it no longer exists or cannot send): Frappe then uses
	the site's default outgoing account."""
	name = get_settings().email_account
	if not name:
		return None
	account = frappe.db.get_value(EMAIL_ACCOUNT, name, ["name", "email_id", "enable_outgoing"], as_dict=True)
	if not account or not account.enable_outgoing or not account.email_id:
		return None
	return formataddr((account.name, account.email_id))


def can_send_email() -> bool:
	"""Whether an email the system sends has an account to go out from: the one of
	Next Hire Settings, else the site's default outgoing account."""
	return bool(default_sender() or EmailAccount.find_default_outgoing())


def outgoing_accounts() -> list[dict]:
	"""The accounts an email can go out from, for a From picker: every Email Account
	with Enable Outgoing on, by name, with its address and its sender string."""
	rows = frappe.get_all(
		EMAIL_ACCOUNT,
		filters={"enable_outgoing": 1},
		fields=["name", "email_id"],
		order_by="name asc",
	)
	return [
		{"name": row.name, "email": row.email_id, "sender": formataddr((row.name, row.email_id))}
		for row in rows
		if row.email_id
	]


def preferred_sender(accounts: list[dict]) -> str | None:
	"""The sender to start a new email with, as Desk picks it: the account of Next Hire
	Settings, else the user's own (an account with their address), else the site's
	default outgoing account when it is one of `accounts`, else None."""
	senders = {account["sender"] for account in accounts}
	if (sender := default_sender()) in senders:
		return sender
	user_email = (frappe.db.get_value("User", frappe.session.user, "email") or "").lower()
	for account in accounts:
		if account["email"].lower() == user_email:
			return account["sender"]
	default = EmailAccount.find_default_outgoing()
	if default and default.default_sender in senders:
		return default.default_sender
	return None


def template_sender(template_doc, context: dict) -> str | None:
	"""The sender the template's options name (`next_hire_email_options`), as an
	address, else None."""
	options = template_options(template_doc, context)
	sender = options.get("sender") or None
	return parse_addr(sender)[1] if sender else None


def template_options(template_doc, context: dict) -> dict:
	"""The email options every app adds for the template: `sender`, `send_after`."""
	options = {}
	for method_path in frappe.get_hooks(EMAIL_OPTIONS_HOOK):
		options.update(frappe.get_attr(method_path)(template_doc, context) or {})
	return options


def send_template(
	template: str,
	recipients: list[str],
	context: dict,
	reference_doctype: str,
	reference_name: str,
	check_permission: bool = True,
	attachments: list[dict] | None = None,
) -> str | None:
	"""Render the template with `context` and email it to `recipients`, with Frappe's
	`{fname, fcontent}` `attachments`.

	- Logged as one Communication on the reference document, so it shows on its timeline.
	- Each recipient gets their own copy, without the others' addresses.
	- Sent from the template's sender (`next_hire_email_options`), else the Outgoing
	  Email Account of Next Hire Settings, else the site's default outgoing account,
	  never from the user who triggered it: a candidate who applies on the website is Guest.
	- Replies go to the document's email address, and there is no unsubscribe link:
	  these are transactional emails about the candidate's application.

	With `check_permission`, the user needs the email permission on the document: use it
	for a user's action (Nudge, Remind). Emails the system sends on its own (stage emails,
	reminders) pass False. Returns the Communication name, or None without recipients.
	"""
	recipients = sorted({email.strip() for email in recipients if email and email.strip()})
	if not recipients:
		return None
	if check_permission:
		frappe.has_permission(reference_doctype, "email", doc=reference_name, throw=True)

	template_doc = frappe.get_doc(EMAIL_TEMPLATE, template)
	rendered = template_doc.get_formatted_email(context)
	options = template_options(template_doc, context)
	return send_email(
		rendered["subject"],
		rendered["message"],
		recipients,
		reference_doctype,
		reference_name,
		sender=options.get("sender"),
		send_after=options.get("send_after"),
		email_template=template,
		attachments=attachments,
	)


def send_email(
	subject: str,
	message: str,
	recipients: list[str],
	reference_doctype: str,
	reference_name: str,
	sender: str | None = None,
	send_after=None,
	email_template: str | None = None,
	attachments: list[dict] | None = None,
) -> str | None:
	"""Email `message` to `recipients` and log it as one Communication on the reference
	document, as `send_template` does (each recipient gets their own copy, replies go to
	the document, no unsubscribe link). Sent from `sender`, else the Outgoing Email
	Account of Next Hire Settings. `attachments` are Frappe's `{fname, fcontent}` files.
	The caller checks the permission. Returns the Communication name, or None without
	recipients."""
	recipients = sorted({email.strip() for email in recipients if email and email.strip()})
	if not recipients:
		return None
	sender = sender or default_sender()
	communication = frappe.get_doc(
		{
			"doctype": COMMUNICATION,
			"subject": subject,
			"content": message,
			"communication_medium": "Email",
			"communication_type": "Communication",
			"sent_or_received": "Sent",
			"sender": sender,
			"recipients": ", ".join(recipients),
			"reference_doctype": reference_doctype,
			"reference_name": reference_name,
			"email_template": email_template,
			"message_id": get_string_between("<", get_message_id(), ">"),
			"has_attachment": 0,
		}
	)
	# The caller checked the action; the email is its follow-up.
	communication.insert(ignore_permissions=True)

	frappe.sendmail(
		recipients=recipients,
		sender=sender,
		send_after=send_after,
		subject=subject,
		message=message,
		reference_doctype=reference_doctype,
		reference_name=reference_name,
		reply_to=get_document_email(reference_doctype, reference_name),
		communication=communication.name,
		attachments=attachments,
		add_unsubscribe_link=0,
	)
	return communication.name
