const { test, expect } = require("../../playwright.fixture.cjs");
import { deskTimeOff, homeContext } from "../../helpers/homeData";
import { badTabInUrl, failedRequest, homeDescribe, tilesError } from "../../helpers/homeScenarios";

const ROLE = "hr-manager";

homeDescribe("HR Manager: Home links, menus and errors", (home) => {
	failedRequest("H-20, H-79, H-N13", ROLE, { home });
	tilesError("H-N04", ROLE, { home });
	badTabInUrl("H-N05", ROLE, { home });

	// The first job row: the card lists the newest open jobs, so any row will do.
	const firstJob = async (page) => {
		await home().goto();
		const row = home()
			.jobs.getByRole("row")
			.filter({ has: page.getByRole("link") })
			.first();
		const link = row.getByRole("link").first();
		await expect(link).toBeVisible();
		const name = (await link.getAttribute("href")).split("/").pop();
		await row.getByRole("button", { name: /^More actions for / }).click();
		return name;
	};

	test("H-05: Job row menu: View candidates", async ({ page }) => {
		const name = await firstJob(page);
		await page.getByRole("menuitem", { name: "View candidates" }).click();
		await expect.poll(() => new URL(page.url()).pathname).toMatch(/\/candidates$/);
		expect(new URL(page.url()).searchParams.get("job")).toBe(name);
	});

	test("H-06: Job row menu: Open in Desk", async ({ page }) => {
		const name = await firstJob(page);
		// A Desk page has no scripts on a CI site: answer it with an empty page and check the address.
		await page.context().route("**/desk/**", (route) =>
			route.fulfill({
				status: 200,
				contentType: "text/html",
				body: "<html><body>desk</body></html>",
			})
		);
		const opened = page.waitForEvent("popup");
		await page.getByRole("menuitem", { name: "Open in Desk" }).click();
		const desk = await opened;
		await desk.waitForURL(/\/desk\/job-opening\//);
		expect(new URL(desk.url()).pathname).toBe(`/desk/job-opening/${encodeURIComponent(name)}`);
	});

	test("H-08: Feedback opens the Evaluation tab", async ({ page }) => {
		await home().goto("?schedule=past");
		// The first past interview: its Feedback button.
		const feedback = home().schedule.getByRole("link", { name: "Feedback" }).first();
		await expect(feedback, "no past interview: the baseline makes some").toBeVisible();
		const href = await feedback.getAttribute("href");
		await feedback.click();
		await expect(page).toHaveURL(new RegExp(`${href.replace("?", "\\?")}$`));
		expect(new URL(page.url()).searchParams.get("tab")).toBe("evaluation");
		expect(new URL(page.url()).pathname).toMatch(/\/candidates\/[^/]+$/);
	});

	test("H-10: Applicants to review: View all", async ({ page }) => {
		await home().goto();
		await home().applicants.getByRole("link", { name: "View all →" }).click();
		await expect.poll(() => new URL(page.url()).pathname).toMatch(/\/candidates$/);
		expect(JSON.parse(new URL(page.url()).searchParams.get("filters"))).toEqual([
			["status", "=", "Open"],
		]);
	});

	test("H-11: Applicant row opens the candidate", async ({ page }) => {
		await home().goto();
		const [first] = await home().readApplicants();
		expect(first, "no Open applicant on the site").toBeTruthy();
		await home()
			.applicants.getByRole("link", { name: new RegExp(`^${first.applicantName}`) })
			.first()
			.click();
		await expect
			.poll(() => new URL(page.url()).pathname)
			.toMatch(new RegExp(`/candidates/${first.name}$`));
	});

	test("H-12: No Shortlist or X on applicant rows", async () => {
		await home().goto();
		await expect(home().applicants.getByRole("link").nth(1)).toBeVisible();
		// The card has no action: only links (View all and the rows).
		await expect(home().applicants.getByRole("button")).toHaveCount(0);
		await expect(home().applicants.getByText(/shortlist/i)).toHaveCount(0);
	});

	test("H-23: Request time off link", async ({ api }) => {
		const ctx = await homeContext({ api, role: ROLE });
		const { employee } = await deskTimeOff(ctx);
		test.skip(!employee, "this user has no active Employee, so Home hides the link");
		await home().goto();
		const link = home().timeOff.getByRole("link", { name: "Request time off" });
		await expect(link).toHaveAttribute("href", "/desk/leave-application/new");
		await expect(link).toHaveAttribute("target", "_blank");
		await expect(link).toHaveAttribute("rel", /noopener/);
	});

	test("H-86: Pages that do not exist", async ({ page }) => {
		await home().shell.goto("/not-a-page");
		await expect(page.getByRole("heading", { name: "404" })).toBeVisible();
		await expect(
			page.getByText("Sorry, we couldn't find the page you're looking for.")
		).toBeVisible();
		await page.getByRole("button", { name: "Return to Home" }).click();
		await expect(home().greeting).toBeVisible();

		await home().shell.goto("/candidates/JA99999999");
		await expect(
			page.getByRole("heading", { name: "Could not open this candidate" })
		).toBeVisible();
		await expect(
			page.locator("p").getByText("Job Applicant JA99999999 not found")
		).toBeVisible();
		await page.getByRole("link", { name: "Back to Candidates" }).click();
		await expect.poll(() => new URL(page.url()).pathname).toMatch(/\/candidates$/);

		await home().shell.goto("/jobs/no-such-job");
		await expect(page.getByRole("heading", { name: "Could not open this job" })).toBeVisible();
		await expect(
			page.locator("p").getByText("Job Opening no-such-job not found")
		).toBeVisible();
		await page.getByRole("link", { name: "Back to Jobs" }).click();
		await expect.poll(() => new URL(page.url()).pathname).toMatch(/\/jobs$/);
	});

	test("H-87: Sidebar Collapse", async ({ page }) => {
		await home().goto();
		await expect(home().shell.link("Dashboard")).toBeVisible();
		await home().shell.collapseButton.click();
		// Collapsed: the sidebar shows icons only, so it is narrow (its labels stay in the page, clipped).
		// The sidebar slides in, so the width settles after the click.
		await expect
			.poll(() =>
				page
					.getByRole("navigation", { name: "Main" })
					.evaluate((el) => el.getBoundingClientRect().width)
			)
			.toBeLessThan(100);
		await page.getByRole("link", { name: "Dashboard" }).click();
		await expect.poll(() => new URL(page.url()).pathname).toMatch(/\/dashboard$/);
		// The doc does not say the collapsed state must be kept (open question): only that the page still works.
		await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
	});
});
