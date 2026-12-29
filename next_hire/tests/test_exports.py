import base64
import csv
import io
from datetime import date
from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase
from frappe.utils import add_to_date, now_datetime
from frappe.utils.xlsxutils import read_xlsx_file_from_attached_file

from next_hire.api import exports, notifications
from next_hire.tasks.exports import delete_old_exports
from next_hire.utils import export_fields
from next_hire.utils.constants import APP_NAME, FILE, JOB_OPENING, NOTIFICATION_LOG

SEARCH = "NH Export Test"
TITLE_FIELDS = ["title", "job_type", "department", "location", "employment_type", "state"]


def add_jobs():
	# Rows only, without the Job Opening hooks: the list reads its fields as they are.
	for name, status in (("nh-export-open", "Open"), ("nh-export-closed", "Closed")):
		job = frappe.new_doc(JOB_OPENING, name=name, job_title=f"{SEARCH} {status}", status=status)
		job.department = None
		job.db_insert()


def read(text: str) -> list[list[str]]:
	return list(csv.reader(io.StringIO(text.lstrip("﻿"))))


class TestExports(IntegrationTestCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		add_jobs()

	def setUp(self):
		# The kept exports live in the cache, which a test's rollback does not undo.
		frappe.cache.delete_keys(f"next_hire:export:{frappe.session.user}:")

	def export(self, file_format="csv", **params):
		kwargs = {"file_format": file_format}
		return exports.export_list(
			"jobs",
			{"search": SEARCH, "sort": "title", "order": "asc", **params},
			TITLE_FIELDS,
			page="/next-hire/jobs?state=open",
			**kwargs,
		)

	def test_short_list_comes_back_as_csv_in_the_shown_columns(self):
		answer = self.export()
		self.assertEqual(answer["status"], exports.READY)
		rows = read(answer["csv"])
		self.assertEqual(
			rows[0], ["Job title", "Job type", "Department", "Location", "Employment type", "Status"]
		)
		self.assertEqual([row[0] for row in rows[1:]], [f"{SEARCH} Closed", f"{SEARCH} Open"])
		self.assertEqual([row[-1] for row in rows[1:]], ["Closed", "Open"])
		self.assertTrue(answer["csv"].startswith("﻿"))

	def test_the_list_filters_apply(self):
		rows = read(self.export(state="closed")["csv"])
		self.assertEqual([row[0] for row in rows[1:]], [f"{SEARCH} Closed"])

	def test_only_the_lists_own_params_and_columns_are_taken(self):
		answer = exports.export_list(
			"jobs", {"search": SEARCH, "limit": 1, "secret": "x"}, ["state", "nope", "title", "state"]
		)
		self.assertEqual(read(answer["csv"])[0], ["Status", "Job title"])
		self.assertEqual(len(read(answer["csv"])), 3)
		with self.assertRaises(frappe.ValidationError):
			exports.export_list("jobs", {"search": {"like": "%"}}, ["title"])
		with self.assertRaises(frappe.ValidationError):
			exports.export_list("jobs", {}, ["nope"])
		with self.assertRaises(frappe.ValidationError):
			exports.export_list("users", {}, ["title"])

	def test_long_list_is_built_in_the_background_and_kept(self):
		with (
			patch.object(exports, "list_count", return_value={"count": 1000, "more": True}),
			patch.object(exports.frappe, "enqueue") as enqueue,
			patch.object(exports, "is_job_enqueued", return_value=True),
		):
			answer = self.export()
			self.assertEqual(answer["status"], exports.RUNNING)
			self.assertEqual(exports.get_export(answer["id"])["status"], exports.RUNNING)
			# Run the job here, as the worker would.
			kwargs = enqueue.call_args.kwargs
			exports.build_export(
				kwargs["list_name"],
				kwargs["params"],
				kwargs["fields"],
				kwargs["key"],
				kwargs["page"],
				kwargs["file_format"],
			)
			# Ready only once the job commits, when the File can be read.
			self.assertEqual(exports.get_export(answer["id"])["status"], exports.RUNNING)
			frappe.db.after_commit.run()

			ready = exports.get_export(answer["id"])
			self.assertEqual(ready["status"], exports.READY)
			self.assertEqual(ready["rows"], 2)
			file = frappe.get_doc(FILE, {"file_url": ready["file_url"]})
			self.assertTrue(file.is_private)
			self.assertEqual(file.folder, exports.FOLDER_PATH)
			self.assertEqual(read(file.get_content())[0][0], "Job title")

			# The notification opens the list again and downloads the file there.
			notice = frappe.get_last_doc(NOTIFICATION_LOG, filters={"for_user": frappe.session.user})
			self.assertEqual(notice.app, APP_NAME)
			self.assertIn("ready to download (2 rows)", notice.subject)
			self.assertTrue(notice.link.endswith(f"/next-hire/jobs?state=open&export={answer['id']}"))
			self.assertEqual(
				notifications._app_path(notice.link), f"/next-hire/jobs?state=open&export={answer['id']}"
			)

			# The same export again gets the kept file, without a new job.
			enqueue.reset_mock()
			self.assertEqual(self.export()["file_url"], ready["file_url"])
			enqueue.assert_not_called()

		with patch.object(exports, "_read_table", side_effect=RuntimeError("boom")):
			exports.build_export("jobs", {}, ["title"], "nh-failed-old", "/next-hire/jobs?q=a")
		failed = frappe.get_last_doc(NOTIFICATION_LOG, filters={"for_user": frappe.session.user})

		three_hours_ago = add_to_date(now_datetime(), hours=-3)
		for doctype, name in (
			(FILE, file.name),
			(NOTIFICATION_LOG, notice.name),
			(NOTIFICATION_LOG, failed.name),
		):
			frappe.db.set_value(doctype, name, "creation", three_hours_ago, update_modified=False)
		delete_old_exports()
		self.assertFalse(frappe.db.exists(FILE, file.name))
		self.assertEqual(exports.get_export(answer["id"])["status"], exports.MISSING)
		self.assertFalse(frappe.db.exists(NOTIFICATION_LOG, notice.name))
		self.assertTrue(frappe.db.exists(NOTIFICATION_LOG, failed.name))

	def test_cells_read_as_on_the_page(self):
		self.assertEqual(exports._csv_cell("=SUM(A1)"), "'=SUM(A1)")
		self.assertEqual(exports._csv_cell("-5 days"), "'-5 days")
		self.assertEqual(exports._csv_cell(None), "")
		self.assertEqual(exports._csv_cell(-1), -1)
		self.assertEqual(export_fields.percent(83.3), 83)
		self.assertEqual(export_fields.percent(66.5), 67)
		self.assertEqual(
			export_fields.next_step({"kind": "interview", "label": "HR Round", "date": date(2026, 12, 14)}),
			"HR Round · Mon, Dec 14",
		)
		self.assertEqual(
			export_fields.next_step({"kind": "feedback", "label": None, "date": None}), "Feedback pending"
		)
		self.assertEqual(
			export_fields.current_role(
				{"current_title": "Engineer", "current_company": "Acme", "designation": None}
			),
			"Engineer at Acme",
		)

	def test_a_failed_export_says_so(self):
		with patch.object(exports, "_read_table", side_effect=RuntimeError("boom")):
			exports.build_export("jobs", {}, ["title"], "nh-failed-key", "/next-hire/jobs")
		notice = frappe.get_last_doc(NOTIFICATION_LOG, filters={"for_user": frappe.session.user})
		self.assertIn("failed", notice.subject)
		self.assertTrue(notice.link.endswith("/next-hire/jobs"))
		self.assertEqual(exports.get_export("nh-failed-key")["status"], exports.FAILED)

	def test_the_notification_links_only_to_a_next_hire_page(self):
		self.assertEqual(
			exports._page_path("/next-hire/candidates?job=a&q=b"), "/next-hire/candidates?job=a&q=b"
		)
		for page in (
			"https://evil.example/next-hire/jobs",
			"//evil.example/next-hire/jobs",
			"/app/user",
			"/next-hire/../app",
			None,
			["x"],
		):
			self.assertIsNone(exports._page_path(page), page)
		self.assertEqual(
			exports._with_query("/next-hire/jobs?export=old&q=a", export="new"),
			"/next-hire/jobs?q=a&export=new",
		)
		self.assertIsNone(notifications._app_path("http://site/app/todo"))

	def test_excel_keeps_numbers_and_text(self):
		answer = self.export(file_format="xlsx")
		self.assertTrue(answer["file_name"].endswith(".xlsx"))
		rows = read_xlsx_file_from_attached_file(fcontent=base64.b64decode(answer["content"]))
		self.assertEqual(rows[0][0], "Job title")
		self.assertEqual([row[0] for row in rows[1:]], [f"{SEARCH} Closed", f"{SEARCH} Open"])

	def test_the_dialog_gets_the_fields_by_column(self):
		answer = exports.get_export_fields("candidates")
		self.assertEqual(answer["doctype"], "Job Applicant")
		fields = answer["fields"]
		self.assertEqual(
			[field["key"] for field in fields if field["column"] == "candidate"],
			["candidate", "current_role", "match"],
		)
		statuses = [
			field for field in exports.get_export_fields("jobs")["fields"] if field["column"] == "statuses"
		]
		self.assertTrue(statuses and all(field["key"].startswith("status:") for field in statuses))

	def test_record_fields_come_with_their_labels(self):
		fields = exports.get_export_fields("candidates")["fields"]
		record = {field["key"]: field["label"] for field in fields if field["column"] == export_fields.RECORD}
		self.assertEqual(record["doc:email_id"], "Email Address")
		self.assertEqual(record["doc:name"], "ID")
		# Status is a page field already; a hidden field is left out.
		self.assertNotIn("doc:status", record)
		meta = frappe.get_meta("Job Applicant")
		self.assertFalse(any(meta.get_field(key[4:]) and meta.get_field(key[4:]).hidden for key in record))

		answer = exports.export_list(
			"jobs", {"search": SEARCH, "sort": "title", "order": "asc"}, ["title", "doc:name", "doc:company"]
		)
		rows = read(answer["csv"])
		self.assertEqual(rows[0], ["Job title", "ID", "Company"])
		self.assertEqual(rows[1][:2], [f"{SEARCH} Closed", "nh-export-closed"])

	def test_record_cells_read_as_a_spreadsheet_does(self):
		row = {"doc": {"on": date(2026, 12, 11), "done": 1, "about": "<p>Hello <b>there</b></p>", "n": 3}}
		self.assertEqual(export_fields.record_value("on", "Date")(row), "2026-12-11")
		self.assertEqual(export_fields.record_value("done", "Check")(row), "Yes")
		self.assertEqual(export_fields.record_value("about", "Text Editor")(row), "Hello there")
		self.assertEqual(export_fields.record_value("n", "Int")(row), 3)
		self.assertIsNone(export_fields.record_value("missing", "Data")(row))
		# A Rating is stored 0 to 1, and read as stars; rich text decodes its entities.
		rated = {"doc": {"rating": 0.8, "half": 0.7, "ten": 0.5, "text": "<p>R&amp;D &nbsp;team&#39;s</p>"}}
		self.assertEqual(export_fields.record_value("rating", "Rating")(rated), 4)
		self.assertEqual(export_fields.record_value("half", "Rating")(rated), 3.5)
		self.assertEqual(export_fields.record_value("ten", "Rating", "10")(rated), 5)
		self.assertEqual(export_fields.record_value("text", "Text Editor")(rated), "R&D \xa0team's")

	def test_record_fields_follow_the_apps_permissions(self):
		def keys():
			fields = exports.get_export_fields("candidates")["fields"]
			return {field["key"] for field in fields if field["column"] == export_fields.RECORD}

		self.assertTrue({"doc:email_id", "doc:phone_number", "doc:custom_nh_rejection_reason"} <= keys())

		# Without email, no contact details; without write, no rejection reason: as the
		# Candidate page shows them.
		real = frappe.has_permission
		with patch.object(
			exports.frappe,
			"has_permission",
			side_effect=lambda doctype, ptype="read", *args, **kwargs: (
				False if ptype in ("email", "write") else real(doctype, ptype, *args, **kwargs)
			),
		):
			hidden = keys()
		self.assertFalse({"doc:email_id", "doc:phone_number", "doc:custom_nh_rejection_reason"} & hidden)
		self.assertIn("doc:country", hidden)

		# A field on a permission level the user may not read is not offered, and cannot be asked for.
		meta = frappe.get_meta("Job Applicant")
		readable = [
			name for name in meta.get_permitted_fieldnames(permission_type="read") if name != "country"
		]
		with patch.object(type(meta), "get_permitted_fieldnames", return_value=readable):
			self.assertNotIn("doc:country", keys())
			answer = exports.export_list(
				"candidates", {"search": "nobody-here"}, ["candidate", "doc:country"]
			)
		self.assertEqual(read(answer["csv"])[0], ["Candidate"])

	def test_a_job_that_cannot_be_queued_can_be_asked_again(self):
		with (
			patch.object(exports, "list_count", return_value={"count": 200, "more": True}),
			patch.object(exports, "_enqueue", side_effect=RuntimeError("queue down")),
		):
			with self.assertRaises(RuntimeError):
				self.export()
		key = exports._key("jobs", {"search": SEARCH, "sort": "title", "order": "asc"}, TITLE_FIELDS, "csv")
		self.assertEqual(exports.get_export(key)["status"], exports.MISSING)

	def test_a_running_export_without_its_job_starts_again(self):
		with (
			patch.object(exports, "list_count", return_value={"count": 1000, "more": True}),
			patch.object(exports.frappe, "enqueue") as enqueue,
		):
			answer = self.export()
			self.assertEqual(answer["status"], exports.RUNNING)
			with patch.object(exports, "is_job_enqueued", return_value=True):
				self.assertEqual(self.export()["status"], exports.RUNNING)
			self.assertEqual(enqueue.call_count, 1)
			# The worker was stopped: the cache still says running, but no job is queued.
			self.assertEqual(self.export()["status"], exports.RUNNING)
			self.assertEqual(enqueue.call_count, 2)

	def test_a_running_export_whose_job_died_reads_as_failed(self):
		with (
			patch.object(exports, "list_count", return_value={"count": 1000, "more": True}),
			patch.object(exports.frappe, "enqueue"),
		):
			answer = self.export()
		with patch.object(exports, "is_job_enqueued", return_value=True) as enqueued:
			self.assertEqual(exports.get_export(answer["id"])["status"], exports.RUNNING)
		enqueued.assert_called_with(exports._cache_key(answer["id"]))
		self.assertEqual(exports.get_export(answer["id"])["status"], exports.FAILED)

	def test_export_needs_the_export_permission(self):
		with patch("next_hire.utils.exportable_doctypes", return_value=["Job Opening"]):
			with self.assertRaises(frappe.PermissionError):
				exports.get_export_fields("candidates")
			with self.assertRaises(frappe.PermissionError):
				exports.export_list("candidates", {}, ["candidate"])
			self.assertTrue(exports.get_export_fields("jobs")["fields"])

	def test_boot_tells_the_page_what_the_user_may_export(self):
		from next_hire.www.next_hire import get_boot

		self.assertIn("Job Applicant", get_boot()["can_export"])
		with patch("next_hire.www.next_hire.exportable_doctypes", return_value=[]):
			self.assertEqual(get_boot()["can_export"], [])

	def test_record_values_are_read_only_for_fields_in_the_meta(self):
		name = frappe.db.get_value("Job Opening", {"name": "nh-export-open"})
		rows = exports._records("Job Opening", ["job_title", "not_a_field"], [name])
		self.assertEqual(rows[name].job_title, f"{SEARCH} Open")
		self.assertNotIn("not_a_field", rows[name])
