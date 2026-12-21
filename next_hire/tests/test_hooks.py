# Run every test in this file (nothing is written):
#   bench --site <test-site> run-tests --module next_hire.tests.test_hooks

import importlib
import inspect
import pkgutil

import frappe
from frappe.tests import IntegrationTestCase

from next_hire import hooks

PACKAGES = ("api", "doc_events", "tasks", "utils")


def hook_paths() -> list[str]:
	paths = [hooks.after_install, hooks.after_migrate, *hooks.next_hire_match_providers]
	paths += hooks.permission_query_conditions.values()
	paths += hooks.has_permission.values()
	for events in hooks.doc_events.values():
		paths += events.values()
	for key, value in hooks.scheduler_events.items():
		paths += [path for paths in value.values() for path in paths] if key == "cron" else value
	return paths


class TestHooks(IntegrationTestCase):
	def test_every_hook_path_resolves(self):
		for path in hook_paths():
			with self.subTest(path=path):
				self.assertTrue(callable(frappe.get_attr(path)))

	def test_doc_events_follow_the_skeleton(self):
		for doctype, events in hooks.doc_events.items():
			module = frappe.scrub(doctype)
			for event, path in events.items():
				with self.subTest(doctype=doctype, event=event):
					self.assertEqual(path, f"next_hire.doc_events.{module}.{event}")

	def test_scheduled_jobs_live_in_tasks(self):
		for key, value in hooks.scheduler_events.items():
			paths = [path for paths in value.values() for path in paths] if key == "cron" else value
			for path in paths:
				self.assertTrue(path.startswith("next_hire.tasks."), path)

	def test_every_module_imports(self):
		for package in PACKAGES:
			root = importlib.import_module(f"next_hire.{package}")
			for info in pkgutil.walk_packages(root.__path__, f"{root.__name__}."):
				with self.subTest(module=info.name):
					importlib.import_module(info.name)

	def test_whitelisted_methods_live_in_api(self):
		for package in ("doc_events", "tasks", "utils"):
			root = importlib.import_module(f"next_hire.{package}")
			for info in pkgutil.walk_packages(root.__path__, f"{root.__name__}."):
				module = importlib.import_module(info.name)
				for name, fn in inspect.getmembers(module, inspect.isfunction):
					if fn.__module__ == info.name and fn in frappe.whitelisted:
						self.fail(f"{info.name}.{name} is whitelisted outside next_hire.api")

	def test_every_api_names_its_http_methods(self):
		root = importlib.import_module("next_hire.api")
		for info in pkgutil.walk_packages(root.__path__, f"{root.__name__}."):
			module = importlib.import_module(info.name)
			for name, fn in inspect.getmembers(module, inspect.isfunction):
				if fn.__module__ == info.name and fn in frappe.whitelisted:
					with self.subTest(method=f"{info.name}.{name}"):
						self.assertNotIn("DELETE", frappe.allowed_http_methods_for_whitelisted_func[fn])
