export const APP_NAME = "NextHire";
export const APP_ROUTE = "/next-hire";
export const LOGIN_ROUTE = "/login";
export const DESK_ROUTE = "/desk";
/** The optional apps' logos, copied from their repositories so they show before install. */
export const FRAPPE_APPOINTMENT_LOGO_PATH = "images/frappe-appointment.png";
export const FRAPPE_COMMENT_XT_LOGO_PATH = "images/frappe-comment-xt.png";
export const FRAPPE_APPOINTMENT = "frappe_appointment";

export const FRAPPE_APPOINTMENT_REPO =
  "https://github.com/rtCamp/frappe-appointment";
export const FRAPPE_COMMENT_XT_REPO =
  "https://github.com/rtCamp/frappe-comment-xt";
export const GUEST = "Guest";
/** Maximum Currency field value (12 digits) */
export const MAX_AMOUNT = 999_999_999_999;

export const LOGO_PATH = "images/logo.svg";
export const GOOGLE_LOGO = "/assets/frappe/icons/social/google.svg";
export const ZOOM_LOGO_PATH = "images/zoom.svg";

export const DocType = {
  TODO: "ToDo",
  JOB_OPENING: "Job Opening",
  JOB_APPLICANT: "Job Applicant",
  JOB_OFFER: "Job Offer",
  EMPLOYEE: "Employee",
  INTERVIEW: "Interview",
  INTERVIEW_FEEDBACK: "Interview Feedback",
  LEAVE_APPLICATION: "Leave Application",
  NEXT_HIRE_SETTINGS: "Next Hire Settings",
  SALARY_STRUCTURE: "Salary Structure",
  STAFFING_PLAN: "Staffing Plan",
  STAFFING_PLAN_DETAIL: "Staffing Plan Detail",
  BRANCH: "Branch",
  SKILL: "Skill",
  DESIGNATION: "Designation",
  INTERVIEW_TYPE: "Interview Type",
  INTERVIEW_PIPELINE_TEMPLATE: "Interview Pipeline Template",
  INTERVIEW_QUESTION: "Interview Question",
  EMAIL_TEMPLATE: "Email Template",
  REJECTION_REASON: "Rejection Reason",
  // frappe_appointment's, shown only when it is installed.
  APPOINTMENT_GROUP: "Appointment Group",
  USER_APPOINTMENT_AVAILABILITY: "User Appointment Availability",
} as const;

export type DocTypeName = typeof DocType[keyof typeof DocType];

export const JobApplicantStatus = {
  OPEN: "Open",
  REPLIED: "Replied",
  SHORTLISTED: "Shortlisted",
  HOLD: "Hold",
  ACCEPTED: "Accepted",
  REJECTED: "Rejected",
} as const;

export const JobOpeningStatus = {
  OPEN: "Open",
  CLOSED: "Closed",
} as const;

export const JobOfferStatus = {
  DRAFT: "Draft",
  READY_TO_SEND: "Ready to Send",
  AWAITING_RESPONSE: "Awaiting Response",
  ACCEPTED: "Accepted",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
} as const;

export const OfferApprovalStatus = {
  WAITING: "Waiting",
  SENT_BACK: "Sent back",
  APPROVED: "Approved",
} as const;

export const ApproverType = {
  HIRING_MANAGERS: "Hiring Managers",
  ROLE: "Role",
  USER: "User",
} as const;

export const InterviewStatus = {
  PENDING: "Pending",
  UNDER_REVIEW: "Under Review",
  CLEARED: "Cleared",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
} as const;

/** Interview statuses that wait for a decision: it can still be rescheduled or cancelled. */
export const INTERVIEW_UNDECIDED: readonly string[] = [
  InterviewStatus.PENDING,
  InterviewStatus.UNDER_REVIEW,
];

export const VERDICTS = ["Strong no", "No", "Yes", "Strong yes"] as const;
export type Verdict = typeof VERDICTS[number];
/** The points each verdict gives out of 5. A skill's score averages its answers' points. */
export const VERDICT_POINTS: Record<Verdict, number> = {
  "Strong no": 1,
  No: 2,
  Yes: 4,
  "Strong yes": 5,
};

export const TodoStatus = {
  OPEN: "Open",
  CLOSED: "Closed",
} as const;

export const HR_MANAGER_ROLE = "HR Manager";

/** A job's state is the stock Job Opening status. Draft and Approved exist with job approval. */
export const JobState = {
  OPEN: "open",
  CLOSED: "closed",
  DRAFT: "draft",
  APPROVED: "approved",
} as const;

export type JobStateName = typeof JobState[keyof typeof JobState];

/** Read only to fill the Source filter. Not an app doctype. */
export const JOB_APPLICANT_SOURCE = "Job Applicant Source";

/** Not app doctypes: read by the Settings dialog through its own API. */
export const INTERVIEW_STAGE = "Interview Stage";
export const INTERVIEW_TYPE = "Interview Type";
export const SCHEDULER_LINK = "custom_nh_scheduler_link";
export const INTERVIEW_PIPELINE_TEMPLATE = "Interview Pipeline Template";
/** The child table of a job's stages and of a pipeline template's. */
export const JOB_OPENING_STAGE = "Job Opening Stage";
export const EMAIL_TEMPLATE = "Email Template";

/** Not app doctypes: the link fields of the job form search them. */
export const LinkDocType = {
  DESIGNATION: "Designation",
  DEPARTMENT: "Department",
  BRANCH: "Branch",
  EMPLOYMENT_TYPE: "Employment Type",
  USER: "User",
  CURRENCY: "Currency",
  COMPANY: "Company",
  ROLE: "Role",
  EMAIL_ACCOUNT: "Email Account",
  COUNTRY: "Country",
  EMPLOYEE: "Employee",
  JOB_APPLICANT_SOURCE: "Job Applicant Source",
  JOB_APPLICANT: "Job Applicant",
  PRINT_FORMAT: "Print Format",
} as const;

/** The Job Applicant source a referral sets; Source Name is then the referring employee. */
export const EMPLOYEE_REFERRAL_SOURCE = "Employee Referral";
/** The stock Job Applicant Source of an applicant from a marketing campaign. */
export const CAMPAIGN_SOURCE = "Campaign";

export const StageEmailMode = {
  ASK: "Ask before sending",
  AUTO: "Send automatically",
} as const;

export const AiProvider = {
  ANTHROPIC: "Anthropic",
  OPENAI: "OpenAI Compatible",
} as const;
