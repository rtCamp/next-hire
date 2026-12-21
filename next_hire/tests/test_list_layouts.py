# Run on a test site (the tests create users and layouts):
#   bench --site <test-site> run-tests --module next_hire.tests.test_list_layouts

import frappe
from frappe.tests import IntegrationTestCase

from next_hire.api import layouts
from next_hire.utils.constants import LIST_LAYOUT, USER

OWNER = "nh-layout-owner@example.com"
OTHER = "nh-layout-other@example.com"
MANAGER = "nh-layout-manager@example.com"


def make_user(email: str, *roles: str) -> str:
	if not frappe.db.exists(USER, email):
		user = frappe.get_doc(
			{"doctype": USER, "email": email, "first_name": email.split("@")[0], "send_welcome_email": 0}
		).insert(ignore_permissions=True)
		user.add_roles(*roles)
	return email


def save(title="Screening", **kwargs):
	return layouts.save_layout(
		page=kwargs.pop("page", "Candidates"),
		title=title,
		query=kwargs.pop("query", {"view": "board", "sort": "name"}),
		columns=kwargs.pop("columns", [{"key": "candidate"}, {"key": "stage", "width": "140px"}]),
		**kwargs,
	)


class TestListLayouts(IntegrationTestCase):
	def setUp(self):
		make_user(OWNER, "HR User")
		make_user(OTHER, "HR User")
		make_user(MANAGER, "HR Manager")
		frappe.set_user(OWNER)

	def tearDown(self):
		frappe.set_user("Administrator")

	def titles(self, page="Candidates"):
		return [row["title"] for row in layouts.get_layouts(page)["layouts"]]

	def test_a_layout_keeps_its_query_and_columns(self):
		layout = save(title="<b>Tech</b> screening")
		self.assertEqual(layout["title"], "Tech screening")
		self.assertEqual(layout["query"], {"view": "board", "sort": "name"})
		self.assertEqual(layout["columns"][1], {"key": "stage", "width": "140px"})
		self.assertTrue(layout["mine"] and layout["editable"])
		self.assertNotIn("Tech screening", self.titles("Jobs"))

	def test_a_personal_layout_is_hidden_from_others(self):
		save(title="Mine only")
		frappe.set_user(OTHER)
		self.assertNotIn("Mine only", self.titles())

	def test_anyone_shares_and_others_only_read(self):
		shared = save(title="Team", shared=1)
		self.assertTrue(shared["shared"])
		frappe.set_user(OTHER)
		row = next(
			row for row in layouts.get_layouts("Candidates")["layouts"] if row["name"] == shared["name"]
		)
		self.assertFalse(row["editable"])
		with self.assertRaises(frappe.PermissionError):
			save(title="Renamed", name=shared["name"])
		with self.assertRaises(frappe.PermissionError):
			layouts.delete_layout(shared["name"])
		frappe.set_user(OWNER)
		self.assertFalse(save(title="Team", name=shared["name"], shared=0)["shared"])
		frappe.set_user(OTHER)
		self.assertNotIn("Team", self.titles())

	def test_an_hr_manager_changes_any_layout(self):
		mine = save(title="Private one")
		frappe.set_user(MANAGER)
		self.assertNotIn("Private one", self.titles())
		self.assertEqual(save(title="Renamed by HR", name=mine["name"])["title"], "Renamed by HR")
		layouts.delete_layout(mine["name"])
		self.assertFalse(frappe.db.exists(LIST_LAYOUT, mine["name"]))

	def test_bad_values_are_refused(self):
		with self.assertRaises(frappe.ValidationError):
			save(columns=[{"key": "stage", "width": "calc(1px)"}])
		with self.assertRaises(frappe.ValidationError):
			save(query={"view": ["board"]})
		with self.assertRaises(frappe.ValidationError):
			save(page="Interviews")

	def test_default_layout_opens_the_page(self):
		layout = save(title="Default one")
		layouts.set_default("Candidates", layout["name"])
		self.assertEqual(layouts.get_layouts("Candidates")["default"], layout["name"])
		self.assertEqual(layouts.default_layouts()["Candidates"]["name"], layout["name"])
		layouts.delete_layout(layout["name"])
		self.assertFalse(frappe.db.exists(LIST_LAYOUT, layout["name"]))
		self.assertNotIn("Candidates", layouts.default_layouts())
		layouts.set_default("Candidates")
		self.assertIsNone(layouts.get_layouts("Candidates")["default"])
