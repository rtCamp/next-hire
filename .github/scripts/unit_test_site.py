"""Prepare the site of the unit test workflow (.github/workflows/unit-tests.yml).

The tests were written on sites that are already set up. A new site with ERPNext and HRMS is not:

- Setup wizard: a company and a fiscal year, so the tests that need a company run. HRMS's own
  before_tests does this too, but outside the test runner it imports ERPNext's test bootstrap,
  which fails on its weak test passwords. No wizard user: the tests make their own.
- Google Settings: Frappe refuses a Google Calendar unless the Google API is on, with a client id
  and secret. The calendar tests mock every call to Google, so throwaway values do.

Run from the bench directory:

	PYTHONPATH=$GITHUB_WORKSPACE/.github/scripts bench --site test_site execute "__import__('unit_test_site').run()"
"""

import frappe
from frappe.desk.page.setup_wizard.setup_wizard import setup_complete
from frappe.utils import now_datetime


def run():
	if not frappe.is_setup_complete():
		year = now_datetime().year
		setup_complete(
			{
				"language": "english",
				"country": "India",
				"timezone": "Asia/Kolkata",
				"currency": "INR",
				"company_name": "_Test Company",
				"company_abbr": "_TC",
				"chart_of_accounts": "Standard",
				"fy_start_date": f"{year}-01-01",
				"fy_end_date": f"{year}-12-31",
			}
		)
	if not frappe.is_setup_complete():
		raise Exception("The setup wizard did not complete")

	google = frappe.get_single("Google Settings")
	google.update({"enable": 1, "client_id": "ci-client-id", "client_secret": "ci-client-secret"})
	google.save()
	frappe.db.commit()
