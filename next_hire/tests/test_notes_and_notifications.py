from unittest.mock import patch

import frappe
from frappe.desk.form.utils import add_comment
from frappe.tests import IntegrationTestCase

from next_hire.api import candidate, notifications
from next_hire.api.candidate import journey_steps
from next_hire.tests.utils import make_user
from next_hire.utils.constants import (
	COMMENT,
	INTERVIEW,
	INTERVIEW_FEEDBACK,
	JOB_APPLICANT,
	JOB_OPENING,
	NOTIFICATION_LOG,
	NOTIFICATION_MENTION,
	STAFFING_PLAN,
	USER,
)
from next_hire.utils.integrations import frappe_comment_xt
from next_hire.utils.notifications import candidate_page, set_page_link

WRITER = "nh-notes-writer@example.com"
TAGGED = "nh-notes-tagged@example.com"
LATER = "nh-notes-later@example.com"
OTHER = "nh-notes-other@example.com"
HR_ROLES = ("HR User",)


def make_applicant() -> str:
	"""A candidate written without its doc events: other apps' hooks need data these
	tests do not care about. The test transaction rolls it back."""
	doc = frappe.new_doc(JOB_APPLICANT)
	doc.update(
		{
			"name": f"nh-notes-{frappe.generate_hash(length=8)}",
			"applicant_name": "Notes Test",
			"email_id": f"{frappe.generate_hash(length=8)}@example.com",
			"status": "Open",
		}
	)
	doc.owner = doc.modified_by = "Administrator"
	doc.creation = doc.modified = frappe.utils.now_datetime()
	doc.db_insert()
	return doc.name


def mention(user: str) -> str:
	return f'<span class="mention" data-type="mention" data-id="{user}" data-label="{user}">@{user}</span>'


def mentions_of(user: str, applicant: str) -> int:
	return frappe.db.count(
		NOTIFICATION_LOG,
		{"for_user": user, "type": NOTIFICATION_MENTION, "document_name": applicant},
	)


