"""Job Opening, with HRMS's seat limit left to job approval while job approval is on."""

from hrms.hr.doctype.job_opening.job_opening import JobOpening
from hrms.hr.doctype.staffing_plan.staffing_plan import get_active_staffing_plan_details

from next_hire.utils import job_approval
from next_hire.utils.constants import JOB_OPENING_CLOSED


class OverrideJobOpening(JobOpening):
	def validate_current_vacancies(self):
		"""HRMS refuses any save of a job, whatever field changed, once its designation's
		employees and open jobs reach the plan's positions: it counts jobs, not seats, against
		an employee count frozen when the plan was saved. With job approval on, Next Hire checks
		the job's seats and pay against the plan when it is approved and opened
		(`job_approval.blockers`), so the refusal is left out. HRMS still links the active plan
		to a job without one and sets its planned vacancies."""
		if not job_approval.enabled():
			return super().validate_current_vacancies()
		if self.status == JOB_OPENING_CLOSED or self.staffing_plan:
			return
		if plans := get_active_staffing_plan_details(self.company, self.designation):
			self.staffing_plan = plans[0].name
			self.planned_vacancies = plans[0].vacancies
