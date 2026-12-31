import { expect } from "@playwright/test";
const { test } = require("../playwright.fixture.cjs");
import { JobEditPage } from "../pageObjects/jobEditPage";
import { openEditDialog, saveEdit } from "./jobEditDataDetails";
import { openEditStages } from "./jobEditDataStages";

// Test bodies for the Description, Application form and Posting tab, the ?edit= links and the
// cleaning of the description's HTML.

/** The Posting tab of a job. */
export const openPosting = async (page, job) => {
	const jobPage = new JobEditPage(page);
	await jobPage.goto(job.name, "?tab=posting");
	await jobPage.descriptionCard.waitFor();
	await jobPage.shell.waitForLoaded();
	return jobPage;
};

/** The Posting tab shows the summary, the cleaned description, the benefits, the Assignment card and the application questions of Desk. */
export async function postingCase({ page, hiring, api }) {
	const job = await hiring.createJob();
	await api.updateDocument("Job Opening", job.name, {
		custom_nh_summary: "A short line for the cards",
		description: "<h2>About the role</h2><p>You will <strong>test</strong> things.</p>",
		custom_nh_benefits: "<ul><li>Learning budget</li></ul>",
		custom_nh_assignment_required: 1,
		custom_nh_assignment_instructions: "<p>Write a small plan</p>",
		custom_nh_assignment_link: "https://example.com/e2e-posting",
		custom_nh_assignment_days: 3,
		custom_nh_application_form: [
			{ label: "About you", fieldtype: "Section Break" },
			{ label: "Portfolio", fieldtype: "URL", required: 1 },
			{ label: "Notes", fieldtype: "Text", required: 0 },
		],
	});
	const jobPage = await openPosting(page, job);
	const desk = await api.getDocument("Job Opening", job.name);

	await expect(jobPage.descriptionCard).toContainText(desk.job_title);
	await expect(jobPage.descriptionCard).toContainText(desk.custom_nh_summary);
	await expect(
		jobPage.descriptionCard.getByRole("heading", { name: "About the role" })
	).toBeVisible();
	await expect(jobPage.descriptionCard.locator("strong")).toHaveText("test");
	await expect(jobPage.descriptionCard.getByRole("heading", { name: "Benefits" })).toBeVisible();
	await expect(jobPage.descriptionCard.getByRole("listitem")).toHaveText("Learning budget");
	await expect(jobPage.assignmentCard).toContainText("Candidates have 3 days to send it.");
	await expect(jobPage.assignmentCard).toContainText("Write a small plan");
	await expect(
		jobPage.assignmentCard.getByRole("link", { name: /assignment link/i })
	).toHaveAttribute("href", "https://example.com/e2e-posting");

	// The questions, in order. A heading has no badge and is bolder than a question.
	const items = jobPage.applicationCard.getByRole("listitem");
	await expect(items).toHaveCount(3);
	await expect(items.nth(0)).toHaveText("About you");
	await expect(items.nth(1)).toHaveText("PortfolioRequired");
	await expect(items.nth(2)).toHaveText("NotesOptional");
	const weight = (item) =>
		item
			.locator("span")
			.first()
			.evaluate((el) => Number(getComputedStyle(el).fontWeight));
	expect(await weight(items.nth(0))).toBeGreaterThan(await weight(items.nth(1)));
}

/** A job with no skills, no description and no questions says so, instead of showing blank cards. */
export async function emptyJobCase({ page, hiring, api }) {
	const job = await hiring.createJob();
	await api.updateDocument("Job Opening", job.name, { custom_nh_required_skills: [] });
	const jobPage = new JobEditPage(page);
	await jobPage.goto(job.name, "?tab=plan");
	await expect(
		jobPage.page.getByText("No skills yet, so candidates are not matched on skills.")
	).toBeVisible();
	await expect(jobPage.teamCard).toContainText("No hiring team yet");
	await expect(jobPage.teamCard).toContainText(
		"Add hiring managers and stage teams in Edit job."
	);

	await jobPage.postingTab.click();
	await expect(jobPage.page.getByText("This job has no description yet.")).toBeVisible();
	await expect(
		jobPage.page.getByText("No questions of its own. Candidates answer the standard ones.")
	).toBeVisible();
	await expect(jobPage.assignmentCard).toHaveCount(0);
}

