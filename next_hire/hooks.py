from next_hire.utils.constants import APP_ROUTE

app_name = "next_hire"
app_title = "Next Hire"
app_publisher = "rtCamp"
app_description = "Opensource Recruitment and HR management application"
app_email = "frappe@rtcamp.com"
app_license = "agpl-3.0"

# Apps
# ------------------

required_apps = ["frappe/erpnext", "frappe/hrms"]

add_to_apps_screen = [
	{
		"name": "next_hire",
		"logo": f"/assets/{app_name}/frontend/images/logo.svg",
		"title": "Next Hire",
		"route": APP_ROUTE,
	}
]

# Includes in <head>
# ------------------

# include js, css files in header of desk.html
# app_include_css = "/assets/next_hire/css/next_hire.css"
# app_include_js = "/assets/next_hire/js/next_hire.js"

# include js, css files in header of web template
# web_include_css = "/assets/next_hire/css/next_hire.css"
# web_include_js = "/assets/next_hire/js/next_hire.js"

# include custom scss in every website theme (without file extension ".scss")
# website_theme_scss = "next_hire/public/scss/website"

# include js, css files in header of web form
# webform_include_js = {"doctype": "public/js/doctype.js"}
# webform_include_css = {"doctype": "public/css/doctype.css"}

# include js in page
# page_js = {"page" : "public/js/file.js"}

# include js in doctype views
# doctype_js = {"doctype" : "public/js/doctype.js"}
doctype_js = {
	"Job Applicant": "public/js/job_applicant.js",
}
# doctype_list_js = {"doctype" : "public/js/doctype_list.js"}
# doctype_tree_js = {"doctype" : "public/js/doctype_tree.js"}
# doctype_calendar_js = {"doctype" : "public/js/doctype_calendar.js"}

# Svg Icons
# ------------------
# include app icons in desk
# app_include_icons = "next_hire/public/icons.svg"

# Home Pages
# ----------

# application home page (will override Website Settings)
# home_page = "login"

# website user home page (by Role)
# role_home_page = {
# 	"Role": "home_page"
# }

# Generators
# ----------

# automatically create page for each record of this doctype
# website_generators = ["Web Page"]

# automatically load and sync documents of this doctype from downstream apps
# importable_doctypes = [doctype_1]

# Jinja
# ----------

# add methods and filters to jinja environment
# jinja = {
# 	"methods": "next_hire.utils.jinja_methods",
# 	"filters": "next_hire.utils.jinja_filters"
# }

# Installation
# ------------

# before_install = "next_hire.install.before_install"
# after_install = "next_hire.install.after_install"
after_install = "next_hire.install.after_install"
after_migrate = "next_hire.migrate.after_migrate"

# Uninstallation
# ------------

before_uninstall = "next_hire.uninstall.before_uninstall"
# after_uninstall = "next_hire.uninstall.after_uninstall"

# Integration Setup
# ------------------
# To set up dependencies/integrations with other apps
# Name of the app being installed is passed as an argument

# before_app_install = "next_hire.utils.before_app_install"
# after_app_install = "next_hire.utils.after_app_install"

# Integration Cleanup
# -------------------
# To clean up dependencies/integrations with other apps
# Name of the app being uninstalled is passed as an argument

# before_app_uninstall = "next_hire.utils.before_app_uninstall"
# after_app_uninstall = "next_hire.utils.after_app_uninstall"

# Build
# ------------------
# To hook into the build process

# after_build = "next_hire.build.after_build"

# Desk Notifications
# ------------------
# See frappe.core.notifications.get_notification_config

# notification_config = "next_hire.utils.notifications.get_notification_config"

# Awesome Bar
# -----------
# Extra search results: list of dicts with label, description, route, index.
# route: ["List", "ToDo"], "/desk/docs/some/page", or "https://example.com"
# awesomebar_search = ["next_hire.search.awesomebar_results"]

# Permissions
# -----------
# Permissions evaluated in scripted ways

