from next_hire.utils import job_approval
from next_hire.utils.pipeline import plain_text, validate_job_opening
from next_hire.utils.rematch import on_job_update


def before_insert(doc, method=None):
	# The job is named from its title before `validate` runs.
	plain_text(doc, "job_title")
	job_approval.start_as_draft(doc)


def validate(doc, method=None):
	validate_job_opening(doc)
	job_approval.validate_job(doc)


def before_update_after_submit(doc, method=None):
	validate_job_opening(doc)


def on_update(doc, method=None):
	on_job_update(doc)
	job_approval.save_log(doc)
	job_approval.notify_on_update(doc)


def on_update_after_submit(doc, method=None):
	on_job_update(doc)


def on_trash(doc, method=None):
	job_approval.delete_log(doc)
