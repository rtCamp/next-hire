from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase, set_user
from frappe.utils import cint

from next_hire.api import scoring, settings
from next_hire.next_hire.doctype.recruitment_funnel.recruitment_funnel import funnel_steps
from next_hire.tests.utils import TEST_STAGES, make_stage, make_user
from next_hire.utils.constants import (
	AI_PROVIDER_ANTHROPIC,
	AI_PROVIDER_OPENAI,
	HR_SETTINGS,
	NEXT_HIRE_SETTINGS,
	RECRUITMENT_FUNNEL,
)

MANAGER = "nh-settings-manager@example.com"
HR_USER = "nh-settings-user@example.com"


class TestSettings(IntegrationTestCase):
	def setUp(self):
		make_user(MANAGER, ["HR Manager"])
		make_user(HR_USER, ["HR User"])
		# The singles are cached: put the database back, then drop the cached copies.
		frappe.db.savepoint("nh_settings")
		self.addCleanup(self.restore)
		frappe.set_user(MANAGER)

	def restore(self):
		frappe.set_user("Administrator")
		frappe.db.rollback(save_point="nh_settings")
		for doctype in (NEXT_HIRE_SETTINGS, HR_SETTINGS, RECRUITMENT_FUNNEL):
			frappe.clear_document_cache(doctype, doctype)

	def test_save_settings_keeps_known_fields_only(self):
		fresh_days = cint(frappe.db.get_single_value(NEXT_HIRE_SETTINGS, "fresh_days")) + 1
		settings.save_settings({"fresh_days": fresh_days, "ai_model": "nh-not-a-settings-field"})
		saved = frappe.get_doc(NEXT_HIRE_SETTINGS)
		self.assertEqual(saved.fresh_days, fresh_days)
		self.assertNotEqual(saved.ai_model, "nh-not-a-settings-field")

	def test_a_reminder_needs_its_template(self):
		with self.assertRaises(frappe.ValidationError):
			settings.save_settings(reminders={"interview_enabled": 1, "interview_template": None})

	def test_an_hr_user_cannot_save_settings(self):
		with set_user(HR_USER), self.assertRaises(frappe.PermissionError):
			settings.save_settings({"fresh_days": 5})

	def test_save_funnel_keeps_the_steps_in_order(self):
		stages = [make_stage(stage) for stage in TEST_STAGES]
		steps = [
			{"step_name": "nh-test Screen", "stages": stages[:2]},
			{"step_name": "nh-test Offer", "stages": stages[2:]},
		]
		settings.save_funnel(steps)
		self.assertEqual(funnel_steps(), steps)

	def test_save_funnel_refuses_a_stage_in_two_steps(self):
		stage = make_stage(TEST_STAGES[0])
		with self.assertRaises(frappe.ValidationError):
			settings.save_funnel(
				[{"step_name": "A", "stages": [stage]}, {"step_name": "B", "stages": [stage]}]
			)

	def test_an_hr_user_reads_the_settings_without_write(self):
		with set_user(HR_USER):
			result = settings.get_settings()
		self.assertFalse(result["can_write"])
		self.assertIn("fresh_days", result["settings"])

	def test_get_stages_searches_by_name(self):
		stage = make_stage(TEST_STAGES[1])
		result = settings.get_stages(search=stage)
		self.assertEqual([row.name for row in result["rows"]], [stage])
		self.assertEqual(result["total"], 1)


class TestSaveScoring(IntegrationTestCase):
	def setUp(self):
		make_user(MANAGER, ["HR Manager"])
		frappe.db.savepoint("nh_scoring")
		self.addCleanup(self.restore)
		for target in (
			"next_hire.utils.rematch.enqueue_rematch_open_jobs",
			"next_hire.utils.ai.resume_pause",
		):
			patcher = patch(target)
			patcher.start()
			self.addCleanup(patcher.stop)
		frappe.set_user(MANAGER)
		self.current = scoring.get_scoring()

	def restore(self):
		frappe.set_user("Administrator")
		frappe.db.rollback(save_point="nh_scoring")
		frappe.clear_document_cache(NEXT_HIRE_SETTINGS, NEXT_HIRE_SETTINGS)

	def save(self, **values):
		current = self.current
		return scoring.save_scoring(
			**{
				"enabled": int(current["enabled"]),
				"provider": current["provider"],
				"base_url": current["base_url"],
				"model": current["model"] or "nh-test-model",
				"weight": current["weight"],
				"job_fields": current["job_fields"],
				"candidate_fields": current["candidate_fields"],
				**values,
			}
		)

	def test_save_scoring_stores_the_weight(self):
		self.save(weight=self.current["weight"] + 1)
		self.assertEqual(
			frappe.db.get_single_value(NEXT_HIRE_SETTINGS, "ai_match_weight"), self.current["weight"] + 1
		)

	def test_only_a_system_manager_changes_the_provider(self):
		other = (
			AI_PROVIDER_OPENAI if self.current["provider"] == AI_PROVIDER_ANTHROPIC else AI_PROVIDER_ANTHROPIC
		)
		with self.assertRaisesRegex(frappe.ValidationError, "Only a System Manager"):
			self.save(enabled=0, provider=other, base_url="https://nh-test.example.com")

	def test_an_unknown_provider_is_refused(self):
		with self.assertRaises(frappe.ValidationError):
			self.save(provider="nh-test")

	def test_an_hr_user_cannot_save_scoring(self):
		with set_user(make_user(HR_USER, ["HR User"])), self.assertRaises(frappe.PermissionError):
			self.save()