# A Stage Log or Status Log follows its Job Applicant: a user reads only the logs of applicants they can read.
permission_query_conditions = {
	"Stage Log": "next_hire.query_permissions.stage_log_conditions",
	"Status Log": "next_hire.query_permissions.status_log_conditions",
}
has_permission = {
	"Stage Log": "next_hire.permissions.applicant_log_has_permission",
	"Status Log": "next_hire.permissions.applicant_log_has_permission",
}

override_doctype_class = {"Job Opening": "next_hire.overrides.job_opening.OverrideJobOpening"}

doc_events = {
	"Job Opening": {
		"before_insert": "next_hire.doc_events.job_opening.before_insert",
		"validate": "next_hire.doc_events.job_opening.validate",
		"before_update_after_submit": "next_hire.doc_events.job_opening.before_update_after_submit",
		"on_update": "next_hire.doc_events.job_opening.on_update",
		"on_update_after_submit": "next_hire.doc_events.job_opening.on_update_after_submit",
		"on_trash": "next_hire.doc_events.job_opening.on_trash",
	},
	"Staffing Plan": {
		"validate": "next_hire.doc_events.staffing_plan.validate",
	},
	"Job Applicant": {
		"after_insert": "next_hire.doc_events.job_applicant.after_insert",
		"validate": "next_hire.doc_events.job_applicant.validate",
		"before_update_after_submit": "next_hire.doc_events.job_applicant.before_update_after_submit",
		"on_update": "next_hire.doc_events.job_applicant.on_update",
		"on_update_after_submit": "next_hire.doc_events.job_applicant.on_update_after_submit",
		"on_trash": "next_hire.doc_events.job_applicant.on_trash",
	},
	"Job Offer": {
		"before_validate": "next_hire.doc_events.job_offer.before_validate",
		"validate": "next_hire.doc_events.job_offer.validate",
		"before_submit": "next_hire.doc_events.job_offer.before_submit",
		"on_update": "next_hire.doc_events.job_offer.on_update",
		"before_cancel": "next_hire.doc_events.job_offer.before_cancel",
		"on_cancel": "next_hire.doc_events.job_offer.on_cancel",
		"on_discard": "next_hire.doc_events.job_offer.on_discard",
		"on_trash": "next_hire.doc_events.job_offer.on_trash",
	},
	"Interview": {
		"validate": "next_hire.doc_events.interview.validate",
	},
	"Interview Feedback": {
		"on_submit": "next_hire.doc_events.interview_feedback.on_submit",
	},
	"Employee": {
		"before_insert": "next_hire.doc_events.employee.before_insert",
		"after_insert": "next_hire.doc_events.employee.after_insert",
	},
	"Notification Log": {
		"validate": "next_hire.doc_events.notification_log.validate",
	},
	"Event": {
		"before_insert": "next_hire.doc_events.event.before_insert",
		"after_insert": "next_hire.doc_events.event.after_insert",
		"before_save": "next_hire.doc_events.event.before_save",
		"on_update": "next_hire.doc_events.event.on_update",
		"on_trash": "next_hire.doc_events.event.on_trash",
	},
}

scheduler_events = {
	"daily": [
		"next_hire.tasks.reminders.send_overdue_reminders",
		"next_hire.tasks.offer_approval.send_approval_reminders",
	],
	"hourly": [
		"next_hire.tasks.reminders.send_feedback_reminders",
		"next_hire.tasks.exports.delete_old_exports",
	],
	"cron": {
		"*/10 * * * *": [
			"next_hire.tasks.invite_replies.sync_upcoming",
			"next_hire.tasks.matching.resume_paused_rematches",
		],
		"0 4 * * *": ["next_hire.tasks.assignments.reject_missed_assignments"],
		"30 9 * * *": [
			"next_hire.tasks.job_approval.send_approval_reminders",
			"next_hire.tasks.job_approval.send_review_reminders",
		],
	},
}

# Next Hire extension points
# --------------------------

# Functions that score how well a candidate matches their job. See next_hire/utils/matching.py.
# `ai_match` scores nothing until scoring with AI is on in Next Hire Settings (next_hire/utils/ai.py).
next_hire_match_providers = ["next_hire.utils.matching.skill_match", "next_hire.utils.ai.ai_match"]

