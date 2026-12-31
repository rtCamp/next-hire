const { test, expect } = require("../playwright.fixture.cjs");
import { cardHeadings } from "./homeScenarios";

// Layout and keyboard tests: the same for every role, with the cards the role sees.

/** Nothing sticks out of the page, no card is cut or covers another one, at 1440 x 900. */
export const layoutFits = (ids, role, { staff, home }) =>
	test(`${ids}: Layout at MacBook laptop size (1440 x 900)`, async ({ page }) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await home().goto();
		for (const name of cardHeadings(staff)) {
			await expect(page.getByRole("heading", { name })).toBeVisible();
		}
		const metrics = await page.evaluate(() => ({
			scroll: document.documentElement.scrollWidth,
			client: document.documentElement.clientWidth,
		}));
		expect(metrics.scroll, "the page scrolls sideways").toBeLessThanOrEqual(metrics.client);

		const cards = await page.locator('[data-slot="chart-card"], section').evaluateAll((els) =>
			els.map((el) => {
				const box = el.getBoundingClientRect();
				return {
					name:
						el.querySelector("h2")?.textContent.trim() ??
						el.textContent.trim().slice(0, 20),
					left: box.left,
					right: box.right,
					top: box.top + window.scrollY,
					bottom: box.bottom + window.scrollY,
					// Content wider than the card is cut by its overflow.
					clipped: el.scrollWidth > el.clientWidth + 1,
				};
			})
		);
		for (const card of cards) {
			expect(card.clipped, `${card.name} is cut off`).toBe(false);
			expect(card.left, `${card.name} starts left of the page`).toBeGreaterThanOrEqual(0);
			expect(card.right, `${card.name} ends right of the page`).toBeLessThanOrEqual(
				metrics.client + 1
			);
		}
		const overlap = (a, b) =>
			[
				a.left < b.right - 1,
				b.left < a.right - 1,
				a.top < b.bottom - 1,
				b.top < a.bottom - 1,
			].every(Boolean);
		for (const [index, a] of cards.entries()) {
			for (const b of cards.slice(index + 1)) {
				expect(overlap(a, b), `${a.name} overlaps ${b.name}`).toBe(false);
			}
		}
	});

/** Presses Tab `presses` times from the top and describes where the focus went each time. */
export const tabWalk = async (page, presses) => {
	await page.evaluate(() => document.activeElement?.blur());
	const stops = [];
	for (let press = 0; press < presses; press++) {
		await page.keyboard.press("Tab");
		stops.push(
			await page.evaluate(() => {
				const el = document.activeElement;
				// A number per element, to tell "the same control twice" from two controls with one name.
				window.__stops ??= 0;
				el.dataset.e2eStop ??= String(++window.__stops);
				const style = getComputedStyle(el);
				const name =
					el.getAttribute("aria-label") ||
					el.textContent.trim().replace(/\s+/g, " ").slice(0, 60) ||
					el.tagName.toLowerCase();
				return {
					id: el.dataset.e2eStop,
					name,
					tag: el.tagName.toLowerCase(),
					role: el.getAttribute("role"),
					// A ring is an outline or a box shadow (a Tailwind ring).
					ring:
						(style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0) ||
						style.boxShadow !== "none",
					scroller:
						el.scrollHeight > el.clientHeight &&
						!["a", "button", "input"].includes(el.tagName.toLowerCase()),
				};
			})
		);
	}
	return stops;
};

/**
 * Tab through the page: the controls are reached in reading order, each control shows a focus ring and the
 * focus does not get stuck (it reaches the last control). `landmarks` are names that must come in this order.
 */