class TestNotes(IntegrationTestCase):
	def setUp(self):
		for user in (WRITER, TAGGED, LATER, OTHER):
			make_user(user, HR_ROLES)
		self.applicant = make_applicant()
		frappe.set_user(WRITER)
		self.note = add_comment(
			JOB_APPLICANT, self.applicant, f"<p>Please look {mention(TAGGED)}</p>", WRITER, WRITER
		).name

	def tearDown(self):
		frappe.set_user("Administrator")
		# Each test starts clean: its notes and notifications would show in the next one.
		frappe.db.rollback()

	def test_mention_notifies(self):
		self.assertEqual(mentions_of(TAGGED, self.applicant), 1)

	def test_notification_links_to_the_page(self):
		# The hook itself: another installed app may change the link after insert.
		doc = frappe.new_doc(NOTIFICATION_LOG)
		doc.update(
			{
				"type": NOTIFICATION_MENTION,
				"document_type": JOB_APPLICANT,
				"document_name": self.applicant,
				"link": "/desk/job-applicant/x",
			}
		)
		set_page_link(doc)
		self.assertTrue(
			doc.link.endswith(f"/next-hire/candidates/{self.applicant}?tab=activity&activity=notes")
		)
		self.assertEqual(doc.app, "next_hire")

		doc.update({"source_doctype": COMMENT, "source_name": self.note})
		set_page_link(doc)
		self.assertTrue(doc.link.endswith(f"?tab=activity&activity=notes&note={self.note}"))

		# Frappe's own kinds stay in the Desk bell, but open Next Hire, there and in their email.
		doc.update({"type": "Assignment", "app": "hrms", "link": "/desk/job-applicant/x"})
		set_page_link(doc)
		self.assertEqual(doc.app, "hrms")
		self.assertTrue(doc.link.endswith(f"/next-hire/candidates/{self.applicant}"))

		# Next Hire's own alerts keep the page they link to.
		doc.update({"type": "Alert", "link": "/next-hire/candidates/x?tab=interview"})
		set_page_link(doc)
		self.assertEqual(doc.link, "/next-hire/candidates/x?tab=interview")

		doc.update({"document_type": USER, "document_name": WRITER, "link": "/desk/user/x", "app": "frappe"})
		set_page_link(doc)
		self.assertEqual(doc.link, "/desk/user/x")
		self.assertEqual(doc.app, "frappe")

	def test_link_survives_a_desk_link_save(self):
		name = frappe.db.get_value(
			NOTIFICATION_LOG, {"for_user": TAGGED, "document_name": self.applicant}, "name"
		)
		doc = frappe.get_doc(NOTIFICATION_LOG, name)
		self.assertTrue(doc.link.endswith(f"&note={self.note}"))
		doc.link = f"/desk/job-applicant/{self.applicant}#comment-{self.note}"
		doc.save(ignore_permissions=True)
		self.assertTrue(doc.link.endswith(f"&note={self.note}"))

	def test_activity_keeps_the_mention(self):
		note = next(
			item for item in candidate.get_activity(self.applicant)["items"] if item["kind"] == "note"
		)
		self.assertIn(f'data-id="{TAGGED}"', note["html"])
		self.assertTrue(note["can_edit"])
		self.assertFalse(note["edited"])

	def test_note_html_is_sanitized_when_read(self):
		# JSON-looking text skips a plain `sanitize_html`; a row written without
		# Comment's validate must still reach the page clean.
		frappe.db.set_value(COMMENT, self.note, "content", '"<img src=x onerror=alert(1)>"')
		note = next(
			item for item in candidate.get_activity(self.applicant)["items"] if item["kind"] == "note"
		)
		self.assertNotIn("onerror", note["html"])

	def test_edit_notifies_only_the_new_mention(self):
		candidate.update_note(self.note, f"<p>{mention(TAGGED)} and {mention(LATER)}</p>")
		self.assertEqual(mentions_of(TAGGED, self.applicant), 1)
		self.assertEqual(mentions_of(LATER, self.applicant), 1)
		self.assertIn(LATER, frappe.db.get_value(COMMENT, self.note, "content"))

	def test_only_the_writer_edits_or_deletes(self):
		frappe.set_user(OTHER)
		with self.assertRaises(frappe.PermissionError):
			candidate.update_note(self.note, "<p>Changed</p>")
		with self.assertRaises(frappe.PermissionError):
			candidate.delete_note(self.note)
		note = next(
			item for item in candidate.get_activity(self.applicant)["items"] if item["kind"] == "note"
		)
		self.assertFalse(note["can_edit"])
		self.assertFalse(note["can_delete"])

		frappe.set_user(WRITER)
		candidate.delete_note(self.note)
		self.assertFalse(frappe.db.exists(COMMENT, self.note))

	def test_only_notes_on_candidates(self):
		frappe.set_user("Administrator")
		other = frappe.get_doc(
			{
				"doctype": COMMENT,
				"comment_type": "Info",
				"reference_doctype": JOB_APPLICANT,
				"reference_name": self.applicant,
				"content": "x",
			}
		).insert(ignore_permissions=True)
		with self.assertRaises(frappe.DoesNotExistError):
			candidate.delete_note(other.name)


