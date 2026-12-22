GUEST = "Guest"

APP_ROUTE = "/next-hire"
APP_NAME = "next_hire"
LOGIN_ROUTE = "/login"

REDIRECT_STATUS = 302

USER = "User"
NOTIFICATION_LOG = "Notification Log"
NOTIFICATION_MENTION = "Mention"

NOTIFICATION_ALERT = "Alert"
HAS_ROLE = "Has Role"

HIRING_ROLES = ("HR Manager", "HR User", "Interviewer")
SYSTEM_MANAGER = "System Manager"

HR_STAFF_ROLES = (SYSTEM_MANAGER, "HR Manager", "HR User")
TODO = "ToDo"
JOB_OPENING = "Job Opening"
JOB_APPLICANT = "Job Applicant"
JOB_OFFER = "Job Offer"
JOB_OFFER_COMPONENT = "Job Offer Component"
JOB_OFFER_TERM = "Job Offer Term"
JOB_OFFER_TERM_TEMPLATE = "Job Offer Term Template"
TERMS_AND_CONDITIONS = "Terms and Conditions"
COMPANY = "Company"
HOLIDAY_LIST = "Holiday List"
LEAVE_POLICY = "Leave Policy"
EMPLOYEE_REFERRAL = "Employee Referral"
EMPLOYEE_REFERRAL_PENDING = "Pending"
EMPLOYEE_REFERRAL_SOURCE = "Employee Referral"
DEPARTMENT = "Department"
EMAIL_QUEUE = "Email Queue"
EMAIL_QUEUE_RECIPIENT = "Email Queue Recipient"

EMPLOYEE_ACTIVE = "Active"
INTERVIEW = "Interview"
INTERVIEW_FEEDBACK = "Interview Feedback"
INTERVIEW_DETAIL = "Interview Detail"
LEAVE_APPLICATION = "Leave Application"
CURRENCY = "Currency"
EMPLOYEE = "Employee"
SKILL_ASSESSMENT = "Skill Assessment"
COMMUNICATION = "Communication"
COMMENT = "Comment"
COMMENT_NOTE = "Comment"
CONTACT = "Contact"
# A system note on a document's timeline.
COMMENT_INFO = "Info"
FILE = "File"
EXPORT_FOLDER = "Next Hire Exports"
VERSION = "Version"
EVENT = "Event"
EVENT_PARTICIPANTS = "Event Participants"
GOOGLE_CALENDAR = "Google Calendar"
EMAIL_ACCOUNT = "Email Account"
EMAIL_TEMPLATE = "Email Template"
CANDIDATE_INTERVIEW_TEMPLATE = "Next Hire · Interview (candidate)"
BOOKING_LINK_TEMPLATE = "Next Hire · Booking link (candidate)"
HR_SETTINGS = "HR Settings"
STAFFING_PLAN = "Staffing Plan"
STAFFING_PLAN_DETAIL = "Staffing Plan Detail"
DESIGNATION = "Designation"
DESIGNATION_SKILL = "Designation Skill"
REQUIRED_SKILLS_FIELD = "custom_nh_required_skills"
SKILL = "Skill"
BRANCH = "Branch"
INTERVIEW_TYPE = "Interview Type"
INTERVIEW_TYPE_PANEL = "Interviewer"
SCHEDULER_LINK = "custom_nh_scheduler_link"

# Next Hire's own doctypes.
NEXT_HIRE_SETTINGS = "Next Hire Settings"
INTERVIEW_STAGE = "Interview Stage"
REJECTION_REASON = "Rejection Reason"
JOB_OPENING_STAGE = "Job Opening Stage"
# The hiring managers of a job (Table MultiSelect `custom_nh_hiring_managers`).
JOB_HIRING_MANAGER = "Job Hiring Manager"
HIRING_MANAGERS_FIELD = "custom_nh_hiring_managers"
APPLICATION_FORM_FIELD = "Application Form Field"
STAGE_LOG = "Stage Log"
STATUS_LOG = "Status Log"
LIST_LAYOUT = "List Layout"
# The list pages a List Layout can belong to, by the doctype each one lists.
LAYOUT_PAGES = {"Candidates": JOB_APPLICANT, "Jobs": JOB_OPENING, "Offers": JOB_OFFER}
CANDIDATE_FIELD_LAYOUT = "Candidate Field Layout"
RECRUITMENT_FUNNEL = "Recruitment Funnel"
INTERVIEW_PIPELINE_TEMPLATE = "Interview Pipeline Template"
INTERVIEW_QUESTION = "Interview Question"
INTERVIEW_TYPE_QUESTION = "Interview Type Question"
# HRMS: the skills of an Interview Type, the evaluation form's skills.
EXPECTED_SKILL_SET = "Expected Skill Set"
INTERVIEW_FEEDBACK_ANSWER = "Interview Feedback Answer"

# The evaluation verdicts, from worst to best, and the points each gives out of 5. A
# skill's rating is the average of its questions' points; Neutral (3) is never given.
VERDICTS = ("Strong no", "No", "Yes", "Strong yes")
VERDICT_POINTS = {"Strong no": 1, "No": 2, "Yes": 4, "Strong yes": 5}