/** A job cannot have no stages: the server refuses to empty them, and Edit stages offers no Save once every stage is removed. */
export async function noStagesCase({ page, hiring, api }) {
	const job = await hiring.createJob();
	const refused = await api.callApi("/api/v2/method/next_hire.api.jobs.update_job", {
		method: "POST",
		data: { name: job.name, values: { custom_nh_stages: [] } },
	});
	expect(refused.ok).toBe(false);
	expect(JSON.stringify(refused.body)).toContain("Add at least one stage");

	const { dialog } = await openEditStages(page, job);
	await dialog.selectAll.check();
	await dialog.root.getByRole("button", { name: /^Remove \d+ stages?$/ }).click();
	await expect(dialog.empty).toBeVisible();
	await expect(dialog.save).toBeDisabled();
	expect((await api.getDocument("Job Opening", job.name)).custom_nh_stages).toHaveLength(4);
}

/** Description and Benefits typed in the editor (heading, bold, bullets) are saved and shown on the Posting tab. */
export async function richTextCase({ page, hiring, api }) {
	const job = await hiring.createJob();
	const { jobPage, dialog } = await openEditDialog(page, job);
	await dialog.goTo("Description");
	await dialog.summary.fill("E2E summary line");
	await dialog.description.click();
	await page.getByRole("button", { name: "Bullet List" }).first().click();
	await dialog.description.pressSequentially("first point");
	await page.keyboard.press("Enter");
	await page.getByRole("button", { name: "Bold" }).first().click();
	await dialog.description.pressSequentially("second point");
	await dialog.benefits.click();
	await dialog.benefits.pressSequentially("Learning budget");
	await saveEdit(page, dialog);
	await expect(dialog.root).toBeHidden();

	const desk = await api.getDocument("Job Opening", job.name);
	expect(desk.description).toContain("<li>");
	expect(desk.description).toContain("first point");
	expect(desk.description).toContain("<strong>second point</strong>");
	expect(desk.custom_nh_benefits).toContain("Learning budget");
	await jobPage.openPosting();
	await expect(jobPage.descriptionCard.getByRole("listitem")).toHaveText([
		"first point",
		"second point",
	]);
	await expect(jobPage.descriptionCard).toContainText("Learning budget");
	await expect(jobPage.descriptionCard).toContainText("E2E summary line");
}

/** Special characters typed in the summary and description are kept as text; tags in the summary are removed and nothing unsafe runs. */
export async function specialCharactersCase({ page, hiring, api }) {
	const job = await hiring.createJob();
	const { jobPage, dialog } = await openEditDialog(page, job);
	await dialog.goTo("Description");
	await dialog.summary.fill("E2E Tom <b>x</b> 100% é");
	await dialog.description.click();
	await dialog.description.pressSequentially(
		"more <script>alert(1)</script> <img src=x onerror=alert(2)>"
	);
	await saveEdit(page, dialog);
	await expect(dialog.root).toBeHidden();

	const desk = await api.getDocument("Job Opening", job.name);
	expect(desk.custom_nh_summary).toBe("E2E Tom x 100% é");
	// Typed tags are text: they are saved escaped, so there is no script or image tag in the HTML.
	expect(desk.description).not.toMatch(/<(script|img)\b|<[^>]*\son\w+=/i);
	expect(desk.description).toContain("more");
	await jobPage.openPosting();
	await expect(jobPage.descriptionCard).toContainText("E2E Tom x 100% é");
	await expect(jobPage.descriptionCard.locator("script, img")).toHaveCount(0);
	await expect(jobPage.descriptionCard).toContainText("<script>alert(1)</script>");
}