class TestNoteReplies(IntegrationTestCase):
	"""Replies and visibility come from frappe_comment_xt. Without it, notes stay flat."""

	def setUp(self):
		for user in (WRITER, TAGGED, LATER, OTHER):
			make_user(user, HR_ROLES)
		self.applicant = make_applicant()
		frappe.set_user(WRITER)
		self.note = add_comment(JOB_APPLICANT, self.applicant, "<p>First</p>", WRITER, WRITER).name

	def tearDown(self):
		frappe.set_user("Administrator")
		frappe.db.rollback()

	def reply(self, to: str, content: str = "<p>Reply</p>", visibility: str = "Visible to everyone") -> str:
		if not frappe_comment_xt.installed():
			self.skipTest("frappe_comment_xt is not installed")
		from frappe_comment_xt.overrides.whitelist.comment import add_comment_override

		return add_comment_override(
			JOB_APPLICANT, self.applicant, content, "", "", custom_visibility=visibility, custom_reply_to=to
		).name

	def notes(self) -> list[dict]:
		activity = candidate.get_activity(self.applicant)
		self.people = activity["people"]
		return [item for item in activity["items"] if item["kind"] == "note"]

	def test_replies_nest_under_their_note(self):
		frappe.set_user(OTHER)
		first = self.reply(self.note)
		frappe.set_user(WRITER)
		second = self.reply(first)

		notes = self.notes()
		self.assertEqual([note["name"] for note in notes], [self.note])
		self.assertEqual([reply["name"] for reply in notes[0]["replies"]], [first])
		self.assertEqual([reply["name"] for reply in notes[0]["replies"][0]["replies"]], [second])
		self.assertFalse(notes[0]["replies"][0]["can_edit"])
		self.assertIn(OTHER, self.people)

	def test_hidden_comments_stay_hidden(self):
		frappe.set_user(OTHER)
		private_reply = self.reply(self.note, "<p>Mine</p>", "Visible to only you")
		frappe.db.set_value(
			COMMENT,
			add_comment(JOB_APPLICANT, self.applicant, "<p>Own</p>", OTHER, OTHER).name,
			"custom_visibility",
			"Visible to only you",
		)

		self.assertEqual(len(self.notes()), 2)
		self.assertEqual([reply["name"] for reply in self.notes()[-1]["replies"]], [private_reply])
		frappe.set_user(WRITER)
		notes = self.notes()
		self.assertEqual([note["name"] for note in notes], [self.note])
		self.assertEqual(notes[0]["replies"], [])

	def test_delete_removes_the_thread(self):
		frappe.set_user(OTHER)
		first = self.reply(self.note)
		second = self.reply(first)
		frappe.set_user(WRITER)
		candidate.delete_note(self.note)
		for name in (self.note, first, second):
			self.assertFalse(frappe.db.exists(COMMENT, name))

	def test_edit_keeps_mention_rows_in_step(self):
		first = self.reply(self.note)
		candidate.update_note(first, f"<p>{mention(LATER)}</p>")
		mentioned = [row.user for row in frappe.get_doc(COMMENT, first).custom_mentions]
		self.assertEqual(mentioned, [LATER])

	def test_thread_notification_links_to_the_reply(self):
		frappe.set_user(OTHER)
		first = self.reply(self.note)
		link = frappe.db.get_value(
			NOTIFICATION_LOG, {"for_user": WRITER, "document_name": self.applicant}, "link"
		)
		self.assertTrue(link.endswith(f"?tab=activity&activity=notes&note={first}"))

		frappe.set_user(WRITER)
		item = notifications.get_notifications()["items"][0]
		self.assertTrue(item["reply"])
		self.assertTrue(item["path"].endswith(f"&note={first}"))

	def test_without_the_app_notes_stay_flat(self):
		with patch.object(frappe_comment_xt, "installed", return_value=False):
			notes = self.notes()
		self.assertEqual([note["name"] for note in notes], [self.note])
		self.assertNotIn("replies", notes[0])


