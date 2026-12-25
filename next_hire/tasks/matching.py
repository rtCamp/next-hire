import frappe
from frappe.utils import cstr

from next_hire.utils.ai import ai_paused
from next_hire.utils.rematch import PAUSED_REMATCHES_KEY, enqueue_rematch


def resume_paused_rematches() -> None:
	"""Every 10 minutes: run again the rematches that met a pause of scoring with AI, once it ended."""
	if ai_paused():
		return
	for key, active_only in frappe.cache.hgetall(PAUSED_REMATCHES_KEY).items():
		job = cstr(key)
		frappe.cache.hdel(PAUSED_REMATCHES_KEY, job)
		enqueue_rematch(job, active_only=bool(active_only))
