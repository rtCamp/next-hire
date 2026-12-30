import frappe

from next_hire.utils import applicant_match, pipeline
from next_hire.utils.constants import STAGE_LOG, STATUS_LOG
from next_hire.utils.interview_notes import delete_notes
from next_hire.utils.interviews import cancel_on_rejection
from next_hire.utils.referrals import create_referral


def after_insert(doc, method=None):
	create_referral(doc)


def validate(doc, method=None):
	pipeline.validate_applicant(doc)


def before_update_after_submit(doc, method=None):
	pipeline.validate_applicant(doc)


def on_update(doc, method=None):
	pipeline.on_applicant_update(doc)
	applicant_match.on_applicant_update(doc)
	cancel_on_rejection(doc)


def on_update_after_submit(doc, method=None):
	on_update(doc)


def on_trash(doc, method=None):
	# The logs are the applicant's own history; their links would block the delete.
	frappe.db.delete(STAGE_LOG, {"applicant": doc.name})
	frappe.db.delete(STATUS_LOG, {"applicant": doc.name})
	delete_notes({"job_applicant": doc.name})