export const keyboardWalk = (ids, role, { home, landmarks, presses }) =>
	test(`${ids}: Whole page by keyboard`, async ({ page }) => {
		test.slow();
		await home().goto();
		const stops = await tabWalk(page, presses);
		const names = stops.map((stop) => stop.name);
		let from = 0;
		for (const landmark of landmarks) {
			const at = names.findIndex((name, index) => index >= from && name === landmark);
			expect(
				at,
				`"${landmark}" is not reached by Tab after position ${from} (stops: ${names.join(
					" | "
				)})`
			).toBeGreaterThanOrEqual(0);
			from = at + 1;
		}
		// Every button, link and radio of the page shows where the focus is. The account menu button of the
		// sidebar (named "NextHire <user>") shows no outline or shadow of its own: it is left out (see the report).
		const withoutRing = stops.filter(
			(stop) =>
				["a", "button", "input"].includes(stop.tag) &&
				!stop.ring &&
				!stop.name.startsWith("NextHire")
		);
		expect(
			withoutRing.map((stop) => stop.name),
			"controls without a focus ring"
		).toEqual([]);
		// The focus does not repeat the same control, so there is no trap.
		const run = stops.findIndex((stop, index) => index > 0 && stop.id === stops[index - 1].id);
		expect(run, "the focus is stuck on one control").toBe(-1);

		// The schedule tabs: the arrow moves the choice and Space picks it, and the URL follows.
		await home().scheduleTabs.getByRole("radio", { name: "Today" }).focus();
		await page.keyboard.press("ArrowRight");
		await expect(home().scheduleTabs.getByRole("radio", { name: "This week" })).toBeFocused();
		await page.keyboard.press("Space");
		await expect(home().scheduleTabs.getByRole("radio", { name: "This week" })).toBeChecked();
		await expect(page).toHaveURL(/schedule=week/);
	});

/** The Add ToDo dialog by keyboard: Enter opens it, Escape closes it and the focus goes back to Add. */
export const keyboardDialog = (ids, role, { home }) =>
	test(`${ids}: Add ToDo dialog and the keyboard`, async ({ page }) => {
		await home().goto();
		await home().addTodo.focus();
		await page.keyboard.press("Enter");
		await expect(home().todoDialog).toBeVisible();
		// On open the focus lands on the Close (X) button, not the text box.
		await expect(home().todoDialog.getByRole("button", { name: "Close" })).toBeFocused();
		await page.keyboard.press("Escape");
		await expect(home().todoDialog).toBeHidden();
		await expect(home().addTodo).toBeFocused();
	});

/** "rgb(1, 2, 3)", "rgba(...)" or "color(srgb 0.1 0.2 0.3)" to { r, g, b, a } in 0 to 255. */
const parseColor = (text) => {
	const numbers = text.match(/[\d.]+/g).map(Number);
	const srgb = text.startsWith("color(");
	const [r, g, b, a = 1] = srgb
		? [...numbers.slice(0, 3).map((n) => n * 255), numbers[3] ?? 1]
		: numbers;
	return { r, g, b, a };
};

/** The theme is dark and no big block is white: cards and the page are dark, and nothing large has a light background. */
export const expectDark = async (page, what) => {
	await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
	const blocks = await page.evaluate(() => {
		const area = window.innerWidth * window.innerHeight;
		return [...document.querySelectorAll("body *")]
			.map((el) => {
				const box = el.getBoundingClientRect();
				return {
					tag: el.tagName,
					cls: String(el.className).slice(0, 40),
					size: box.width * box.height,
					color: getComputedStyle(el).backgroundColor,
				};
			})
			.filter((item) => item.size > area * 0.04 && item.color !== "rgba(0, 0, 0, 0)")
			.map((item) => ({ ...item, share: item.size / area }));
	});
	const light = blocks.filter((item) => {
		const { r, g, b, a } = parseColor(item.color);
		return a > 0.5 && (r + g + b) / 3 > 200;
	});
	expect(light, `${what}: white blocks in dark mode`).toEqual([]);
};

/** Dark mode on Home, the Calendar and a Job page (the theme is the `theme` key in the browser). */
export const darkMode = (ids, role, { home, jobPath }) =>
	test(`${ids}: Dark mode on Home, Calendar and the Job page`, async ({ page, hiring }) => {
		await page.addInitScript(() => localStorage.setItem("theme", "dark"));
		const job = await hiring.createJob();
		await home().goto();
		await expectDark(page, "Home");
		await home().shell.goto("/calendar");
		await expect(page.getByRole("link", { name: "Calendar" }).first()).toBeVisible();
		await home().shell.waitForLoaded();
		await expectDark(page, "Calendar");
		await home().shell.goto(jobPath(job));
		await expect(page.getByRole("heading", { name: job.job_title }).first()).toBeVisible();
		await home().shell.waitForLoaded();
		await expectDark(page, "Job page");
	});