APP_DOCTYPES = (
	JOB_OPENING,
	JOB_APPLICANT,
	JOB_OFFER,
	EMPLOYEE,
	INTERVIEW,
	INTERVIEW_FEEDBACK,
	TODO,
	LEAVE_APPLICATION,
	NEXT_HIRE_SETTINGS,
	STAFFING_PLAN,
	BRANCH,
	SKILL,
	DESIGNATION,
	INTERVIEW_TYPE,
	INTERVIEW_PIPELINE_TEMPLATE,
	INTERVIEW_QUESTION,
	EMAIL_TEMPLATE,
	REJECTION_REASON,
)

HIRING_DOCTYPES = (
	STAFFING_PLAN,
	"Job Requisition",
	JOB_OPENING,
	JOB_APPLICANT,
	EMPLOYEE_REFERRAL,
	INTERVIEW,
	INTERVIEW_FEEDBACK,
	JOB_OFFER,
	"Appointment Letter",
)

SYSTEM_USER = "System User"

ENTRY_DOCTYPES = (JOB_APPLICANT, INTERVIEW)

# Stock HRMS status values the Dashboard counts.
JOB_OPENING_OPEN = "Open"
JOB_OPENING_CLOSED = "Closed"
JOB_OFFER_AWAITING = "Awaiting Response"
JOB_OFFER_ACCEPTED = "Accepted"
JOB_OFFER_REJECTED = "Rejected"
JOB_OFFER_CANCELLED = "Cancelled"
JOB_OFFER_DRAFT = "Draft"
# A submitted offer not yet emailed to the candidate (stock HRMS).
JOB_OFFER_READY = "Ready to Send"
OFFER_APPROVER = "Offer Approver"
OFFER_APPROVAL_LOG = "Offer Approval Log"
OFFER_APPROVAL_WAITING = "Waiting"
OFFER_APPROVAL_SENT_BACK = "Sent back"
OFFER_APPROVAL_APPROVED = "Approved"
# How a chain step picks its approvers.
APPROVER_HIRING_MANAGERS = "Hiring Managers"
APPROVER_ROLE = "Role"
APPROVER_USER = "User"
INTERVIEW_CLEARED = "Cleared"
INTERVIEW_REJECTED = "Rejected"
INTERVIEW_CANCELLED = "Cancelled"
INTERVIEW_PENDING = "Pending"
# An interview in these states still waits for a decision.
INTERVIEW_UNDECIDED = (INTERVIEW_PENDING, "Under Review")

# Where an interview happens, kept on its Event (`custom_nh_meeting_type`): the
# providers frappe_appointment has (Google Meet, Zoom, Custom as Other link: Teams or
# any other tool). HR pastes the link for each; Next Hire creates none. It is kept in
# the Event's location.
MEETING_TYPES = ("google_meet", "zoom", "link")

# frappe_appointment, the optional open-source app for candidate self-booking and Zoom
# (`next_hire/integrations/frappe_appointment.py`). Next Hire works without it.
FRAPPE_APPOINTMENT = "frappe_appointment"
APPOINTMENT_GROUP = "Appointment Group"
APPOINTMENT_SETTINGS = "Appointment Settings"
# frappe_appointment's Event fields that mark a slot the candidate booked.
BOOKING_FIELDS = ("custom_appointment_group", "custom_user_calendar")
# An Appointment Group's member rows (frappe_appointment).
APPOINTMENT_GROUP_MEMBER = "Members"
USER_APPOINTMENT_AVAILABILITY = "User Appointment Availability"
# A booking page's public path, followed by the Appointment Group's name.
BOOKING_PAGE_ROUTE = "/schedule/gr/"
JOB_APPLICANT_OPEN = "Open"
# HRMS sets the applicant to the offer status when the offer is accepted or rejected.
JOB_APPLICANT_HIRED = "Accepted"
JOB_APPLICANT_REJECTED = "Rejected"
JOB_APPLICANT_HOLD = "Hold"
# Always closed statuses: HRMS sets them on hiring and on a rejected offer, so Next Hire
# Settings shows them ticked and keeps them in `closed_statuses`.
ALWAYS_CLOSED_STATUSES = (JOB_APPLICANT_HIRED, JOB_APPLICANT_REJECTED)
TODO_OPEN = "Open"
LEAVE_APPROVED = "Approved"
DOCSTATUS_SUBMITTED = 1
DOCSTATUS_CANCELLED = 2
EVENT_ATTENDING = "Yes"
EVENT_DECLINED = "No"
# Job Opening priority that shows the Urgent badge.
PRIORITY_URGENT = "Urgent"
# Job Opening custom_nh_job_type values. A site can add its own with a property setter.
JOB_TYPES = ("Public", "Private")
JOB_TYPE_DEFAULT = "Public"
# Next Hire Settings stage_email_mode values.
STAGE_EMAIL_ASK = "Ask before sending"
STAGE_EMAIL_AUTO = "Send automatically"

AI_PROVIDER_ANTHROPIC = "Anthropic"
AI_PROVIDER_OPENAI = "OpenAI Compatible"
# Analytics targets, as on the design boards: days from application to hire, and days a
# job stays open before it is filled.
TIME_TO_HIRE_TARGET_DAYS = 30
TIME_TO_FILL_TARGET_DAYS = 45
