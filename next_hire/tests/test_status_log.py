# Run on a test site (the tests create a user, a user permission and applicants):
#   bench --site <test-site> run-tests --module next_hire.tests.test_status_log

import json
from unittest import SkipTest

import frappe
from frappe.permissions import add_user_permission
from frappe.tests import IntegrationTestCase, set_user

from next_hire.api.candidate import _status_history
from next_hire.install import INTERVIEW_TIME_FIELDS, make_property_setters
from next_hire.patches import fill_status_log
from next_hire.tests.test_boot import make_user
from next_hire.utils.constants import (
	ALWAYS_CLOSED_STATUSES,
	INTERVIEW,
	JOB_APPLICANT,
	JOB_OPENING,
	NEXT_HIRE_SETTINGS,
	STATUS_LOG,
	VERSION,
)
from next_hire.utils.settings import closed_statuses


def make_applicant(email: str) -> frappe._dict:
	# Stock HRMS does not require a Job Opening, but an installed app may make it mandatory.
	job = frappe.db.get_value(JOB_OPENING, {"status": "Open"}, "name")
	if not job:
		raise SkipTest("No open Job Opening on this site")
	return frappe.get_doc(
		{"doctype": JOB_APPLICANT, "applicant_name": "Status Log Test", "email_id": email, "job_title": job}
	).insert(ignore_permissions=True)


def logs(applicant: str) -> list[tuple]:
	return [
		tuple(row)
		for row in frappe.get_all(
			STATUS_LOG,
			filters={"applicant": applicant},
			fields=["from_status", "to_status"],
			order_by="changed_on asc, creation asc",
			as_list=True,
		)
	]


class TestStatusLog(IntegrationTestCase):
	def test_logs_creation_and_each_change(self):
		applicant = make_applicant("nh-status-log-change@example.com")
		first = applicant.status
		applicant.status = "Hold"
		applicant.save(ignore_permissions=True)
		applicant.save(ignore_permissions=True)

		self.assertEqual(logs(applicant.name), [(None, first), (first, "Hold")])
		history = _status_history(
			frappe._dict(
				name=applicant.name, status="Hold", creation=applicant.creation, owner=applicant.owner
			)
		)
		self.assertEqual([(row["from"], row["status"]) for row in history], [(None, first), (first, "Hold")])

	def test_history_without_a_creation_row(self):
		# A candidate from before the Status Log: only the changes the backfill found.
		applicant = make_applicant("nh-status-log-old@example.com")
		frappe.db.delete(STATUS_LOG, {"applicant": applicant.name})
		frappe.get_doc(
			{
				"doctype": STATUS_LOG,
				"applicant": applicant.name,
				"from_status": "Replied",
				"to_status": "Hold",
			}
		).insert(ignore_permissions=True)
		row = frappe._dict(
			name=applicant.name, status="Hold", creation=applicant.creation, owner=applicant.owner
		)

		self.assertEqual(
			[(r["from"], r["status"]) for r in _status_history(row)], [(None, "Replied"), ("Replied", "Hold")]
		)

	def test_logs_go_with_the_applicant(self):
		applicant = make_applicant("nh-status-log-delete@example.com")

		frappe.delete_doc(JOB_APPLICANT, applicant.name, ignore_permissions=True)

		self.assertFalse(frappe.db.exists(STATUS_LOG, {"applicant": applicant.name}))

	def test_logs_follow_the_applicant(self):
		allowed = make_applicant("nh-status-log-allowed@example.com").name
		hidden = make_applicant("nh-status-log-hidden@example.com").name
		user = make_user("nh-status-log-recruiter@example.com", ["HR User"])
		add_user_permission(JOB_APPLICANT, allowed, user, ignore_permissions=True)
		hidden_log = frappe.get_all(STATUS_LOG, filters={"applicant": hidden}, pluck="name", limit=1)[0]

		with set_user(user):
			seen = set(frappe.get_list(STATUS_LOG, pluck="applicant", limit=0))
			self.assertEqual(seen, {allowed})
			self.assertFalse(frappe.has_permission(STATUS_LOG, "read", doc=hidden_log))

	def test_backfill_copies_version_rows(self):
		applicant = make_applicant("nh-status-log-backfill@example.com")
		frappe.db.delete(STATUS_LOG, {"applicant": applicant.name})
		frappe.get_doc(
			{
				"doctype": VERSION,
				"ref_doctype": JOB_APPLICANT,
				"docname": applicant.name,
				"data": json.dumps({"changed": [["status", "Open", "Replied"], ["phone_number", "", "1"]]}),
			}
		).insert(ignore_permissions=True)

		fill_status_log.execute()

		self.assertEqual(logs(applicant.name), [("Open", "Replied")])


class TestInterviewTimes(IntegrationTestCase):
	def test_interview_date_and_times_are_optional(self):
		make_property_setters()
		frappe.clear_cache(doctype=INTERVIEW)
		meta = frappe.get_meta(INTERVIEW)
		for field in INTERVIEW_TIME_FIELDS:
			self.assertFalse(meta.get_field(field).reqd, field)


class TestClosedStatuses(IntegrationTestCase):
	def setUp(self):
		self.before = frappe.db.get_single_value(NEXT_HIRE_SETTINGS, "closed_statuses")

	def tearDown(self):
		frappe.db.set_single_value(NEXT_HIRE_SETTINGS, "closed_statuses", self.before)
		frappe.clear_document_cache(NEXT_HIRE_SETTINGS, NEXT_HIRE_SETTINGS)

	def test_closed_statuses_come_from_the_settings(self):
		settings = frappe.get_doc(NEXT_HIRE_SETTINGS)
		settings.closed_statuses = "Hold\nHold"
		settings.save(ignore_permissions=True)

		# Stored once, without the always closed ones, which closed_statuses() adds.
		self.assertEqual(settings.closed_statuses, "Hold")
		self.assertEqual(set(closed_statuses()), {"Hold", *ALWAYS_CLOSED_STATUSES})

	def test_the_always_closed_statuses_stay(self):
		settings = frappe.get_doc(NEXT_HIRE_SETTINGS)
		settings.closed_statuses = ""
		settings.save(ignore_permissions=True)

		self.assertEqual(set(closed_statuses()), set(ALWAYS_CLOSED_STATUSES))

	def test_refuses_an_unknown_status(self):
		settings = frappe.get_doc(NEXT_HIRE_SETTINGS)
		settings.closed_statuses = "Not A Status"
		self.assertRaises(frappe.ValidationError, settings.save, ignore_permissions=True)
