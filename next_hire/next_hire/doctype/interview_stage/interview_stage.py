# Copyright (c) 2026, rtCamp and contributors
# For license information, please see license.txt

import re

import frappe
from frappe import _
from frappe.model.document import Document


class InterviewStage(Document):
	def validate(self):
		# The Recruitment Funnel stores its stages as "A, B" and splits on these.
		if re.search(r"[,;\n]", self.stage_name or ""):
			frappe.throw(_("A stage name cannot contain a comma, a semicolon or a line break"))
