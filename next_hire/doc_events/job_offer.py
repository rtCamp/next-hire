from next_hire.utils.offer import validate_job_offer


def before_validate(doc, method=None):
	validate_job_offer(doc)
