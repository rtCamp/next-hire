frappe.ui.form.on("Interview", {
	refresh(frm) {
		frm.nh_link?.closest(".user-action-row").remove();
		if (frm.is_new() || !frm.sidebar || !frm.doc.job_applicant) return;
		const query = new URLSearchParams({ tab: "interview", interview: frm.doc.name });
		frm.nh_link = frm.sidebar
			.add_user_action(__("Open in Next Hire"), () => {})
			.attr({
				href: `/next-hire/candidates/${encodeURIComponent(
					frm.doc.job_applicant
				)}?${query}`,
				target: "_blank",
			});
	},
});
