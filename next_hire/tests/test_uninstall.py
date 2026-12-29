from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase

from next_hire import uninstall
from next_hire.install import DOCTYPE_PROPERTY_SETTERS, JOB_LEVEL_1_ROLES, PROPERTY_SETTERS, READ_ROLES
from next_hire.tests.utils import make_job
from next_hire.utils.constants import JOB_OPENING, JOB_OPENING_CLOSED, JOB_OPENING_DRAFT

LEVEL_1 = {"parent": JOB_OPENING, "permlevel": 1, "role": ("in", list(JOB_LEVEL_1_ROLES))}


def read_rules() -> int:
	return sum(
		frappe.db.count("Custom DocPerm", {"parent": doctype, "permlevel": 0, "role": ("in", roles)})
		for doctype, roles in READ_ROLES.items()
	)


class TestUninstall(IntegrationTestCase):
	def test_removes_fields_setters_and_level_1_rules(self):
		fields = [
			f"{doctype}-{field['fieldname']}"
			for doctype, doctype_fields in uninstall.custom_fields().items()
			for field in doctype_fields
		]
		setters = {"name": ("in", uninstall.property_setter_names())}
		self.assertEqual(frappe.db.count("Custom Field", {"name": ("in", fields)}), len(fields))
		self.assertGreaterEqual(
			frappe.db.count("Property Setter", setters), len(PROPERTY_SETTERS) + len(DOCTYPE_PROPERTY_SETTERS)
		)
		self.assertTrue(frappe.db.count("Custom DocPerm", LEVEL_1))
		rules = read_rules()

		self.addCleanup(frappe.clear_cache)
		self.addCleanup(frappe.db.rollback)
		# A commit here would make `bench uninstall-app --dry-run` change the site.
		with (
			patch("frappe.database.database.Database.commit", side_effect=AssertionError("commit")),
			patch("frappe.database.database.Database.sql_ddl", side_effect=AssertionError("DDL")),
		):
			uninstall.before_uninstall()

		self.assertFalse(frappe.db.count("Custom Field", {"name": ("in", fields)}))
		self.assertFalse(frappe.db.count("Property Setter", setters))
		self.assertFalse(frappe.db.count("Custom DocPerm", LEVEL_1))
		self.assertEqual(read_rules(), rules)

	def test_draft_jobs_are_closed(self):
		job = make_job()
		frappe.db.set_value(JOB_OPENING, job, "status", JOB_OPENING_DRAFT)
		uninstall.close_unapproved_jobs()
		self.assertEqual(frappe.db.get_value(JOB_OPENING, job, "status"), JOB_OPENING_CLOSED)