# Today's model call count (`utils/ai.py`) survives clear-cache and migrate, so the daily limit holds.
persistent_cache_keys = ["next_hire:ai_calls:*"]

# Functions called with (text, file_url) that read Add candidate fields from a resume:
# return {"values": {...}, "check": [...]} or a dict of values. See next_hire/utils/resume_fields.py.
# next_hire_resume_parsers = ["my_app.recruiting.parse_resume"]

# Functions called with (applicant, from_stage, to_stage) after a stage change.
# See next_hire/utils/pipeline.py.
# next_hire_stage_changed = ["my_app.recruiting.on_stage_changed"]

# Functions called with (applicant, stage_row, context) that return extra values for
# the stage and reminder email templates. See next_hire/utils/pipeline.py.
# next_hire_email_context = ["my_app.recruiting.email_context"]

# Functions called with (interview name, booking link) that return the candidate's own
# booking link, as their stage email sends it: Scheduling links copies and resends it.
# See next_hire/api/calendar.py.
# next_hire_booking_link = ["my_app.recruiting.booking_link"]

# Functions called with (email_template, context) that return `sender` and
# `send_after` for an email Next Hire sends. See next_hire/utils/email.py.
# next_hire_email_options = ["my_app.recruiting.email_options"]

# scheduler_events = {
# 	"all": [
# 		"next_hire.tasks.all"
# 	],
# 	"daily": [
# 		"next_hire.tasks.daily"
# 	],
# 	"hourly": [
# 		"next_hire.tasks.hourly"
# 	],
# 	"weekly": [
# 		"next_hire.tasks.weekly"
# 	],
# 	"monthly": [
# 		"next_hire.tasks.monthly"
# 	],
# }

# Testing
# -------

before_tests = "next_hire.tests.utils.before_tests"

# Extend DocType Class
# ------------------------------
#
# Specify custom mixins to extend the standard doctype controller.
# extend_doctype_class = {
# 	"Task": "next_hire.custom.task.CustomTaskMixin"
# }

# Overriding Methods
# ------------------------------
#
# override_whitelisted_methods = {
# 	"frappe.desk.doctype.event.event.get_events": "next_hire.event.get_events"
# }
#
# each overriding function accepts a `data` argument;
# generated from the base implementation of the doctype dashboard,
# along with any modifications made in other Frappe apps
# override_doctype_dashboards = {
# 	"Task": "next_hire.task.get_dashboard_data"
# }

# exempt linked doctypes from being automatically cancelled
#
# auto_cancel_exempted_doctypes = ["Auto Repeat"]

# Ignore links to specified DocTypes when deleting documents
# -----------------------------------------------------------

# ignore_links_on_delete = ["Communication", "ToDo"]

# Request Events
# ----------------
# before_request = ["next_hire.utils.before_request"]
# after_request = ["next_hire.utils.after_request"]

# Job Events
# ----------
# before_job = ["next_hire.utils.before_job"]
# after_job = ["next_hire.utils.after_job"]

# User Data Protection
# --------------------

# user_data_fields = [
# 	{
# 		"doctype": "{doctype_1}",
# 		"filter_by": "{filter_by}",
# 		"redact_fields": ["{field_1}", "{field_2}"],
# 		"partial": 1,
# 	},
# 	{
# 		"doctype": "{doctype_2}",
# 		"filter_by": "{filter_by}",
# 		"partial": 1,
# 	},
# 	{
# 		"doctype": "{doctype_3}",
# 		"strict": False,
# 	},
# 	{
# 		"doctype": "{doctype_4}"
# 	}
# ]

# Authentication and authorization
# --------------------------------

# auth_hooks = [
# 	"next_hire.auth.validate"
# ]

# Automatically update python controller files with type annotations for this app.
# export_python_type_annotations = True

# default_log_clearing_doctypes = {
# 	"Logging DocType Name": 30  # days to retain logs
# }

# Translation
# ------------
# List of apps whose translatable strings should be excluded from this app's translations.
# ignore_translatable_strings_from = []

# Load the frontend on every path under /next-hire
website_route_rules = [
	{"from_route": f"{APP_ROUTE}/<path:app_path>", "to_route": APP_ROUTE.lstrip("/")},
]
