import { expect } from "@playwright/test";
import { JobPage } from "../pageObjects/jobPage";
import { siteDate } from "../utils/dateUtils";
import { credentialsFor } from "../utils/roles";
import { shortDate, seedJobWith, skipNearMidnight } from "./jobViewData";

// Hiring plan checks (fields, team, staffing plan link) that HR Manager and HR User both run.

const options = async (api, doctype, fieldname) => {
	const { body } = await api.callApi("/api/method/frappe.desk.form.load.getdoctype", {
		params: { doctype },
	});
	return (body.docs[0].fields.find((f) => f.fieldname === fieldname)?.options ?? "")
		.split("\n")
		.filter(Boolean);
};

/** The label of a Desk value the way the page writes it, or "Not set". */
const orNotSet = (value) => (value ? String(value) : "Not set");

/**
 * A job with a submitted Staffing Plan, so the plan shows on its Hiring plan tab. The plan has its own
 * Designation (HRMS refuses a job when many open jobs already use the plan's designation).
 */
export const seedPlannedJob = async (hiring, api, { status = "Open" } = {}) => {
	const plan = await hiring.createStaffingPlan({ vacancies: 3, submit: true });
	const designation = plan.staffing_details[0].designation;
	const job = await hiring.createJob({ vacancies: 2, designation });
	await api
		.as("hr-manager")
		.updateDocument("Job Opening", job.name, { staffing_plan: plan.name });
	if (status === "Closed") await hiring.setJobStatus({ job, status });
	return { job, plan };
};

/** Openings and dates, Role and budget: every value equals the Job Opening in Desk, and an empty field reads Not set. */
export const planFieldsMatchDesk = async ({ page, hiring, api }) => {
	await skipNearMidnight(api);
	const masters = await hiring.masters();
	const zone = await api.getSiteTimeZone();
	const [employment] = await api
		.as("hr-manager")
		.getDocList("Employment Type", [], { fields: ["name"], limit: 1 });
	const [currency] = await api
		.as("hr-manager")
		.getDocList("Currency", [["enabled", "=", 1]], { fields: ["name"], limit: 1 });
	const [per] = await options(api, "Job Opening", "salary_per");
	const [mode] = await options(api, "Job Opening", "custom_nh_work_mode");
	const full = await hiring.createJob({ vacancies: 4, priority: "High", openedDay: -5 });
	await api.as("hr-manager").updateDocument("Job Opening", full.name, {
		location: masters.branch,
		employment_type: employment.name,
		custom_nh_work_mode: mode,
		closes_on: siteDate(zone, 30),
		currency: currency.name,
		lower_range: 15000,
		upper_range: 30000,
		salary_per: per,
	});
	const bare = await hiring.createJob({ vacancies: 1 });
	const jobPage = new JobPage(page);

	await jobPage.goto(full.name, { tab: "plan" });
	await expect(jobPage.stagesTable).toBeVisible();
	const desk = await api.getDocument("Job Opening", full.name);
	expect(await jobPage.fields("Openings and dates")).toEqual({
		Openings: "4",
		Priority: "High",
		"Staffing plan": "Not set",
		Posted: shortDate(desk.posted_on),
		Closes: shortDate(desk.closes_on),
		"Days open": "5",
	});
	expect(await jobPage.fields("Role and budget")).toEqual({
		Designation: desk.designation,
		Department: desk.department,
		"Employment type": desk.employment_type,
		"Job type": orNotSet(desk.custom_nh_job_type),
		Location: desk.location,
		"Work mode": desk.custom_nh_work_mode,
		Company: desk.company,
		"Salary range": `${desk.currency} 15,000 – 30,000 / ${desk.salary_per.toLowerCase()}`,
	});

	await jobPage.goto(bare.name, { tab: "plan" });
	await expect(jobPage.stagesTable).toBeVisible();
	const none = await jobPage.fields("Openings and dates");
	expect([none.Priority, none["Staffing plan"], none.Closes]).toEqual([
		"Not set",
		"Not set",
		"Not set",
	]);
	const role = await jobPage.fields("Role and budget");
	expect([
		role["Employment type"],
		role.Location,
		role["Work mode"],
		role["Salary range"],
	]).toEqual(["Not set", "Not set", "Not set", "Not set"]);
};

/** A closed job shows its closed date only (no Closes, no Days open), and the Staffing plan link opens the plan. */
export const closedPlanAndLink = async ({ page, hiring, api }) => {
	const { job, plan } = await seedPlannedJob(hiring, api, { status: "Closed" });
	const jobPage = new JobPage(page);
	const desk = await api.getDocument("Job Opening", job.name);

	await jobPage.goto(job.name, { tab: "plan" });
	await expect(jobPage.stagesTable).toBeVisible();
	const fields = await jobPage.fields("Openings and dates");
	expect(Object.keys(fields)).toEqual([
		"Openings",
		"Priority",
		"Staffing plan",
		"Posted",
		"Closed",
	]);
	expect(fields.Closed).toBe(shortDate(desk.closed_on));
	expect(fields["Staffing plan"]).toBe(
		`${plan.name} · ${desk.planned_vacancies} planned openings`
	);

	const link = jobPage
		.card("Openings and dates")
		.getByRole("link", { name: /planned openings?$/ });
	await expect(link).toHaveAttribute(
		"href",
		`/next-hire/staffing-plans?open=${encodeURIComponent(plan.name).replace(/%20/g, "+")}`
	);
	await link.click();
	// The Staffing Plans page takes ?open= and removes it once the plan is open.
	await expect(page).toHaveURL(/\/next-hire\/staffing-plans(\?|$)/);
	await expect(page.getByText(plan.name).first()).toBeVisible();
};

