# Copyright (c) 2026, rtCamp and contributors
# For license information, please see license.txt

import frappe
from frappe import _
from frappe.model.document import Document

from next_hire.utils.constants import INTERVIEW_STAGE, RECRUITMENT_FUNNEL
from next_hire.utils.pipeline import split_list


class RecruitmentFunnel(Document):
	def validate(self):
		"""Each step has a unique name and real stages, and a stage is in one step only,
		so each candidate counts in one step. Stages are stored as "A, B"."""
		known = set(frappe.get_all(INTERVIEW_STAGE, pluck="name"))
		names, owner = set(), {}
		for row in self.steps:
			row.step_name = (row.step_name or "").strip()
			if row.step_name.lower() in names:
				frappe.throw(_("Row {0}: step {1} is listed twice").format(row.idx, row.step_name))
			names.add(row.step_name.lower())

			stages = split_list(row.stages, lower=False)
			unknown = [stage for stage in stages if stage not in known]
			if unknown:
				frappe.throw(
					_("Row {0} ({1}): {2} is not an Interview Stage").format(
						row.idx, row.step_name, ", ".join(unknown)
					)
				)
			for stage in stages:
				if stage in owner:
					frappe.throw(
						_("Stage {0} is in both {1} and {2}").format(stage, owner[stage], row.step_name)
					)
				owner[stage] = row.step_name
			if not stages:
				frappe.throw(_("Row {0} ({1}): pick at least one stage").format(row.idx, row.step_name))
			row.stages = ", ".join(stages)


def funnel_steps() -> list[dict]:
	"""The steps in order: [{"step_name": ..., "stages": [...]}]."""
	doc = frappe.get_cached_doc(RECRUITMENT_FUNNEL)
	return [{"step_name": row.step_name, "stages": split_list(row.stages, lower=False)} for row in doc.steps]
