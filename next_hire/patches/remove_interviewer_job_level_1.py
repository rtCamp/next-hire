import frappe

from next_hire.utils.constants import INTERVIEWER, JOB_OPENING

# Every right but read is off on the rules `install.make_permissions` added.
OFF_RIGHTS = (
	"write",
	"create",
	"delete",
	"submit",
	"cancel",
	"amend",
	"import",
	"share",
	"print",
	"email",
	"if_owner",
)


def execute():
	"""Remove the Interviewer read rule on Job Opening's level 1 (private fields) that an earlier version added. A rule with any other right on is a site's own and stays"""
	frappe.db.delete(
		"Custom DocPerm",
		{
			"parent": JOB_OPENING,
			"role": INTERVIEWER,
			"permlevel": 1,
			"read": 1,
			**dict.fromkeys(OFF_RIGHTS, 0),
		},
	)
	frappe.clear_cache(doctype=JOB_OPENING)
