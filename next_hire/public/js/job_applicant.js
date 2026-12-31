// The Stage field lists only the stages of the applicant's job, in the job's order.
frappe.ui.form.on("Job Applicant", {
	setup(frm) {
		frm.set_query("custom_nh_stage", () => ({
			query: "next_hire.api.jobs.search_job_stages",
			filters: { job: frm.doc.job_title },
		}));
	},
	refresh(frm) {
		frm.nh_link?.closest(".user-action-row").remove();
		if (frm.is_new() || !frm.sidebar) return;
		frm.nh_link = frm.sidebar
			.add_user_action(__("Open in Next Hire"), () => {})
			.attr({
				href: `/next-hire/candidates/${encodeURIComponent(frm.doc.name)}`,
				target: "_blank",
			});
	},
	job_title(frm) {
		frm.set_value("custom_nh_stage", null);
	},
});