/** An ampersand in the summary shows as "&" on the Posting tab. */
export async function ampersandCase({ page, hiring, api }) {
	const job = await hiring.createJob();
	const { jobPage, dialog } = await openEditDialog(page, job);
	await dialog.goTo("Description");
	await dialog.summary.fill("E2E Tom & Jerry");
	await saveEdit(page, dialog);
	await expect(dialog.root).toBeHidden();
	await jobPage.openPosting();
	await expect(jobPage.descriptionCard).toContainText("E2E Tom & Jerry");
	await expect(jobPage.descriptionCard).not.toContainText("&amp;");
	expect((await api.getDocument("Job Opening", job.name)).custom_nh_summary).not.toContain(
		"&amp;"
	);
}

/** Dangerous HTML sent through the app's update call is cleaned: no script, event handler, javascript: link or iframe is kept or shown. */
export async function cleanedHtmlCase({ page, hiring, api }) {
	const job = await hiring.createJob();
	const dirty =
		'<p onclick="alert(1)">E2E safe text</p><img src="x" onerror="alert(2)"><script>alert(3)</script>' +
		'<a href="javascript:alert(4)">bad link</a><iframe src="https://example.com"></iframe>';
	const saved = await api.callApi("/api/v2/method/next_hire.api.jobs.update_job", {
		method: "POST",
		data: { name: job.name, values: { description: dirty } },
	});
	expect(saved.ok).toBe(true);

	const html = (await api.getDocument("Job Opening", job.name)).description;
	expect(html).toContain("E2E safe text");
	expect(html).not.toMatch(/<script|<iframe|onerror|onclick|javascript:/i);
	const jobPage = await openPosting(page, job);
	await expect(jobPage.descriptionCard).toContainText("E2E safe text");
	await expect(
		jobPage.descriptionCard.locator("script, iframe, [onclick], [onerror]")
	).toHaveCount(0);
	await expect(jobPage.descriptionCard.locator('a[href^="javascript"]')).toHaveCount(0);
}

/** A Select question needs an option: the editor and the footer say so, Save is off, and the server refuses the same. */
export async function selectOptionsCase({ page, hiring, api }) {
	const job = await hiring.createJob();
	const { jobPage, dialog } = await openEditDialog(page, job);
	await dialog.goTo("Application form");
	await dialog.addQuestion.click();
	await dialog.question(1).fill("Portfolio");
	await dialog.addQuestion.click();
	await dialog.question(2).fill("Preferred shift");
	await dialog.pickQuestionType(2, "Select");
	await expect(dialog.questionProblem).toContainText(
		"A Select question needs at least one option."
	);
	await expect(dialog.root).toContainText(
		"Question 2: A Select question needs at least one option."
	);
	await expect(dialog.save).toBeDisabled();

	// The server refuses it too, so another caller cannot save a Select with no options.
	const refused = await api.callApi("/api/v2/method/next_hire.api.jobs.update_job", {
		method: "POST",
		data: {
			name: job.name,
			values: {
				custom_nh_application_form: [{ label: "Preferred shift", fieldtype: "Select" }],
			},
		},
	});
	expect(refused.ok).toBe(false);
	expect(
		(await api.getDocument("Job Opening", job.name)).custom_nh_application_form
	).toHaveLength(0);

	await dialog.root.getByRole("textbox", { name: "Options" }).fill("Day\nNight");
	await expect(dialog.save).toBeEnabled();
	await saveEdit(page, dialog);
	await expect(dialog.root).toBeHidden();
	const form = (await api.getDocument("Job Opening", job.name)).custom_nh_application_form;
	expect(form.map((row) => [row.label, row.fieldtype])).toEqual([
		["Portfolio", "Text"],
		["Preferred shift", "Select"],
	]);
	await jobPage.openPosting();
	await expect(jobPage.applicationCard.getByRole("listitem")).toHaveText([
		"PortfolioOptional",
		"Preferred shiftOptional",
	]);
}

