frappe.ui.form.on("Job Opening", {
	refresh(frm) {
		frm.nh_link?.closest(".user-action-row").remove();
		if (frm.is_new() || !frm.sidebar) return;
		frm.nh_link = frm.sidebar
			.add_user_action(__("Open in Next Hire"), () => {})
			.attr({
				href: `/next-hire/jobs/${encodeURIComponent(frm.doc.name)}`,
				target: "_blank",
			});
	},
});
