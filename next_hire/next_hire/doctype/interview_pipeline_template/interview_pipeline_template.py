# Copyright (c) 2026, rtCamp and contributors
# For license information, please see license.txt

import frappe
from frappe.model.document import Document

from next_hire.utils.constants import INTERVIEW_PIPELINE_TEMPLATE, JOB_OPENING_STAGE
from next_hire.utils.pipeline import STAGE_COLUMNS, validate_stage_rows


class InterviewPipelineTemplate(Document):
	def validate(self):
		"""The same checks as a job's stages: each stage once, and each Team a list of
		valid email addresses."""
		validate_stage_rows(self.stages)


def template_stages(name: str) -> list[dict]:
	"""The stage rows of a template, in order, with the columns a job's stage row has."""
	return frappe.get_all(
		JOB_OPENING_STAGE,
		fields=list(STAGE_COLUMNS),
		filters={"parent": name, "parenttype": INTERVIEW_PIPELINE_TEMPLATE, "parentfield": "stages"},
		order_by="idx asc",
	)