/** Every tab of Edit job shows the job's data. */
export async function editTabsCase({ page, hiring, api }) {
	const job = await hiring.createJob({ priority: "High" });
	await api.updateDocument("Job Opening", job.name, {
		custom_nh_summary: "E2E tab summary",
		custom_nh_assignment_required: 1,
		custom_nh_assignment_link: "https://example.com/e2e-tabs",
		custom_nh_application_form: [{ label: "Portfolio", fieldtype: "URL", required: 1 }],
	});
	const { dialog } = await openEditDialog(page, job);
	await expect(dialog.titleBox).toHaveValue(job.job_title);
	await expect(dialog.priority).toHaveText("High");
	await dialog.goTo("Description");
	await expect(dialog.summary).toHaveValue("E2E tab summary");
	await dialog.goTo("Stages");
	await expect
		.poll(() => dialog.stages.stageNames())
		.toEqual(
			(
				await api.getDocument("Job Opening", job.name)
			).custom_nh_stages.map((row) => row.stage)
		);
	await dialog.goTo("Application form");
	await expect(dialog.question(1)).toHaveValue("Portfolio");
	await dialog.goTo("Assignment");
	await expect(dialog.assignmentRequired).toBeChecked();
	await expect(dialog.assignmentLink).toHaveValue("https://example.com/e2e-tabs");
}

/** ?edit=<tab> opens Edit job on that tab (any case, spaces or hyphens), the address is cleaned and an unknown value opens Details. */
export async function editLinksCase({ page, hiring }) {
	const job = await hiring.createJob();
	const jobPage = new JobEditPage(page);
	const cases = [
		["Application-Form", "Application form"],
		["stages", "Stages"],
		["foo", "Details"],
	];
	for (const [value, tab] of cases) {
		await page.goto(`/next-hire/jobs/${job.name}?edit=${value}`);
		const dialog = page.getByRole("dialog", { name: "Edit job" });
		await expect(dialog.getByRole("tab", { name: tab, exact: true })).toHaveAttribute(
			"aria-selected",
			"true"
		);
		await expect(page).toHaveURL(new RegExp(`/jobs/${job.name}$`));
		// Nothing was changed, so Escape closes it with no question.
		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden();
	}
	// Edit on the Description card opens the Description tab.
	await jobPage.goto(job.name, "?tab=posting");
	await jobPage.descriptionEditButton.click();
	await expect(
		page
			.getByRole("dialog", { name: "Edit job" })
			.getByRole("tab", { name: "Description", exact: true })
	).toHaveAttribute("aria-selected", "true");
}

/** Tabs keep their place in the URL, an old ?tab=team opens Candidates, and ?edit=stages opens Edit job. */
export async function tabLinksCase({ page, hiring }) {
	const job = await hiring.createJob();
	const jobPage = new JobEditPage(page);
	await jobPage.goto(job.name, "?tab=plan");
	await expect(jobPage.planTab).toHaveAttribute("aria-selected", "true");
	await jobPage.goto(job.name, "?tab=posting");
	await expect(jobPage.postingTab).toHaveAttribute("aria-selected", "true");
	await jobPage.goto(job.name, "?tab=team");
	await expect(jobPage.candidatesTab).toHaveAttribute("aria-selected", "true");
	await jobPage.planTab.click();
	await expect(page).toHaveURL(/tab=plan/);

	await page.goto(`/next-hire/jobs/${job.name}?edit=stages`);
	await expect(
		page
			.getByRole("dialog", { name: "Edit job" })
			.getByRole("tab", { name: "Stages", exact: true })
	).toHaveAttribute("aria-selected", "true");
}

/** The Posting tab shows the description and the application form, and the Careers page link points to the job's post. */
export async function careersLinkCase({ page, hiring, api }) {
	const job = await hiring.createJob();
	await api.updateDocument("Job Opening", job.name, {
		description: "<p>E2E careers description</p>",
		custom_nh_application_form: [{ label: "Portfolio", fieldtype: "URL", required: 1 }],
	});
	const data = await api.callMethod(
		"next_hire.api.jobs.get_job",
		{ name: job.name },
		{
			v2: true,
			httpMethod: "GET",
		}
	);
	test.skip(!data.careers, "needs a careers site in Next Hire Settings");
	const jobPage = await openPosting(page, job);
	await expect(jobPage.descriptionCard).toContainText("E2E careers description");
	await expect(jobPage.applicationCard.getByRole("listitem")).toHaveText(["PortfolioRequired"]);
	const link = jobPage.header.getByRole("link", { name: "Careers page" });
	await expect(link).toHaveAttribute("href", data.careers.url);
	expect(data.careers.url).toContain(job.name);
}
