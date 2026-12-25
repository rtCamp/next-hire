# Run on a test site:
#   bench --site <test-site> run-tests --module next_hire.tests.test_offer_approval

import re
from datetime import date
from unittest.mock import patch

import frappe
from frappe.custom.doctype.property_setter.property_setter import make_property_setter
from frappe.tests import IntegrationTestCase
from frappe.utils import flt

from next_hire.api import offers as api
from next_hire.utils import merge_rows, offer, offer_approval
from next_hire.utils.constants import (
	APPROVER_HIRING_MANAGERS,
	APPROVER_ROLE,
	APPROVER_USER,
	HIRING_MANAGERS_FIELD,
	JOB_APPLICANT,
	JOB_HIRING_MANAGER,
	JOB_OFFER,
	JOB_OPENING,
	NEXT_HIRE_SETTINGS,
	OFFER_APPROVAL_APPROVED,
	OFFER_APPROVAL_SENT_BACK,
	OFFER_APPROVAL_WAITING,
	USER,
)

HR_MANAGER = "HR Manager"
HR_USER = "HR User"


class TestOfferApproval(IntegrationTestCase):
	"""Offer approval with a two-step chain: the job's hiring managers, then any HR Manager.
	Every change rolls back with the test."""

	def setUp(self):
		# Each test makes three users, Frappe allows 60 new users an hour.
		conf = patch.dict(frappe.local.conf, {"throttle_user_limit": 1000})
		conf.start()
		self.addCleanup(conf.stop)
		mail = patch("frappe.sendmail")
		mail.start()
		self.addCleanup(mail.stop)
		job = frappe.db.get_value(JOB_OPENING, {"docstatus": 0, "designation": ["is", "set"]}, "name")
		if not job:
			self.skipTest("No Job Opening with a designation on this site")
		self.job = frappe.get_doc(JOB_OPENING, job)
		self.recruiter = self._user("recruiter", HR_USER, HR_MANAGER)
		self.manager = self._user("manager", "Interviewer")
		self.hr = self._user("hr", HR_USER, HR_MANAGER)
		frappe.get_doc(
			{
				"doctype": JOB_HIRING_MANAGER,
				"parent": self.job.name,
				"parenttype": JOB_OPENING,
				"parentfield": HIRING_MANAGERS_FIELD,
				"user": self.manager,
				"idx": 99,
			}
		).db_insert()
		self._settings(
			1,
			[
				{"step_name": "Hiring manager", "approver_type": APPROVER_HIRING_MANAGERS},
				{"step_name": "HR Manager", "approver_type": APPROVER_ROLE, "role": HR_MANAGER},
			],
		)
		self.addCleanup(frappe.set_user, "Administrator")
		self.addCleanup(frappe.clear_document_cache, NEXT_HIRE_SETTINGS, NEXT_HIRE_SETTINGS)
		applicant = frappe.get_doc(
			{
				"doctype": JOB_APPLICANT,
				"applicant_name": "NH Approval Test",
				"email_id": f"nh-approval-{frappe.generate_hash(length=8)}@example.com",
				"job_title": self.job.name,
				"designation": self.job.designation,
			}
		).insert(ignore_permissions=True)
		frappe.set_user(self.recruiter)
		self.offer = frappe.get_doc(
			{
				"doctype": JOB_OFFER,
				**offer.offer_defaults(applicant.name),
				"company": self.job.company,
				"ctc": 1200000,
			}
		).insert(ignore_permissions=True)

	def _user(self, label: str, *roles: str) -> str:
		email = f"nh-oa-{label}-{frappe.generate_hash(length=6)}@example.com"
		user = frappe.get_doc(
			{"doctype": USER, "email": email, "first_name": f"NH {label}", "send_welcome_email": 0}
		)
		user.insert(ignore_permissions=True)
		if roles:
			user.add_roles(*roles)
		return user.name

	def _settings(self, on: int, chain: list[dict]) -> None:
		settings = frappe.get_single(NEXT_HIRE_SETTINGS)
		settings.offer_approval = on
		settings.set("offer_approvers", chain)
		settings.save(ignore_permissions=True)
		frappe.clear_document_cache(NEXT_HIRE_SETTINGS, NEXT_HIRE_SETTINGS)

	def _reload(self):
		return frappe.get_doc(JOB_OFFER, self.offer.name)

	def _as(self, user: str):
		frappe.set_user(user)
		return self._reload()

	def _ask(self):
		frappe.set_user(self.recruiter)
		api.request_approval(self.offer.name)

	def test_whole_chain_approves(self):
		self._ask()
		doc = self._reload()
		self.assertEqual(doc.custom_nh_approval_status, OFFER_APPROVAL_WAITING)
		self.assertEqual(doc.custom_nh_approval_step, 1)
		# HR waits for the hiring manager: step 1 is not theirs.
		self.assertFalse(offer_approval.can_decide(self._as(self.hr)))
		frappe.set_user(self.manager)
		api.approve(self.offer.name, "Within band")
		doc = self._reload()
		self.assertEqual(doc.custom_nh_approval_step, 2)
		frappe.set_user(self.hr)
		api.approve(self.offer.name)
		doc = self._reload()
		self.assertEqual(doc.custom_nh_approval_status, OFFER_APPROVAL_APPROVED)
		events = [(row.event, row.user, row.step) for row in doc.custom_nh_approval_log]
		self.assertEqual(
			events,
			[("Requested", self.recruiter, 1), ("Approved", self.manager, 1), ("Approved", self.hr, 2)],
		)
		self.assertEqual(doc.custom_nh_approval_log[1].note, "Within band")
		# Only now can it be submitted.
		frappe.set_user(self.recruiter)
		api.submit_offer(self.offer.name)
		self.assertEqual(self._reload().docstatus, 1)

	def test_submit_waits_for_approval(self):
		frappe.set_user(self.recruiter)
		with self.assertRaises(frappe.ValidationError):
			api.submit_offer(self.offer.name)
		self._ask()
		with self.assertRaises(frappe.ValidationError):
			api.submit_offer(self.offer.name)

	def test_submit_without_approval_when_off(self):
		frappe.set_user("Administrator")
		self._settings(0, [])
		frappe.set_user(self.recruiter)
		api.submit_offer(self.offer.name)
		self.assertEqual(self._reload().docstatus, 1)

	def test_maker_cannot_approve(self):
		"""The recruiter holds HR Manager, yet cannot approve the offer they made and asked for."""
		self._ask()
		frappe.set_user(self.manager)
		api.approve(self.offer.name)
		doc = self._reload()
		self.assertTrue(offer_approval.can_decide(doc, self.hr))
		self.assertFalse(offer_approval.can_decide(doc, self.recruiter))
		frappe.set_user(self.recruiter)
		with self.assertRaises(frappe.PermissionError):
			api.approve(self.offer.name)

	def test_nobody_approves_two_steps(self):
		"""A hiring manager who is also an HR Manager approves only one of the two steps."""
		frappe.set_user("Administrator")
		frappe.get_doc(USER, self.manager).add_roles(HR_MANAGER)
		self._ask()
		frappe.set_user(self.manager)
		api.approve(self.offer.name)
		self.assertFalse(offer_approval.can_decide(self._as(self.manager)))
		self.assertTrue(offer_approval.can_decide(self._as(self.hr)))

	def test_send_back_needs_a_note(self):
		self._ask()
		frappe.set_user(self.manager)
		with self.assertRaises(frappe.ValidationError):
			api.send_back(self.offer.name, "  ")
		api.send_back(self.offer.name, "Lower the CTC")
		doc = self._reload()
		self.assertEqual(doc.custom_nh_approval_status, OFFER_APPROVAL_SENT_BACK)
		self.assertEqual(doc.custom_nh_approval_log[-1].note, "Lower the CTC")
		# The recruiter revises and asks again: a new round from step 1.
		frappe.set_user(self.recruiter)
		doc.ctc = 1100000
		doc.save(ignore_permissions=True)
		self.assertEqual(self._reload().custom_nh_approval_status, OFFER_APPROVAL_SENT_BACK)
		api.request_approval(self.offer.name)
		doc = self._reload()
		self.assertEqual(doc.custom_nh_approval_status, OFFER_APPROVAL_WAITING)
		self.assertEqual(doc.custom_nh_approval_step, 1)
		self.assertEqual(len(offer_approval.current_round(doc)), 1)

	def test_pay_change_starts_again(self):
		self._ask()
		frappe.set_user(self.manager)
		api.approve(self.offer.name)
		frappe.set_user(self.hr)
		api.approve(self.offer.name)
		frappe.set_user(self.recruiter)
		doc = self._reload()
		doc.ctc = 1500000
		doc.save(ignore_permissions=True)
		doc = self._reload()
		self.assertEqual(doc.custom_nh_approval_status, OFFER_APPROVAL_WAITING)
		self.assertEqual(doc.custom_nh_approval_step, 1)
		self.assertEqual(doc.custom_nh_approval_log[-1].event, "Restarted")
		self.assertIn("Cost to Company", doc.custom_nh_approval_log[-1].changes)

	def test_other_edits_keep_the_approval(self):
		self._ask()
		frappe.set_user(self.recruiter)
		doc = self._reload()
		doc.offer_valid_till = doc.offer_date
		doc.save(ignore_permissions=True)
		doc = self._reload()
		self.assertEqual(doc.custom_nh_approval_status, OFFER_APPROVAL_WAITING)
		self.assertEqual(len(doc.custom_nh_approval_log), 1)

	def test_approval_fields_are_not_set_by_hand(self):
		frappe.set_user(self.recruiter)
		doc = self._reload()
		doc.custom_nh_approval_status = OFFER_APPROVAL_APPROVED
		doc.append("custom_nh_approval_log", {"event": "Approved", "user": self.hr})
		doc.save(ignore_permissions=True)
		doc = self._reload()
		self.assertFalse(doc.custom_nh_approval_status)
		self.assertFalse(doc.custom_nh_approval_log)

	def test_step_without_approvers_is_refused(self):
		frappe.set_user("Administrator")
		frappe.db.delete(
			JOB_HIRING_MANAGER,
			{"parent": self.job.name, "parenttype": JOB_OPENING, "parentfield": HIRING_MANAGERS_FIELD},
		)
		with self.assertRaises(frappe.ValidationError):
			self._ask()
		self.assertFalse(self._reload().custom_nh_approval_status)

	def test_approver_reads_the_offer(self):
		"""A hiring manager without Job Offer read opens the offer they approve."""
		frappe.set_user(self.manager)
		with self.assertRaises(frappe.PermissionError):
			api.get_offer(self.offer.name)
		self._ask()
		frappe.set_user(self.manager)
		page = api.get_offer(self.offer.name)
		self.assertTrue(page["approval"]["can_decide"])
		self.assertEqual([step["state"] for step in page["approval"]["steps"]], ["Waiting", "Not asked"])
		row = frappe.get_all(
			JOB_OFFER,
			filters={"name": self.offer.name},
			fields=[
				"name",
				"owner",
				"job_applicant",
				"docstatus",
				offer_approval.STATUS_FIELD,
				offer_approval.STEP_FIELD,
				offer_approval.CHAIN_FIELD,
			],
		)
		self.assertIn(self.offer.name, offer_approval.my_turns(offer_approval.with_logs(row)))

	def test_working_days(self):
		friday, monday = date(2026, 12, 11), date(2026, 12, 14)
		self.assertEqual(offer_approval._working_days(friday, monday, set()), 1)
		self.assertEqual(offer_approval._working_days(friday, monday, {monday}), 0)

	def test_offers_list_columns(self):
		"""A draft is in Draft; once approved it is Ready to Send, on the list and the board."""
		frappe.set_user("Administrator")

		def column_of(name):
			rows = api.get_offers(search="NH Approval Test", limit=100)["rows"]
			return next(row["column"] for row in rows if row["name"] == name)

		self.assertEqual(column_of(self.offer.name), "draft")
		self._ask()
		frappe.set_user(self.manager)
		api.approve(self.offer.name)
		frappe.set_user(self.hr)
		api.approve(self.offer.name)
		frappe.set_user("Administrator")
		self.assertEqual(column_of(self.offer.name), "ready")
		ready = api.get_offers(column="ready", search="NH Approval Test")["rows"]
		self.assertIn(self.offer.name, [row["name"] for row in ready])
		draft = api.get_offers(column="draft", search="NH Approval Test")["rows"]
		self.assertNotIn(self.offer.name, [row["name"] for row in draft])
		# The tile counts what the Ready column lists (other tests' offers share the search).
		summary = api.get_offers_summary(search="NH Approval Test")
		self.assertEqual(summary["columns"]["ready"], len(ready))

	def test_approver_reads_the_letter(self):
		"""The hiring manager has no Job Offer access, yet sees the letter of an offer they approve."""
		frappe.set_user(self.manager)
		with self.assertRaises(frappe.PermissionError):
			api.get_offer_letter(self.offer.name)
		self._ask()
		frappe.set_user(self.manager)
		letter = api.get_offer_letter(self.offer.name)
		self.assertTrue(letter["html"] or letter["error"])
		self.assertTrue(letter["print_format"])

	def test_activity_in_the_candidate_shape(self):
		"""The offer's Activity has the Candidate page's shape: made, approval events and notes."""
		self._ask()
		frappe.set_user(self.manager)
		api.send_back(self.offer.name, "Lower the CTC")
		frappe.set_user(self.recruiter)
		frappe.get_doc(
			{
				"doctype": "Comment",
				"comment_type": "Comment",
				"reference_doctype": JOB_OFFER,
				"reference_name": self.offer.name,
				"content": "Candidate asked for a later joining date",
			}
		).insert(ignore_permissions=True)
		activity = api.get_activity(self.offer.name)
		kinds = [item["kind"] for item in activity["items"]]
		self.assertIn("created", kinds)
		self.assertIn("note", kinds)
		events = [item["event"] for item in activity["items"] if item["kind"] == "approval"]
		self.assertEqual(sorted(events), ["Requested", "Sent back"])
		self.assertIn(self.manager, activity["people"])
		only_notes = api.get_activity(self.offer.name, kinds=["note"])["items"]
		self.assertEqual({item["kind"] for item in only_notes}, {"note"})

	def _sent(self):
		"""The offer approved and submitted, as if emailed to the candidate."""
		self._ask()
		frappe.set_user(self.manager)
		api.approve(self.offer.name)
		frappe.set_user(self.hr)
		api.approve(self.offer.name)
		frappe.set_user(self.recruiter)
		api.submit_offer(self.offer.name)
		api.set_offer_status(self.offer.name, "Awaiting Response")

	def test_status_is_set_by_hand_on_a_sent_offer(self):
		frappe.set_user(self.recruiter)
		with self.assertRaises(frappe.ValidationError):
			api.set_offer_status(self.offer.name, "Accepted")
		self._sent()
		with self.assertRaises(frappe.ValidationError):
			api.set_offer_status(self.offer.name, "Draft")
		self.assertEqual(self._reload().status, "Awaiting Response")

	def test_withdraw_a_sent_offer(self):
		self._sent()
		result = api.withdraw_offer(self.offer.name, "Budget freeze")
		self.assertTrue(result["emailed"])
		doc = self._reload()
		self.assertEqual((doc.docstatus, doc.status), (2, "Cancelled"))
		self.assertEqual(doc.custom_nh_approval_log[-1].event, "Withdrawn")
		self.assertEqual(doc.custom_nh_approval_log[-1].note, "Budget freeze")

	def test_accepted_offer_is_not_withdrawn(self):
		self._sent()
		# A site app may ask for more fields before Accepted; the status alone is what counts.
		frappe.db.set_value(JOB_OFFER, self.offer.name, "status", "Accepted")
		with self.assertRaises(frappe.PermissionError):
			api.withdraw_offer(self.offer.name)

	def test_revision_needs_approval_again(self):
		self._sent()
		revision = api.revise_offer(self.offer.name)
		self.assertEqual(frappe.db.get_value(JOB_OFFER, self.offer.name, "docstatus"), 2)
		new = frappe.get_doc(JOB_OFFER, revision)
		self.assertEqual(new.amended_from, self.offer.name)
		self.assertFalse(new.custom_nh_approval_status)
		self.assertFalse(new.custom_nh_approval_log)
		with self.assertRaises(frappe.ValidationError):
			api.submit_offer(revision)

	def _approved(self):
		self._ask()
		frappe.set_user(self.manager)
		api.approve(self.offer.name)
		frappe.set_user(self.hr)
		api.approve(self.offer.name)
		frappe.set_user(self.recruiter)

	def test_pay_change_sent_with_the_submit_is_refused(self):
		"""Changing the pay in the same request as the submit asks for approval again."""
		self._approved()
		doc = self._reload()
		doc.ctc = 1500000
		with self.assertRaises(frappe.ValidationError):
			doc.submit()

	def test_a_decision_is_checked_against_the_latest_offer(self):
		"""An approver who loaded the offer before a pay change cannot approve the new pay."""
		self._ask()
		frappe.set_user(self.manager)
		api.approve(self.offer.name)
		stale = self._as(self.hr)
		frappe.set_user(self.recruiter)
		doc = self._reload()
		doc.ctc = 1500000
		doc.save(ignore_permissions=True)
		frappe.set_user(self.hr)
		with self.assertRaises(frappe.PermissionError):
			offer_approval.approve(stale)
		self.assertEqual(self._reload().custom_nh_approval_status, OFFER_APPROVAL_WAITING)

	def test_a_step_is_approved_once(self):
		"""Two hiring managers who opened the offer together: the second one's click is refused."""
		second = self._user("manager2", "Interviewer")
		frappe.get_doc(
			{
				"doctype": JOB_HIRING_MANAGER,
				"parent": self.job.name,
				"parenttype": JOB_OPENING,
				"parentfield": HIRING_MANAGERS_FIELD,
				"user": second,
				"idx": 100,
			}
		).db_insert()
		self._ask()
		stale = self._as(second)
		frappe.set_user(self.manager)
		api.approve(self.offer.name)
		frappe.set_user(second)
		with self.assertRaises(frappe.PermissionError):
			offer_approval.approve(stale)
		approvals = [row for row in self._reload().custom_nh_approval_log if row.event == "Approved"]
		self.assertEqual(len(approvals), 1)

	def test_withdrawing_ends_a_waiting_approval(self):
		self._ask()
		frappe.set_user(self.recruiter)
		api.withdraw_offer(self.offer.name, "Role on hold")
		doc = self._reload()
		self.assertEqual(doc.docstatus, 2)
		self.assertFalse(doc.custom_nh_approval_status)
		self.assertEqual(doc.custom_nh_approval_log[-1].event, "Withdrawn")

	def test_a_step_left_without_approvers_can_be_asked_again(self):
		self._ask()
		frappe.set_user("Administrator")
		frappe.db.delete(
			JOB_HIRING_MANAGER,
			{"parent": self.job.name, "parenttype": JOB_OPENING, "parentfield": HIRING_MANAGERS_FIELD},
		)
		self.assertTrue(offer_approval.can_request(self._reload()))

	def test_notifications_escape_the_candidate_name(self):
		frappe.db.set_value(JOB_OFFER, self.offer.name, "applicant_name", "<img src=x onerror=alert(1)>")
		with patch("next_hire.utils.offer_approval.enqueue_create_notification") as notify:
			self._ask()
		subject = notify.call_args.args[1]["subject"]
		self.assertNotIn("<img", subject)
		self.assertIn("&lt;img", subject)

	def test_saved_table_rows_keep_their_hidden_cells(self):
		"""A form save keeps a CTC break-up row's summary flag, which the form does not show."""
		doc = frappe.new_doc(JOB_OFFER)
		row = doc.append("ctc_breakup", {"fixed_components": "Gross Pay", "yearly": 100, "is_summary": 1})
		row.name = "nh-row-1"
		merge_rows(
			doc,
			"ctc_breakup",
			[{"name": "nh-row-1", "fixed_components": "Gross Pay", "yearly": 120}],
			["fixed_components", "per_cycle", "yearly"],
		)
		row = doc.get("ctc_breakup")[0]
		self.assertEqual(row.is_summary, 1)
		self.assertEqual(row.yearly, 120)

	def test_waiting_list_agrees_with_can_decide(self):
		"""The batched turn check of the waiting lists gives the same answer as `can_decide`."""

		def check():
			for user in (self.recruiter, self.manager, self.hr):
				frappe.set_user(user)
				row = frappe.get_all(
					JOB_OFFER,
					filters={"name": self.offer.name},
					fields=[
						"name",
						"owner",
						"job_applicant",
						"docstatus",
						offer_approval.STATUS_FIELD,
						offer_approval.STEP_FIELD,
						offer_approval.CHAIN_FIELD,
					],
				)
				turn = self.offer.name in offer_approval.my_turns(offer_approval.with_logs(row))
				self.assertEqual(turn, offer_approval.can_decide(self._reload()), user)

		check()
		self._ask()
		check()
		frappe.set_user(self.manager)
		api.approve(self.offer.name)
		check()

	def _told(self, action) -> list[tuple[list[str], dict]]:
		with patch("next_hire.utils.offer_approval.enqueue_create_notification") as notify:
			action()
		return [(call.args[0], call.args[1]) for call in notify.call_args_list]

	def test_a_restart_tells_step_one(self):
		self._approved()
		doc = self._reload()
		doc.ctc = 1500000
		told = self._told(doc.save)
		self.assertEqual(len(told), 1)
		users, notice = told[0]
		self.assertIn(self.manager, users)
		self.assertNotIn(self.recruiter, users)
		self.assertIn("needs your approval again", notice["subject"])

	def test_desk_discard_withdraws_a_waiting_offer(self):
		self._ask()
		doc = self._reload()
		told = self._told(doc.discard)
		doc = self._reload()
		self.assertFalse(doc.custom_nh_approval_status)
		self.assertEqual(doc.custom_nh_approval_log[-1].event, "Withdrawn")
		self.assertIn(self.manager, told[0][0])

	def test_desk_delete_tells_the_waiting_step(self):
		self._ask()
		frappe.set_user("Administrator")
		told = self._told(lambda: frappe.delete_doc(JOB_OFFER, self.offer.name))
		self.assertFalse(frappe.db.exists(JOB_OFFER, self.offer.name))
		users, notice = told[0]
		self.assertIn(self.manager, users)
		self.assertIsNone(notice["link"])

	def test_desk_cancel_logs_the_withdrawal(self):
		self._sent()
		frappe.set_user(self.hr)
		self._reload().cancel()
		self.assertEqual(self._reload().custom_nh_approval_log[-1].event, "Withdrawn")

	def test_a_revision_is_not_logged_as_withdrawn(self):
		self._sent()
		api.revise_offer(self.offer.name)
		self.assertNotEqual(self._reload().custom_nh_approval_log[-1].event, "Withdrawn")

	def test_defaults_skip_what_the_user_cannot_read(self):
		"""An HR User who cannot read Holiday List still gets a new offer's defaults."""
		user = self._user("nolist", HR_USER)
		frappe.set_user(user)
		if frappe.has_permission("Holiday List", "read"):
			self.skipTest("HR User reads Holiday List on this site")
		defaults = offer.offer_defaults(self.offer.job_applicant)
		self.assertNotIn("holiday_list", defaults)

	def test_activity_lists_field_changes(self):
		"""Each save shows in Activity: who changed which field, from what to what."""
		if not frappe.get_meta(JOB_OFFER).track_changes:
			self.skipTest("Track Changes is off for Job Offer: run migrate")
		frappe.set_user(self.recruiter)
		doc = self._reload()
		doc.ctc = 1300000
		# Frappe skips Version rows in tests, Activity reads them.
		doc.save(ignore_permissions=True, ignore_version=False)
		items = api.get_activity(self.offer.name)["items"]
		changes = [item for item in items if item["kind"] == "change"]
		self.assertTrue(changes)
		ctc = next(
			field for change in changes for field in change["fields"] if "Cost to Company" in field["label"]
		)
		self.assertEqual(flt(re.sub(r"[^0-9.]", "", ctc["to"])), 1300000)
		self.assertFalse(
			any(field["label"] == "Approval Status" for change in changes for field in change["fields"])
		)

	def test_a_longer_chain_goes_in_order(self):
		"""Four steps (hiring manager, HR Manager, one named user, then a role again): each
		waits for its own approvers, nobody approves two steps, a change restarts at step 1,
		and only the last approval makes the offer Approved."""
		director = self._user("director", "Interviewer")
		finance = self._user("finance", "Accounts Manager")
		frappe.set_user("Administrator")
		self._settings(
			1,
			[
				{"step_name": "Hiring manager", "approver_type": APPROVER_HIRING_MANAGERS},
				{"step_name": "HR Manager", "approver_type": APPROVER_ROLE, "role": HR_MANAGER},
				{"step_name": "Director", "approver_type": APPROVER_USER, "user": director},
				{"step_name": "Finance", "approver_type": APPROVER_ROLE, "role": "Accounts Manager"},
			],
		)
		self._ask()
		order = [(self.manager, 2), (self.hr, 3), (director, 4)]
		for user, next_step in order:
			# Only this step's approver may decide; the later ones wait.
			for other in (self.manager, self.hr, director, finance):
				self.assertEqual(
					offer_approval.can_decide(self._as(other)), other == user, f"{other} at {user}'s step"
				)
			frappe.set_user(user)
			api.approve(self.offer.name)
			doc = self._reload()
			self.assertEqual(
				(doc.custom_nh_approval_status, doc.custom_nh_approval_step),
				(OFFER_APPROVAL_WAITING, next_step),
			)
		# A change before the last step starts again at step 1; earlier approvals no longer count.
		frappe.set_user(self.recruiter)
		doc = self._reload()
		doc.ctc = 1250000
		doc.save(ignore_permissions=True)
		doc = self._reload()
		self.assertEqual(
			(doc.custom_nh_approval_status, doc.custom_nh_approval_step), (OFFER_APPROVAL_WAITING, 1)
		)
		self.assertTrue(offer_approval.can_decide(self._as(self.manager)))
		self.assertFalse(offer_approval.can_decide(self._as(director)))
		for user in (self.manager, self.hr, director):
			frappe.set_user(user)
			api.approve(self.offer.name)
		self.assertEqual(self._reload().custom_nh_approval_status, OFFER_APPROVAL_WAITING)
		frappe.set_user(finance)
		self.assertTrue(offer_approval.can_decide(self._reload()))
		api.approve(self.offer.name)
		doc = self._reload()
		self.assertEqual(doc.custom_nh_approval_status, OFFER_APPROVAL_APPROVED)
		approved = [
			(row.user, row.step) for row in offer_approval.current_round(doc) if row.event == "Approved"
		]
		self.assertEqual(approved, [(self.manager, 1), (self.hr, 2), (director, 3), (finance, 4)])
		frappe.set_user(self.recruiter)
		api.submit_offer(self.offer.name)
		self.assertEqual(self._reload().docstatus, 1)

	def test_changing_the_candidate_starts_again(self):
		"""An offer approved for one candidate cannot go to another without approval."""
		self._approved()
		other = frappe.get_doc(
			{
				"doctype": JOB_APPLICANT,
				"applicant_name": "NH Approval Other",
				"email_id": f"nh-approval-{frappe.generate_hash(length=8)}@example.com",
				"job_title": self.job.name,
				"designation": self.job.designation,
			}
		).insert(ignore_permissions=True)
		doc = self._reload()
		doc.job_applicant = other.name
		doc.save(ignore_permissions=True)
		doc = self._reload()
		self.assertEqual(
			(doc.custom_nh_approval_status, doc.custom_nh_approval_step), (OFFER_APPROVAL_WAITING, 1)
		)
		with self.assertRaises(frappe.ValidationError):
			api.submit_offer(self.offer.name)

	def test_asking_twice_is_refused(self):
		self._ask()
		with self.assertRaises(frappe.ValidationError):
			api.request_approval(self.offer.name)
		requests = [row for row in self._reload().custom_nh_approval_log if row.event == "Requested"]
		self.assertEqual(len(requests), 1)

	def test_a_role_everyone_holds_is_refused(self):
		frappe.set_user("Administrator")
		with self.assertRaises(frappe.ValidationError):
			self._settings(1, [{"step_name": "Everyone", "approver_type": APPROVER_ROLE, "role": "All"}])

	def test_withdrawing_with_nobody_left_still_ends_the_wait(self):
		self._ask()
		frappe.set_user("Administrator")
		frappe.db.delete(
			JOB_HIRING_MANAGER,
			{"parent": self.job.name, "parenttype": JOB_OPENING, "parentfield": HIRING_MANAGERS_FIELD},
		)
		frappe.set_user(self.recruiter)
		api.withdraw_offer(self.offer.name, "Role on hold")
		self.assertFalse(self._reload().custom_nh_approval_status)

	def test_was_sent_tells_a_cancelled_offer_from_a_discarded_draft(self):
		self._approved()
		api.withdraw_offer(self.offer.name)
		self.assertFalse(api.get_offer(self.offer.name)["was_sent"])
		self.setUp()
		self._sent()
		api.withdraw_offer(self.offer.name)
		self.assertTrue(api.get_offer(self.offer.name)["was_sent"])

	def test_saved_rows_are_numbered_in_the_form_order(self):
		"""Removing a row and adding one keeps the order: no two rows share a position, and a
		copied row (a name sent twice) becomes a new one."""
		doc = frappe.new_doc(JOB_OFFER)
		for name, term in (("nh-a", "A"), ("nh-b", "B"), ("nh-c", "C")):
			row = doc.append("offer_terms", {"offer_term": term, "value": term})
			row.name = name
		merge_rows(
			doc,
			"offer_terms",
			[
				{"name": "nh-a", "value": "A"},
				{"name": "nh-c", "value": "C"},
				{"name": "nh-c", "value": "C2"},
				{"value": "D"},
			],
			["offer_term", "value"],
		)
		rows = doc.get("offer_terms")
		self.assertEqual([row.get("idx") for row in rows], [1, 2, 3, 4])
		self.assertEqual([row.get("value") for row in rows], ["A", "C", "C2", "D"])

	def test_a_cancel_from_desk_reads_cancelled(self):
		"""The status follows a plain cancel (Desk's Cancel), not only Next Hire's Withdraw."""
		self._sent()
		doc = self._reload()
		doc.cancel()
		doc = self._reload()
		self.assertEqual((doc.docstatus, doc.status), (2, "Cancelled"))
		self.assertEqual(doc.custom_nh_approval_log[-1].event, "Withdrawn")

	def _hide_pay(self):
		"""The CTC on a permission level the test users do not have (rolled back with the test)."""
		frappe.set_user("Administrator")
		make_property_setter(JOB_OFFER, "ctc", "permlevel", "1", "Int", validate_fields_for_doctype=False)
		frappe.clear_cache(doctype=JOB_OFFER)

		def show_pay():
			frappe.db.delete(
				"Property Setter", {"doc_type": JOB_OFFER, "field_name": "ctc", "property": "permlevel"}
			)
			frappe.clear_cache(doctype=JOB_OFFER)

		self.addCleanup(show_pay)

	def test_pay_is_left_out_for_a_user_who_cannot_see_it(self):
		"""No CTC, break-up, card flag, list value or Activity change for a user without pay."""
		frappe.set_user(self.recruiter)
		doc = self._reload()
		doc.ctc = 1300000
		# Frappe skips Version rows in tests; Activity reads them.
		doc.save(ignore_permissions=True, ignore_version=False)
		self._hide_pay()
		self._ask()
		frappe.set_user(self.manager)
		page = api.get_offer(self.offer.name)
		self.assertFalse(page["can_see_pay"])
		self.assertIsNone(page["offer"]["ctc"])
		self.assertEqual(page["offer"]["ctc_breakup"], [])
		# The letter prints the pay, so it is refused too.
		with self.assertRaises(frappe.PermissionError):
			api.get_offer_letter(self.offer.name)
		changes = [item for item in api.get_activity(self.offer.name)["items"] if item["kind"] == "change"]
		self.assertFalse(
			any("Cost to Company" in field["label"] for change in changes for field in change["fields"])
		)
		frappe.set_user(self.recruiter)
		rows = api.get_offers(search="NH Approval Test", sort="ctc", limit=100)["rows"]
		row = next(row for row in rows if row["name"] == self.offer.name)
		self.assertIsNone(row["ctc"])
		self.assertIsNone(row["pay_range"])

	def test_pay_shows_for_a_user_who_can_see_it(self):
		frappe.set_user(self.recruiter)
		page = api.get_offer(self.offer.name)
		self.assertTrue(page["can_see_pay"])
		self.assertEqual(page["offer"]["ctc"], 1200000)
