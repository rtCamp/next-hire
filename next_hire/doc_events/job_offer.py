from next_hire.utils import offer_approval
from next_hire.utils.constants import JOB_OFFER_CANCELLED
from next_hire.utils.offer import validate_job_offer


def before_validate(doc, method=None):
	validate_job_offer(doc)


def validate(doc, method=None):
	offer_approval.validate_offer(doc)


def before_submit(doc, method=None):
	offer_approval.check_submit(doc)


def on_update(doc, method=None):
	offer_approval.notify_restart(doc)


def before_cancel(doc, method=None):
	doc.status = JOB_OFFER_CANCELLED


def on_cancel(doc, method=None):
	# A revision replaces the offer: it is not withdrawn.
	if not doc.flags.nh_revising:
		offer_approval.withdrawn(doc, doc.flags.nh_withdraw_reason, sent=True)


def on_discard(doc, method=None):
	doc.db_set("status", JOB_OFFER_CANCELLED)
	offer_approval.withdrawn(doc, doc.flags.nh_withdraw_reason)


def on_trash(doc, method=None):
	offer_approval.deleted(doc)
