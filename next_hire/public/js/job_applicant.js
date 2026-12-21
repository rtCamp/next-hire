// The Stage field lists only the stages of the applicant's job, in the job's order.
frappe.ui.form.on("Job Applicant", {
	setup(frm) {
		frm.set_query("custom_nh_stage", () => ({
			query: "next_hire.api.jobs.search_job_stages",
			filters: { job: frm.doc.job_title },
		}));
	},
	job_title(frm) {
		frm.set_value("custom_nh_stage", null);
	},
});
