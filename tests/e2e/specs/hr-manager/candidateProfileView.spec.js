const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidatePage } from "../../pageObjects/candidatePage";
import {
	barColor,
	browserToday,
	daysOfLimit,
	candidateOf,
	daysBetween,
	documentsOf,
	attachFile,
	resumeFile,
	seedCandidate,
	seedWithoutStages,
	setFields,
	shortDateLabel,
	sizeLabel,
} from "../../helpers/candidateProfileData";
import { minutesToMidnight } from "../../utils/dateUtils";
import { uniqueName } from "../../utils/names";

const SHORT = shortDateLabel;

test.describe("HR Manager: Candidate page, what it shows", () => {
	/** @type {CandidatePage} */ let candidate;

	test.beforeEach(async ({ page }) => {
		await allure.story("Candidate");
		candidate = new CandidatePage(page);
	});

	test(
		"C-14: Candidate page opens with the right data",
		{ tag: "@pr" },
		async ({ hiring, api }) => {
			const tz = await api.getSiteTimeZone();
			test.skip(minutesToMidnight(tz) < 20, "too close to midnight in the site's time zone");
			const masters = await hiring.masters();
			const { job, applicant } = await seedCandidate(hiring, {
				candidate: { stage: masters.stages.screening },
			});
			await setFields(api, applicant.name, {
				phone_number: "9000000014",
				custom_nh_current_title: "E2E Title",
				custom_nh_current_company: "E2E Company",
			});
			const desk = await api.getDocument("Job Applicant", applicant.name);
			const data = await candidateOf(api, applicant.name);

			await candidate.goto(applicant.name);

			// Header: Jobs / job / candidate
			await expect(
				candidate.breadcrumbLinks.filter({ hasText: job.job_title })
			).toHaveAttribute("href", `/next-hire/jobs/${job.name}`);
			await expect(
				candidate.breadcrumbLinks.filter({ hasText: desk.applicant_name })
			).toHaveAttribute("href", `/next-hire/candidates/${applicant.name}`);
			await expect(candidate.heading).toHaveText(desk.applicant_name);
			await expect(
				candidate.panel.getByText(desk.status, { exact: true }).first()
			).toBeVisible();
			await expect(candidate.stageLine).toContainText(`Stage ${desk.custom_nh_stage}`);
			await expect(candidate.stageLine).toContainText("0 days of 3");

			// Contact and profile fields equal Desk
			await expect(candidate.field("Email")).toHaveValue(desk.email_id);
			await expect(candidate.field("Phone")).toHaveValue(desk.phone_number);
			await expect(candidate.picker("Country")).toHaveText(desk.country);
			await expect(candidate.picker("Designation")).toHaveText(desk.designation);
			await expect(candidate.field("Current title")).toHaveValue(
				desk.custom_nh_current_title
			);
			await expect(candidate.field("Current company")).toHaveValue(
				desk.custom_nh_current_company
			);
			await expect(candidate.picker("Salary currency")).toHaveText(desk.currency);
			await expect(candidate.cell("Applied")).toHaveText(SHORT(desk.creation));

			// The journey lists the job's stages in order and marks the current one
			const names = data.journey.map((step) => step.name);
			await expect(candidate.journeySteps).toHaveCount(names.length);
			for (const [index, step] of data.journey.entries()) {
				const item = candidate.journeySteps.nth(index);
				await expect(item).toContainText(step.name);
			}
			const current = data.journey.findIndex((step) => step.state === "current");
			await expect(candidate.journeySteps.nth(current)).toContainText("(current)");
			expect(data.journey.find((step) => step.state === "current").name).toBe(
				desk.custom_nh_stage
			);
		}
	);

	test("C-35, C-137: A candidate that does not exist says so and offers nothing that acts on it", async ({
		page,
	}) => {
		await candidate.shell.goto("/candidates/JA99999999");
		await expect(candidate.notFound).toBeVisible();
		await expect(candidate.backToCandidates).toBeVisible();
		// Nothing acts on the missing candidate (BC-04, README: only Refresh stays)
		await expect(candidate.sendEmailButton).toHaveCount(0);
		await expect(candidate.scheduleLink).toHaveCount(0);
		await expect(candidate.moreButton).toHaveCount(0);
		await expect(candidate.changeStatusButton).toHaveCount(0);
		await expect(candidate.rejectButton).toHaveCount(0);
		await expect(page.getByRole("link", { name: /Schedule interview/ })).toHaveCount(0);
	});

	test("C-36: Time in stage shows the days against the limit with a bar", async ({
		page,
		hiring,
		api,
	}) => {
		const tz = await api.getSiteTimeZone();
		test.skip(minutesToMidnight(tz) < 20, "too close to midnight in the site's time zone");
		const masters = await hiring.masters();
		// Screening has a limit of 3 days. README: green under 60 percent, orange up to the limit, red over it.
		const { applicant } = await seedCandidate(hiring, {
			candidate: { stage: masters.stages.screening },
		});

		for (const day of [0, -2, -5]) {
			await hiring.setStageSince({ applicant, day });
			await candidate.goto(applicant.name);
			const since = (await candidateOf(api, applicant.name)).stage_since;
			const days = daysBetween(since, await browserToday(page));
			const tile = candidate.panel
				.locator("div")
				.filter({ has: page.getByText("Time in stage", { exact: true }) })
				.last();
			const value = tile.getByText(/^\d+ days? of 3$/);
			await expect(value).toHaveText(daysOfLimit(days, 3));
			await expect(tile).toContainText(masters.stages.screening);
			await expect(tile.getByRole("progressbar")).toBeVisible();
			await expect(tile.locator(`[class*="surface-${barColor(days, 3)}-6"]`)).toHaveCount(1);
			// Over the limit the number is red too
			await expect(tile.locator('span[class*="text-ink-red-7"]')).toHaveCount(
				Number(days > 3)
			);
		}
	});

	test("C-24: Documents tab matches Desk", async ({ hiring, api, seed }) => {
		const { applicant } = await seedCandidate(hiring);
		const resume = await attachFile(seed, api, applicant.name, resumeFile("txt"), {
			asResume: true,
		});
		const other = await attachFile(seed, api, applicant.name, resumeFile("pdf"));
		const link = `https://example.com/${uniqueName("cv")}`.replace(/\s+/g, "-");
		const work = `https://example.com/${uniqueName("work")}`.replace(/\s+/g, "-");
		await setFields(api, applicant.name, {
			resume_link: link,
			// A file of the site marks that file's row, a plain line is left out
			custom_nh_assignment_link: `${work}\n${other.file_url}\nA plain line`,
		});
		const docs = await documentsOf(api, applicant.name);
		const files = await api.getDocList(
			"File",
			[
				["attached_to_doctype", "=", "Job Applicant"],
				["attached_to_name", "=", applicant.name],
			],
			{ fields: ["name", "file_name", "file_url", "file_size"] }
		);
		// The page's source and Desk agree
		expect(docs.rows.map((row) => row.file_url).sort()).toEqual(
			files.map((row) => row.file_url).sort()
		);
		expect(docs.resume_link).toBe(link);

		await candidate.goto(applicant.name, "?tab=documents");
		const rows = candidate.tabPanel.getByRole("row").filter({ hasNotText: /^Name / });
		// Two files, the assignment link and the resume link
		await expect(rows).toHaveCount(files.length + 2);
		await expect(
			candidate.tabPanel.getByRole("heading", { name: /^Documents/ })
		).toContainText(String(files.length + 2));
		const rowOf = (label) => rows.filter({ hasText: label });
		await expect(rowOf(resume.file_name)).toContainText("Resume");
		await expect(rowOf(other.file_name)).toContainText("Assignment");
		await expect(rowOf(work)).toContainText("Assignment");
		await expect(rowOf(link)).toContainText("Link");
		for (const file of files) {
			const size = sizeLabel(file.file_size);
			await expect(rowOf(file.file_name)).toContainText(size);
			await expect(rowOf(file.file_name)).toContainText(SHORT(docs.rows[0].added_on));
		}
		await expect(candidate.tabPanel.getByText("A plain line")).toHaveCount(0);
	});

	test("C-177: Candidate page of a job with no stages says what is missing", async ({
		hiring,
	}) => {
		const seeded = await seedWithoutStages(hiring);
		test.skip(!seeded, "this site refuses a job with no stages (Add at least one stage)");
		const { job, applicant } = seeded;
		await candidate.goto(applicant.name);
		await expect(candidate.heading).toBeVisible();
		await expect(candidate.moveToStageButton).toBeDisabled();
		await expect(candidate.panel.getByText("This job has no stages yet.")).toBeVisible();
		await expect(
			candidate.panel.getByRole("link", { name: "Add stages to the job" })
		).toHaveAttribute("href", `/next-hire/jobs/${job.name}?edit=stages`);
		await expect(candidate.main.getByText("This job has no stages yet.")).toBeVisible();
		await expect(candidate.journeySteps).toHaveCount(0);
		// With no stage the first tile counts the time in the status
		await expect(candidate.panel.getByText("Time in status", { exact: true })).toBeVisible();
	});

	test("C-153: Campaign section shows the campaign", async ({ hiring, api }) => {
		const { applicant } = await seedCandidate(hiring, { candidate: { source: "Campaign" } });
		const campaign = uniqueName("Campaign").replace(/\s+/g, "-");
		await setFields(api, applicant.name, {
			custom_nh_utm_source: "newsletter",
			custom_nh_utm_campaign: campaign,
		});
		await candidate.goto(applicant.name);
		const section = candidate.panel
			.locator("section")
			.filter({ has: candidate.page.getByRole("heading", { name: "Campaign", level: 2 }) });
		await expect(section).toBeVisible();
		await expect(section.getByText("Campaign", { exact: true }).nth(1)).toBeVisible();
		await expect(section).toContainText(campaign);
		await expect(section).toContainText("newsletter");
		await expect(candidate.picker("Source")).toHaveText("Campaign");
	});

	test("C-156: Applied before links to the earlier application", async ({ hiring, api }) => {
		const { job, applicant: earlier } = await seedCandidate(hiring);
		const later = await hiring.createApplicant({ job });
		await setFields(api, later.name, { custom_nh_previous_application: earlier.name });
		const data = await candidateOf(api, later.name);
		await candidate.goto(later.name);
		const row = candidate.cell("Applied before").getByRole("link");
		await expect(row).toContainText(job.job_title);
		await expect(row).toContainText(SHORT(data.previous_application.applied_on));
		await expect(row).toHaveAttribute("href", `/next-hire/candidates/${earlier.name}`);
		await row.click();
		await expect(candidate.heading).toHaveText(earlier.applicant_name);
		await expect(candidate.page).toHaveURL(new RegExp(`/candidates/${earlier.name}`));
	});

	test("C-N41: Copy profile link puts the profile address without the tab on the clipboard", async ({
		context,
		hiring,
		page,
	}) => {
		await context.grantPermissions(["clipboard-read", "clipboard-write"]);
		const { applicant } = await seedCandidate(hiring);
		await candidate.goto(applicant.name, "?tab=documents");
		await candidate.openMore();
		await candidate.menuItem("Copy profile link").click();
		await expect
			.poll(() => page.evaluate(() => navigator.clipboard.readText()))
			.toBe(`${new URL(page.url()).origin}/next-hire/candidates/${applicant.name}`);
	});

	test("C-N42: The ... menu of a candidate without a resume offers Copy profile link and Open in Desk only", async ({
		hiring,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		await candidate.goto(applicant.name);
		await candidate.openMore();
		await expect(candidate.menuItem("Copy profile link")).toBeVisible();
		await expect(candidate.menuItem("Open in Desk")).toBeVisible();
		await expect(candidate.menuItem("Download resume")).toHaveCount(0);
	});

	test(
		"C-N43: A name with & and a tag is shown as typed",
		{ tag: "@pr" },
		async ({ hiring }) => {
			test.fail(
				true,
				"B-NEW-1: Frappe stores the name with &amp; and the page shows the entity as text instead of &"
			);
			const typed = `E2E <b>bold</b> & Co ${uniqueName("Name")}`;
			const { applicant } = await seedCandidate(hiring, { candidate: { name: typed } });
			await candidate.goto(applicant.name);
			// No HTML is made from the tag, and the ampersand reads as an ampersand
			await expect(candidate.heading.locator("b")).toHaveCount(0);
			await expect(candidate.heading).toHaveText(typed);
		}
	);
});

test.describe("HR Manager: Candidate page, look", () => {
	test.beforeEach(async () => {
		await allure.story("Candidate");
	});

	test("C-105: Dark mode on the Candidate page is readable", async ({ page, hiring }) => {
		// The theme choice is kept in the browser's storage under "theme"
		await page.addInitScript(() => window.localStorage.setItem("theme", "dark"));
		const candidate = new CandidatePage(page);
		const masters = await hiring.masters();
		const { applicant } = await seedCandidate(hiring, {
			candidate: { stage: masters.stages.screening },
		});
		await candidate.goto(applicant.name);
		await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

		const colors = await page.evaluate(() => {
			// Colors come back as rgb() or color(srgb ...): both as 0-255 channels
			const channels = (value) => {
				const numbers = value
					.match(/[\d.]+/g)
					.slice(0, 3)
					.map(Number);
				return value.startsWith("color(") ? numbers.map((n) => n * 255) : numbers;
			};
			const luminance = ([r, g, b]) => {
				const f = (c) =>
					(c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
				return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
			};
			const read = (el) => {
				let node = el;
				let background = "rgba(0, 0, 0, 0)";
				// The first opaque background up the tree
				while (node && /, 0\)$|\/ 0\)$/.test(background)) {
					background = getComputedStyle(node).backgroundColor;
					node = node.parentElement;
				}
				return {
					text: luminance(channels(getComputedStyle(el).color)),
					background: luminance(channels(background)),
				};
			};
			return {
				name: read(document.querySelector("aside h1")),
				// The page has no main element of its own, so the heading is found by its text.
				journey: read(
					[...document.querySelectorAll("h2")].find(
						(heading) => heading.textContent.trim() === "Candidate journey"
					)
				),
				stage: read(document.querySelector("aside p")),
				overflow:
					document.documentElement.scrollWidth > document.documentElement.clientWidth,
			};
		});
		// Light text on a dark background in the panel, the journey and the tiles
		for (const part of [colors.name, colors.journey, colors.stage]) {
			expect(part.background).toBeLessThan(0.15);
			expect(part.text).toBeGreaterThan(part.background + 0.3);
		}
		expect(colors.overflow).toBe(false);
		await expect(candidate.journey).toBeVisible();
		await expect(candidate.stageBar).toBeVisible();
	});
});
