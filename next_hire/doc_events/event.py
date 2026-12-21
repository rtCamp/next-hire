from next_hire.utils.integrations.calendar_push import hold_unchanged_push, release_push
from next_hire.utils.integrations.frappe_appointment import drop_zoom, link_booking


def after_insert(doc, method=None):
	link_booking(doc)


def before_save(doc, method=None):
	hold_unchanged_push(doc)


def on_update(doc, method=None):
	link_booking(doc)
	release_push(doc)


def on_trash(doc, method=None):
	drop_zoom(doc)
