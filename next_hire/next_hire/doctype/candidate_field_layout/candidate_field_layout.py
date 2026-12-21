# Copyright (c) 2026, rtCamp and contributors
# For license information, please see license.txt

import frappe
from frappe import _
from frappe.model.document import Document

from next_hire.utils.constants import SYSTEM_MANAGER
from next_hire.utils.field_layout import clean_sections


class CandidateFieldLayout(Document):
	def validate(self):
		self.user = self.user or frappe.session.user
		if self.user != frappe.session.user and SYSTEM_MANAGER not in frappe.get_roles():
			frappe.throw(_("You can change only your own layout"), frappe.PermissionError)
		self.sections = clean_sections(self.sections)
