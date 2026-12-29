from frappe.model.document import Document

from next_hire.utils.feedback import validate_decision


def validate(doc: Document, method: str | None = None) -> None:
	validate_decision(doc)
