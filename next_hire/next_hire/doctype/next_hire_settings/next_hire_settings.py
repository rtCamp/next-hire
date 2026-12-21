# Copyright (c) 2026, rtCamp and contributors
# For license information, please see license.txt

import frappe
from frappe import _
from frappe.model.document import Document
from frappe.permissions import AUTOMATIC_ROLES
from frappe.utils import cint, flt, get_time, validate_url

from next_hire.utils.constants import (
	AI_PROVIDER_ANTHROPIC,
	AI_PROVIDER_OPENAI,
	ALWAYS_CLOSED_STATUSES,
	APPROVER_ROLE,
	APPROVER_USER,
	EMAIL_ACCOUNT,
	JOB_APPLICANT,
	SYSTEM_MANAGER,
)

# Match scoring fields whose change scores every candidate again (`on_update`).
AI_MATCH_FIELDS = (
	"ai_match",
	"ai_provider",
	"ai_base_url",
	"ai_model",
	"ai_api_key",
	"ai_match_weight",
	"ai_job_fields",
	"ai_candidate_fields",
)


class NextHireSettings(Document):
	def validate(self):
		self.validate_assignment_status()
		self.validate_closed_statuses()
		self.validate_careers_site()
		self.validate_email_account()
		self.validate_scheduling_hours()
		self.validate_ai_match()
		self.validate_offer_approval()

	def on_update(self):
		self.rematch_on_ai_change()

	def validate_offer_approval(self):
		"""Each chain step names its role or user. Approval is on only with a step."""
		for row in self.offer_approvers or []:
			row.step_name = (row.step_name or "").strip()
			if row.approver_type == APPROVER_ROLE and not row.role:
				frappe.throw(_("Pick the role of step {0} of the offer approval chain").format(row.idx))
			# Every user holds these, so the step would name everyone (or nobody).
			if row.approver_type == APPROVER_ROLE and row.role in AUTOMATIC_ROLES:
				frappe.throw(
					_("Step {0} of the offer approval chain needs a role given to people, not {1}").format(
						row.idx, frappe.bold(row.role)
					)
				)
			if row.approver_type == APPROVER_USER and not row.user:
				frappe.throw(_("Pick the user of step {0} of the offer approval chain").format(row.idx))
			if row.approver_type != APPROVER_ROLE:
				row.role = None
			if row.approver_type != APPROVER_USER:
				row.user = None
		if cint(self.offer_approval) and not self.offer_approvers:
			frappe.throw(_("Add at least one step to the offer approval chain before turning approval on"))

	def validate_ai_match(self):
		"""An OpenAI-compatible API has an http or https address, kept without a trailing
		slash. A model (and, for Anthropic, an API key) is set while scoring with AI is on.
		The weight is above 0 (`calculate_match` reads 0 as 1). Max Tokens is within the
		API's limit (empty or 0 uses `ai.DEFAULT_MAX_TOKENS`). Each field sent is one that
		may be sent (`ai.sendable_fields`)."""
		from next_hire.utils.ai import MAX_TOKENS_LIMIT, SETTINGS_FIELDS, field_list, sendable_fields

		self.ai_provider = self.ai_provider or AI_PROVIDER_ANTHROPIC
		url = (self.ai_base_url or "").strip().rstrip("/")
		if url and not validate_url(url, valid_schemes=["http", "https"]):
			frappe.throw(_("API Base URL must start with http:// or https://"))
		self.ai_base_url = url or None
		self.ai_model = (self.ai_model or "").strip() or None
		if self.ai_match:
			if not self.ai_model:
				frappe.throw(_("Set the Model before turning on scoring with AI"))
			if self.ai_provider == AI_PROVIDER_OPENAI and not self.ai_base_url:
				frappe.throw(_("Set the API Base URL before turning on scoring with AI"))
			if self.ai_provider == AI_PROVIDER_ANTHROPIC and not self.ai_api_key:
				frappe.throw(_("Set the API Key of your Anthropic account before turning on scoring with AI"))
		if flt(self.ai_match_weight) <= 0:
			self.ai_match_weight = 1
		if cint(self.ai_max_tokens) > MAX_TOKENS_LIMIT:
			frappe.throw(_("Max Tokens can be at most {0}").format(MAX_TOKENS_LIMIT))
		for doctype, settings_field in SETTINGS_FIELDS.items():
			# A field the site no longer has is dropped; one that may not be sent is refused.
			meta = frappe.get_meta(doctype)
			allowed = {field["fieldname"] for field in sendable_fields(doctype)}
			fields = [field for field in field_list(self.get(settings_field)) if meta.has_field(field)]
			if not_allowed := [field for field in fields if field not in allowed]:
				frappe.throw(
					_("These {0} fields cannot be sent: {1}").format(_(doctype), ", ".join(not_allowed))
				)
			self.set(settings_field, "\n".join(fields) or None)
		self.validate_api_change()

	def validate_api_change(self):
		"""Only a System Manager changes the provider or the API address: the background
		workers send candidate data to that address, and could be pointed inside the
		site's own network. Desk and the app's API both save through here."""
		before = self.get_doc_before_save()
		if not before or frappe.session.user == "Administrator" or SYSTEM_MANAGER in frappe.get_roles():
			return
		same_provider = (self.ai_provider or AI_PROVIDER_ANTHROPIC) == (
			before.ai_provider or AI_PROVIDER_ANTHROPIC
		)
		if not same_provider or (self.ai_base_url or None) != (before.ai_base_url or None):
			frappe.throw(
				_("Only a System Manager can change the provider or the API address of Match scoring")
			)

	def rematch_on_ai_change(self):
		"""Score every candidate again when scoring with AI is turned on or off, or its API,
		model, weight or fields sent change. Cached answers make a weight change cheap; a new
		model or new fields call the API once per candidate of an open job. Closed jobs are
		left out: scoring with AI does not score them, so their candidates keep their match."""
		from next_hire.utils.ai import resume_pause
		from next_hire.utils.resume import enqueue_rematch_open_jobs

		before = self.get_doc_before_save()
		if not before or not any(self.get(field) != before.get(field) for field in AI_MATCH_FIELDS):
			return
		resume_pause()
		if self.ai_match or before.ai_match:
			enqueue_rematch_open_jobs()
			self.flags.rescored = True

	def validate_assignment_status(self):
		"""The assignment status is one of the site's Job Applicant statuses."""
		self.assignment_status = (self.assignment_status or "").strip() or None
		if not self.assignment_status:
			return
		options = (frappe.get_meta(JOB_APPLICANT).get_options("status") or "").split("\n")
		if self.assignment_status not in options:
			frappe.throw(
				_("{0} is not a Job Applicant status. Pick one of: {1}").format(
					frappe.bold(self.assignment_status), ", ".join(option for option in options if option)
				)
			)

	def validate_closed_statuses(self):
		"""The closed statuses are Job Applicant statuses, each once, in the order of the
		status options. The always closed ones (`ALWAYS_CLOSED_STATUSES`) are not stored:
		`settings.closed_statuses` adds them."""
		options = [
			option
			for option in (frappe.get_meta(JOB_APPLICANT).get_options("status") or "").split("\n")
			if option
		]
		picked = {line.strip() for line in (self.closed_statuses or "").splitlines() if line.strip()}
		if unknown := sorted(picked - set(options)):
			frappe.throw(
				_("These are not Job Applicant statuses: {0}. Pick from: {1}").format(
					", ".join(unknown), ", ".join(options)
				),
				title=_("Invalid closed status"),
			)
		self.closed_statuses = (
			"\n".join(
				option for option in options if option in picked and option not in ALWAYS_CLOSED_STATUSES
			)
			or None
		)

	def validate_scheduling_hours(self):
		"""The scheduling day ends after it starts, with room for one start time."""
		if not (self.interview_day_start and self.interview_day_end):
			return
		start, end = get_time(self.interview_day_start), get_time(self.interview_day_end)
		if (end.hour * 60 + end.minute) - (start.hour * 60 + start.minute) < int(self.slot_interval or 30):
			frappe.throw(_("Day Ends must be after Day Starts"))

	def validate_email_account(self):
		"""The outgoing account sends mail: Frappe picks the account by the sender's address,
		so one that cannot send would fall back to the site's default without a word."""
		if not self.email_account:
			return
		if not frappe.db.get_value(EMAIL_ACCOUNT, self.email_account, "enable_outgoing"):
			frappe.throw(
				_("{0} cannot send email. Pick an Email Account with Enable Outgoing on.").format(
					frappe.bold(self.email_account)
				)
			)

	def validate_careers_site(self):
		"""The careers site is an http or https address, stored without a trailing slash.
		The job path starts with a slash."""
		url = (self.careers_site_url or "").strip().rstrip("/")
		if url and not validate_url(url, valid_schemes=["http", "https"]):
			frappe.throw(_("Careers Site URL must start with http:// or https://"))
		self.careers_site_url = url or None
		path = (self.careers_job_path or "").strip()
		self.careers_job_path = ("/" + path.lstrip("/")) if path else None
		self.referral_parameter = (self.referral_parameter or "").strip() or None