/** A job with a hiring manager, two interviewers on stage teams and one interview waiting for feedback. */
export const seedTeamJob = async (hiring) => {
	const masters = await hiring.masters();
	const manager = credentialsFor("hr-manager");
	const first = credentialsFor("interviewer");
	const second = credentialsFor("interviewer2");
	const stages = masters.stageRows.map((row) => ({ ...row }));
	// The manager is on a stage team by address as well: they must show once.
	stages[1].team = [first.email, manager.email].join(",");
	stages[2].team = [first.email, second.email].join(",");
	const job = await hiring.createJob({ stages, hiringManagers: ["hr-manager"] });
	const candidate = await hiring.createApplicant({ job, stage: masters.stages.interview });
	await hiring.createInterview({
		applicant: candidate,
		panel: ["interviewer"],
		day: -1,
		hour: 10,
	});
	return { job, masters, manager, first, second };
};

/** The Hiring team card: managers first, then each stage team member once, with rounds and "N pending". */
export const teamCardMatchesDesk = async ({ page, hiring }) => {
	const { job, masters, manager, first, second } = await seedTeamJob(hiring);
	const jobPage = new JobPage(page);

	await jobPage.goto(job.name, { tab: "plan" });
	await expect(jobPage.teamRows()).toHaveCount(3);
	const members = await jobPage.teamMembers();

	// The manager is first. They are on the Screening team, so their rounds are that stage, not "All rounds".
	expect(members.map((member) => member.name)).toEqual([manager.name, first.name, second.name]);
	expect(members[0].line).toMatch(/^Hiring manager/);
	expect(members[0].rounds).toBe(masters.stages.screening);
	expect(members[1].line).toMatch(/^Panel/);
	expect(members[1].rounds).toBe(`${masters.stages.screening}, ${masters.stages.interview}`);
	expect(members[2].rounds).toBe(masters.stages.interview);
	// One interview of the job was held yesterday with the first interviewer, who has not given feedback.
	expect(members.map((member) => member.pending)).toEqual([null, "1 pending", null]);
};

/** Names in the team card can be told apart: each shows in full or has its full name as a tooltip. */
export const teamNamesTellApart = async ({ page, hiring }) => {
	const { job, first, second } = await seedTeamJob(hiring);
	const jobPage = new JobPage(page);

	await jobPage.goto(job.name, { tab: "plan" });
	await expect(jobPage.teamRows()).toHaveCount(3);
	const names = jobPage.teamCard.locator("span.truncate.font-medium");
	await expect(names).toHaveCount(3);
	const shown = await names.evaluateAll((items) =>
		items.map((el) => ({
			text: el.textContent.trim(),
			title: el.getAttribute("title"),
			cut: el.scrollWidth > el.clientWidth,
		}))
	);
	for (const item of shown) expect(item.title).toBe(item.text);
	expect(new Set(shown.map((item) => item.title)).size).toBe(3);
	// The two interviewers differ at the end of their names, so a cut name must show its tooltip.
	expect(shown.map((item) => item.title)).toEqual(
		expect.arrayContaining([first.name, second.name])
	);
};

/** The list fits the page at 1440 x 900: every column, Owner included, shows without a sideways scroll. */
export const listFitsAt1440 = async ({ page, hiring }) => {
	const { job } = await seedJobWith(hiring, 1);
	const jobPage = new JobPage(page);
	await page.setViewportSize({ width: 1440, height: 900 });

	await jobPage.goto(job.name, { view: "list" });
	await expect(jobPage.listRows.first()).toBeVisible();
	const fit = await jobPage.listTable.evaluate((table) => {
		let box = table.parentElement;
		while (box && !["auto", "scroll"].includes(getComputedStyle(box).overflowX))
			box = box.parentElement;
		const owner = [...table.querySelectorAll('[role="columnheader"]')].find((el) =>
			el.textContent.includes("Owner")
		);
		const edge = (box ?? document.documentElement).getBoundingClientRect().right;
		return {
			scrollWidth: (box ?? document.documentElement).scrollWidth,
			clientWidth: (box ?? document.documentElement).clientWidth,
			ownerRight: owner.getBoundingClientRect().right,
			edge,
			pageScroll:
				document.documentElement.scrollWidth - document.documentElement.clientWidth,
		};
	});
	expect(fit.scrollWidth).toBeLessThanOrEqual(fit.clientWidth);
	expect(fit.ownerRight).toBeLessThanOrEqual(fit.edge);
	expect(fit.pageScroll).toBe(0);
};
