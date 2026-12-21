from next_hire.install import fill_required_skills
from next_hire.utils.resume import enqueue_rematch_active


def execute():
	"""Jobs matched candidates on their designation's skills; they now match on their own
	required skills. Each job without required skills gets its designation's, then the
	active candidates of every open job are matched again in the background, so no score
	HR works with stays based on a candidate's own designation. Closed jobs and past
	candidates keep their score until a change, or a manual `resume.enqueue_rematch_all`.
	A patch, so it runs once: a job whose skills HR removes later stays without skills.
	A new install does the same from `after_install`."""
	fill_required_skills()
	enqueue_rematch_active()