class TestNotifications(IntegrationTestCase):
	def setUp(self):
		for user in (WRITER, TAGGED):
			make_user(user, HR_ROLES)
		self.applicant = make_applicant()
		frappe.set_user(WRITER)
		self.note = add_comment(
			JOB_APPLICANT, self.applicant, f"<p>{mention(TAGGED)}</p>", WRITER, WRITER
		).name
		frappe.set_user("Administrator")
		# A notification on a record outside hiring stays out of the sheet.
		frappe.get_doc(
			{
				"doctype": NOTIFICATION_LOG,
				"for_user": TAGGED,
				"from_user": WRITER,
				"type": "Alert",
				"subject": "Not hiring",
				"document_type": USER,
				"document_name": WRITER,
			}
		).insert(ignore_permissions=True)
		frappe.set_user(TAGGED)

	def tearDown(self):
		frappe.set_user("Administrator")
		# Each test starts clean: its notes and notifications would show in the next one.
		frappe.db.rollback()

	def test_unread_count_counts_own_hiring_notifications_only(self):
		self.assertEqual(notifications.get_unread_count(), 1)
		notifications.mark_read()
		self.assertEqual(notifications.get_unread_count(), 0)

	def test_sheet_shows_own_hiring_notifications(self):
		data = notifications.get_notifications()
		self.assertEqual([item["docname"] for item in data["items"]], [self.applicant])
		item = data["items"][0]
		self.assertEqual(item["title"], "Notes Test")
		self.assertEqual(item["subtitle"], "Open")
		# A candidate without a job has no stages.
		self.assertEqual(item["journey"], [])
		self.assertEqual(
			item["path"],
			f"/next-hire/candidates/{self.applicant}?tab=activity&activity=notes&note={self.note}",
		)
		self.assertIn("@", item["quote"])
		self.assertFalse(item["reply"])
		self.assertEqual(data["unread"], 1)
		self.assertIn(WRITER, data["people"])

		frappe.set_user(WRITER)
		self.assertEqual(notifications.get_notifications()["items"], [])

	def test_tabs_and_mark_read(self):
		self.assertEqual(len(notifications.get_notifications("mention")["items"]), 1)
		name = notifications.get_notifications("unread")["items"][0]["name"]

		self.assertEqual(notifications.mark_read([name]), 0)
		self.assertEqual(notifications.get_notifications("unread")["items"], [])
		self.assertEqual(notifications.mark_read([name], read=0), 1)
		self.assertEqual(notifications.mark_read(), 0)
		# Mark all leaves notifications outside hiring alone.
		self.assertEqual(
			frappe.db.get_value(NOTIFICATION_LOG, {"for_user": TAGGED, "document_type": USER}, "read"), 0
		)

	def test_mark_read_takes_only_a_list_of_names(self):
		with self.assertRaises(frappe.ValidationError):
			notifications.mark_read('{"like": "%"}')

	def test_cannot_mark_another_users_notification(self):
		name = notifications.get_notifications()["items"][0]["name"]
		frappe.set_user(WRITER)
		notifications.mark_read([name])
		self.assertEqual(frappe.db.get_value(NOTIFICATION_LOG, name, "read"), 0)

	def test_job_link(self):
		self.assertIsNone(notifications.page_path(JOB_OPENING, None))
		self.assertEqual(notifications.page_path(JOB_OPENING, "HR/1"), "/next-hire/jobs/HR%2F1")

	def test_interview_feedback_and_plan_links(self):
		with patch("next_hire.utils.notifications.frappe.db.get_value", return_value="JA-1"):
			self.assertEqual(
				candidate_page(INTERVIEW, "INT-1"), "/next-hire/candidates/JA-1?tab=interview&interview=INT-1"
			)
			self.assertEqual(
				candidate_page(INTERVIEW_FEEDBACK, "FB-1"), "/next-hire/candidates/JA-1?tab=evaluation"
			)
		# The sheet reads no record for them: it uses the link stored on save.
		self.assertIsNone(notifications.page_path(INTERVIEW, "INT-1"))
		self.assertEqual(
			notifications.page_path(STAFFING_PLAN, "SP 1"), "/next-hire/staffing-plans?open=SP%201"
		)

	def test_sheet_shows_only_mentions(self):
		frappe.set_user("Administrator")
		frappe.get_doc(
			{
				"doctype": NOTIFICATION_LOG,
				"for_user": TAGGED,
				"from_user": WRITER,
				"type": "Alert",
				"subject": "An alert on the candidate",
				"document_type": JOB_APPLICANT,
				"document_name": self.applicant,
			}
		).insert(ignore_permissions=True)
		frappe.set_user(TAGGED)
		# Frappe's alerts, assignments and shares stay in the Desk bell: the sheet shows mentions.
		items = notifications.get_notifications()["items"]
		self.assertEqual([item["type"] for item in items], [NOTIFICATION_MENTION])
		self.assertEqual(items[0]["journey"], [])

	def test_journey_steps(self):
		applicant = frappe._dict(custom_nh_stage="Screen", custom_nh_stage_since="2026-11-20 10:00:00")
		steps = journey_steps(applicant, ["Applied", "Screen", "Offer"], {"Applied": "2026-11-10 09:00:00"})
		self.assertEqual([step["state"] for step in steps], ["done", "current", "upcoming"])
		self.assertEqual(steps[0]["on"], "2026-11-10 09:00:00")
		self.assertEqual(steps[1]["on"], "2026-11-20 10:00:00")
		self.assertIsNone(steps[2]["on"])
		self.assertEqual(journey_steps(applicant, [], {}), [])

	def test_unknown_tab(self):
		with self.assertRaises(frappe.ValidationError):
			notifications.get_notifications("everything")
