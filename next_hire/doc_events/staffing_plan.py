from frappe import _

from next_hire.utils.pipeline import validate_pay_range


def validate(doc, method=None):
	for row in doc.get("staffing_details") or []:
		validate_pay_range(
			row, "custom_nh_lower_range", "custom_nh_upper_range", _("Row {0}").format(row.idx)
		)
