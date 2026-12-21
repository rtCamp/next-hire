from next_hire.utils.notifications import set_page_link


def before_insert(doc, method=None):
	set_page_link(doc)
