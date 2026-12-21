from next_hire.utils.pipeline import plain_text, validate_job_opening
from next_hire.utils.resume import on_job_update


def before_insert(doc, method=None):
	# The job is named from its title before `validate` runs.
	plain_text(doc, "job_title")


def validate(doc, method=None):
	validate_job_opening(doc)


def before_update_after_submit(doc, method=None):
	validate_job_opening(doc)


def on_update(doc, method=None):
	on_job_update(doc)


def on_update_after_submit(doc, method=None):
	on_job_update(doc)
