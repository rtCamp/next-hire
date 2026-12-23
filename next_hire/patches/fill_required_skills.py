from next_hire.install import fill_required_skills
from next_hire.utils.resume import enqueue_rematch_active


def execute():
	"""Jobs now match on their own required skills. Fill them from the designation and score active
	candidates again."""
	fill_required_skills()
	enqueue_rematch_active()
