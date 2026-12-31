// Free helpers for the Jobs list: they read the page in ways one Locator cannot. They return values or act.

/** The status bar of a row (it opens the hover card) and the card's parts. */
export const statusBarOf = (row) => row.locator('[role="img"][tabindex="0"]');

/**
 * Presses Tab `count` times from the top of the page and returns each stop: its name, its tag and whether a
 * focus ring shows. A ring shows when the pixels around the control change once it loses focus: the account
 * button draws its ring on its box, not as an outline of its own. It stops when the focus wraps to the top.
 */
export const tabStops = async (page, count) => {
	await page.locator("body").click({ position: { x: 1, y: 1 } });
	const stops = [];
	for (let index = 0; index < count; index += 1) {
		await page.keyboard.press("Tab");
		const stop = await page.evaluate(() => {
			const element = document.activeElement;
			const rect = element.getBoundingClientRect();
			window.__e2eStop = element;
			const name =
				element.getAttribute("aria-label") ||
				element.innerText?.replace(/\s+/g, " ").trim() ||
				element.getAttribute("placeholder") ||
				element.tagName;
			return {
				name: name.slice(0, 60),
				tag: element.tagName.toLowerCase(),
				role: element.getAttribute("role"),
				// The sidebar list scrolls, so Chrome makes its box a keyboard stop (B-NEW-SP1: it shows no ring).
				sidebarScroller: element.tagName === "DIV" && Boolean(element.closest("nav")),
				order: [...document.querySelectorAll("*")].indexOf(element),
				clip: {
					x: Math.max(0, rect.x - 6),
					y: Math.max(0, rect.y - 6),
					width: Math.max(1, Math.min(rect.width + 12, window.innerWidth)),
					height: Math.max(1, Math.min(rect.height + 12, window.innerHeight)),
				},
			};
		});
		// Focus that came back to the top of the page has been through every control.
		if (stops.length && stop.order <= stops.at(-1).order) break;
		const focused = await page.screenshot({ clip: stop.clip });
		await page.evaluate(() => window.__e2eStop.blur());
		const blurred = await page.screenshot({ clip: stop.clip });
		await page.evaluate(() => window.__e2eStop.focus());
		stops.push({
			name: stop.name,
			tag: stop.tag,
			role: stop.role,
			sidebarScroller: stop.sidebarScroller,
			order: stop.order,
			ring: !focused.equals(blurred),
		});
	}
	return stops;
};

/** The statuses of the legend above the table, in order. */
export const legendStatuses = (page) =>
	page
		.getByText("Applicant status:", { exact: true })
		.locator("..")
		.evaluate((legend) =>
			[...legend.querySelectorAll(":scope > span.flex")].map((item) => item.innerText.trim())
		);

/** The controls the title's subtitle must not run under: Refresh, the search box and the pickers. */
export const subtitleOverlaps = (page) =>
	page.evaluate(() => {
		const subtitle = document.querySelector("h1 + p");
		const range = document.createRange();
		range.selectNodeContents(subtitle);
		const text = [...range.getClientRects()].filter((rect) => rect.width > 0);
		const controls = [
			...document.querySelectorAll(
				'button[aria-label="Refresh"], input[placeholder="Search jobs"]'
			),
		];
		const hits = [];
		for (const control of controls) {
			const box = control.getBoundingClientRect();
			for (const rect of text) {
				const overlap =
					rect.left < box.right &&
					rect.right > box.left &&
					rect.top < box.bottom &&
					rect.bottom > box.top;
				if (overlap)
					hits.push(
						control.getAttribute("aria-label") || control.getAttribute("placeholder")
					);
			}
		}
		return { hits: [...new Set(hits)], clipped: subtitle.scrollWidth > subtitle.clientWidth };
	});

/** Ticks values in a multi-select picker of the toolbar (All departments, All designations): types to find each one. */
export const pickMany = async (page, button, values) => {
	await button.click();
	for (const value of values) {
		await page.getByRole("combobox").last().fill(value);
		await page.getByRole("option", { name: value, exact: true }).click();
	}
	await page.keyboard.press("Escape");
};
