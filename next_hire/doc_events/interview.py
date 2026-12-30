from frappe.model.document import Document

from next_hire.utils.feedback import validate_decision
from next_hire.utils.interview_notes import delete_notes


def validate(doc: Document, method: str | None = None) -> None:
	validate_decision(doc)


def on_trash(doc: Document, method: str | None = None) -> None:
	delete_notes({"interview": doc.name})
