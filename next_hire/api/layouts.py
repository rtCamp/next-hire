"""Saved list layouts (List Layout) of the Candidates and Jobs pages: the page's URL
query (filters, search, sort, view) and its table columns, saved under a name.

A user creates, changes, shares and deletes their own layouts (role permissions, Only
If Creator); HR Manager and System Manager any layout. Sharing is Frappe's "Share with
everyone" (DocShare `everyone`), which lets every user read the layout. Each user may pick one layout per page as their default, kept as a user default; the
app opens the page with it (boot `default_layouts`)."""

import frappe
from frappe import _
from frappe.permissions import get_role_permissions
from frappe.share import set_docshare_permission
from frappe.utils import cint

from next_hire.utils.constants import LAYOUT_PAGES, LIST_LAYOUT

MAX_LAYOUTS = 100
FIELDS = ["name", "title", "owner", "query", "columns"]


@frappe.whitelist(methods=["GET"])
def get_layouts(page: str) -> dict:
	"""The user's own layouts, then the shared ones, by name."""
	_check_page(page)
	shared = _shared_names()
	rows = frappe.get_list(
		LIST_LAYOUT,
		fields=FIELDS,
		filters={"page": page},
		or_filters=[["owner", "=", frappe.session.user], ["name", "in", shared or [""]]],
		order_by="title asc",
		limit=MAX_LAYOUTS,
	)
	edit_all = _can_edit_all()
	layouts = sorted((_layout(row, shared, edit_all) for row in rows), key=lambda layout: layout["shared"])
	default = _default_name(page)
	return {
		"layouts": layouts,
		"default": default if any(row.name == default for row in rows) else None,
	}


@frappe.whitelist(methods=["POST"])
def save_layout(
	page: str,
	title: str,
	query: str | dict,
	columns: str | list,
	name: str | None = None,
	shared: int | None = None,
) -> dict:
	"""A new layout, or `name` changed. `shared` is left as it is when not sent."""
	_check_page(page)
	if name:
		doc = frappe.get_doc(LIST_LAYOUT, name)
		if doc.page != page:
			frappe.throw(_("This layout belongs to another page"))
	else:
		doc = frappe.new_doc(LIST_LAYOUT)
		doc.page = page
	doc.title = title
	doc.query = query
	doc.columns = columns
	doc.save() if name else doc.insert()
	if shared is not None:
		set_docshare_permission(LIST_LAYOUT, doc.name, None, "read", value=cint(shared), everyone=1)
	return _layout(frappe._dict(doc.as_dict()), _shared_names(), _can_edit_all())


@frappe.whitelist(methods=["POST"])
def delete_layout(name: str) -> None:
	frappe.delete_doc(LIST_LAYOUT, name)


@frappe.whitelist(methods=["POST"])
def set_default(page: str, name: str | None = None) -> None:
	"""The layout the page opens with for this user. No `name`: open the page plain."""
	_check_page(page)
	if not name:
		frappe.defaults.clear_user_default(_default_key(page))
		return
	doc = frappe.get_doc(LIST_LAYOUT, name)
	doc.check_permission("read")
	if doc.page != page:
		frappe.throw(_("This layout belongs to another page"))
	frappe.defaults.set_user_default(_default_key(page), name)


def default_layouts() -> dict:
	"""For the boot data: each page's default layout of the user, when they may still
	read it and the page's doctype."""
	defaults = {}
	for page, doctype in LAYOUT_PAGES.items():
		name = _default_name(page)
		if not name or not frappe.has_permission(doctype, "read"):
			continue
		row = frappe.db.get_value(LIST_LAYOUT, name, [*FIELDS, "page"], as_dict=True)
		if row and row.page == page and frappe.has_permission(LIST_LAYOUT, "read", doc=name):
			defaults[page] = _layout(row, _shared_names(), _can_edit_all())
	return defaults


def _check_page(page: str) -> None:
	if page not in LAYOUT_PAGES:
		frappe.throw(_("Unknown page {0}").format(page))
	frappe.has_permission(LAYOUT_PAGES[page], "read", throw=True)


def _default_key(page: str) -> str:
	return f"next_hire_layout_{page.lower()}"


def _default_name(page: str) -> str | None:
	return frappe.defaults.get_user_default(_default_key(page)) or None


def _shared_names() -> list[str]:
	return frappe.get_all(
		"DocShare",
		filters={"share_doctype": LIST_LAYOUT, "everyone": 1, "read": 1},
		pluck="share_name",
	)


def _can_edit_all() -> bool:
	"""The user's roles may change any layout, not only their own (HR Manager, System Manager)."""
	perms = get_role_permissions(frappe.get_meta(LIST_LAYOUT))
	return bool(perms.get("write")) and "write" not in perms.get("if_owner", {})


def _layout(row, shared: list[str], edit_all: bool) -> dict:
	mine = row.owner == frappe.session.user
	return {
		"name": row.name,
		"title": row.title,
		"shared": row.name in shared,
		"mine": mine,
		"editable": mine or edit_all,
		"query": frappe.parse_json(row.query or "{}"),
		"columns": frappe.parse_json(row.columns or "[]"),
	}
