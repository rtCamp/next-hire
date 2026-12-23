import frappe
from frappe.permissions import add_user_permission
from frappe.tests import IntegrationTestCase, set_user

from next_hire.tests.test_boot import make_user
from next_hire.tests.utils import make_applicant
from next_hire.utils.constants import JOB_APPLICANT, STAGE_LOG


class TestStageLogAccess(IntegrationTestCase):
	def test_logs_follow_the_applicant(self):
		allowed, hidden = make_applicant().name, make_applicant().name
		for applicant in (allowed, hidden):
			frappe.get_doc({"doctype": STAGE_LOG, "applicant": applicant}).insert(ignore_permissions=True)
		user = make_user("nh-stage-log-recruiter@example.com", ["HR User"])
		add_user_permission(JOB_APPLICANT, allowed, user, ignore_permissions=True)
		hidden_log = frappe.get_all(STAGE_LOG, filters={"applicant": hidden}, pluck="name", limit=1)[0]

		with set_user(user):
			seen = set(frappe.get_list(STAGE_LOG, pluck="applicant", limit=0))
			self.assertEqual(seen, {allowed})
			self.assertFalse(frappe.has_permission(STAGE_LOG, "read", doc=hidden_log))

	def test_logs_go_with_the_applicant(self):
		applicant = make_applicant()
		frappe.get_doc({"doctype": STAGE_LOG, "applicant": applicant.name}).insert(ignore_permissions=True)

		frappe.delete_doc(JOB_APPLICANT, applicant.name, ignore_permissions=True)

		self.assertFalse(frappe.db.exists(STAGE_LOG, {"applicant": applicant.name}))
