import { expect } from "@playwright/test";
import { ANALYTICS_URL, periodRange } from "./analyticsData";
import { trackRequests } from "../utils/requests";
import { pageHeader } from "../utils/pageHeader";

// Checks that the three Analytics pages share (loading, keyboard, dark mode, a failed request,
// Share). A check takes the page object `p` and reads or clicks through it.

/** Requests the browser cancelled on its own (a page change) are not failures. */
const real = (failures) => failures.filter((line) => !/ERR_ABORTED/.test(line));

/** Opens the page with every request watched, and returns what failed. */
export const openWatched = async (page, p, query = "") => {
	const watcher = trackRequests(page);
	const answer = await p.goto(query);
	await expect(p.heading).toBeVisible();
	await watcher.settled();
	return { answer, failures: real(watcher.failures) };
};

/**
 * Holds the page's analytics request, lets the test look at the loading state, then answers it
 * with an error (status 500, a message the app shows in its toast).
 */
export const failNextRequest = async (page, message = "E2E forced failure") => {
	let release;
	const held = new Promise((resolve) => (release = resolve));
	await page.route(ANALYTICS_URL, async (route) => {
		await held;
		await route.fulfill({
			status: 500,
			contentType: "application/json",
			body: JSON.stringify({ errors: [{ type: "ValidationError", message }] }),
		});
	});
	return {
		release,
		stop: () => page.unroute(ANALYTICS_URL),
	};
};

/** Lets the page read and write the clipboard (Share copies the link). */
export const allowClipboard = (page) =>
	page.context().grantPermissions(["clipboard-read", "clipboard-write"], {
		origin: new URL(page.url()).origin,
	});

export const clipboardText = (page) => page.evaluate(() => navigator.clipboard.readText());

/** The dates the page sends for a period button, as `periodRange` works them out. */
export const expectedDates = (tz, period) => periodRange(tz, period);

// ---- Keyboard ----

/**
 * Starts at the top of the page content, presses Tab `count` times and returns every stop: its
 * label, its place in the document and whether a focus ring shows (the pixels around the element
 * change once it loses focus). It stops when the focus wraps back to the top of the page.
 */
export const tabStops = async (page, count = 45) => {
	// Start in the page header, where the content begins (not at its corner, next to the sidebar's handle).
	const header = pageHeader(page);
	await header.click({ position: { x: 700, y: 10 } });
	const stops = [];
	for (let index = 0; index < count; index += 1) {
		await page.keyboard.press("Tab");
		const stop = await page.evaluate(() => {
			const element = document.activeElement;
			const rect = element.getBoundingClientRect();
			window.__e2eStop = element;
			const label = (
				element.getAttribute("aria-label") ||
				element.innerText ||
				element.getAttribute("placeholder") ||
				element.tagName
			)
				.trim()
				.replace(/\s+/g, " ")
				.slice(0, 70);
			// Something else (a sticky footer) is drawn over the middle of the control.
			const above = document.elementFromPoint(
				rect.x + rect.width / 2,
				rect.y + rect.height / 2
			);
			return {
				label,
				covered: !(above && (above === element || element.contains(above))),
				tag: element.tagName.toLowerCase(),
				order: [...document.querySelectorAll("*")].indexOf(element),
				inView: rect.width > 0 && rect.bottom > 0 && rect.top < window.innerHeight,
				clip: {
					x: Math.max(0, rect.x - 6),
					y: Math.max(0, rect.y - 6),
					width: Math.min(rect.width + 12, window.innerWidth),
					height: Math.min(rect.height + 12, window.innerHeight),
				},
			};
		});
		// Focus that returns to the top of the page (the Skip link and the sidebar) has left the content: stop.
		if (stop.tag === "body" || stop.order < (stops.at(-1)?.order ?? -1)) {
			stops.wrapped = true;
			break;
		}
		const focused = await page.screenshot({ clip: stop.clip });
		await page.evaluate(() => window.__e2eStop.blur());
		const blurred = await page.screenshot({ clip: stop.clip });
		await page.evaluate(() => window.__e2eStop.focus());
		stops.push({ ...stop, ring: !focused.equals(blurred) });
	}
	return stops;
};

/**
 * Asserts what a keyboard user needs: a visible focus on every stop, a way forward, no trap. A stop
 * that another element covers shows no ring either: `coveredOk` leaves that to its own test.
 */
export const expectUsableKeyboard = (stops, firstLabels, { coveredOk = false } = {}) => {
	expect(stops.map((stop) => stop.label).slice(0, firstLabels.length)).toEqual(firstLabels);
	expect(
		stops
			.filter((stop) => !stop.ring && !(coveredOk && stop.covered))
			.map((stop) => stop.label),
		"stops with no visible focus"
	).toEqual([]);
	if (!coveredOk) {
		expect(
			stops.filter((stop) => stop.covered).map((stop) => stop.label),
			"stops hidden under another element"
		).toEqual([]);
	}
	expect(
		stops.every((stop) => stop.inView),
		"every focused control is on screen"
	).toBe(true);
	// The focus only moves forward in the page: it never returns to an earlier control.
	const places = stops.map((stop) => stop.order);
	expect(places, "the order of the stops follows the page").toEqual(
		[...places].sort((a, b) => a - b)
	);
	expect(new Set(places).size, "no stop repeats, so there is no trap").toBe(places.length);
};

// ---- Dark mode ----

/** Chooses Dark mode in the app menu (the first button of the sidebar). */
export const chooseDarkMode = async (shell) => {
	await shell.nav.getByRole("button").first().click();
	await shell.page.getByRole("menuitem", { name: /^(Dark|Toggle) theme$/ }).click();
	await expect(shell.page.locator("html")).toHaveAttribute("data-theme", "dark");
};

/**
 * Reads every visible text in `root` and its colours: texts below the WCAG contrast (4.5, or 3 for
 * large text) and large light blocks. A canvas turns any CSS colour into plain sRGB.
 */
export const darkModeIssues = (page, root = "body") =>
	page.evaluate((selector) => {
		const canvas = document.createElement("canvas");
		canvas.width = canvas.height = 1;
		const context = canvas.getContext("2d", { willReadFrequently: true });
		const toRgba = (css) => {
			context.clearRect(0, 0, 1, 1);
			context.fillStyle = "#000";
			context.fillStyle = css;
			context.fillRect(0, 0, 1, 1);
			const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
			return { r, g, b, a: a / 255 };
		};
		const over = (top, bottom) => {
			const a = top.a + bottom.a * (1 - top.a);
			const mix = (t, u) => (t * top.a + u * bottom.a * (1 - top.a)) / (a || 1);
			return {
				r: mix(top.r, bottom.r),
				g: mix(top.g, bottom.g),
				b: mix(top.b, bottom.b),
				a,
			};
		};
		const channel = (value) => {
			const s = value / 255;
			return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
		};
		const luminance = ({ r, g, b }) =>
			0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
		const backdrop = (element) => {
			let color = { r: 0, g: 0, b: 0, a: 0 };
			for (let node = element; node && color.a < 1; node = node.parentElement) {
				color = over(color, toRgba(getComputedStyle(node).backgroundColor));
			}
			return color.a < 1
				? over(color, toRgba(getComputedStyle(document.body).backgroundColor))
				: color;
		};
		const opacityOf = (element) => {
			let value = 1;
			for (let node = element; node; node = node.parentElement)
				value *= Number(getComputedStyle(node).opacity);
			return value;
		};
		const low = [];
		const light = [];
		let texts = 0;
		for (const element of document.querySelector(selector).querySelectorAll("*")) {
			const rect = element.getBoundingClientRect();
			const style = getComputedStyle(element);
			if (
				!rect.width ||
				!rect.height ||
				style.visibility === "hidden" ||
				style.display === "none"
			)
				continue;
			const text = [...element.childNodes]
				.filter((node) => node.nodeType === Node.TEXT_NODE)
				.map((node) => node.textContent.trim())
				.join(" ")
				.trim();
			if (text) {
				texts += 1;
				const background = backdrop(element);
				const own = toRgba(style.color);
				const fg = over({ ...own, a: own.a * opacityOf(element) }, background);
				const [lighter, darker] = [luminance(fg), luminance(background)].sort(
					(a, b) => b - a
				);
				const ratio = (lighter + 0.05) / (darker + 0.05);
				const size = parseFloat(style.fontSize);
				const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
				if (ratio < (large ? 3 : 4.5))
					low.push(`${text.slice(0, 40)} (${ratio.toFixed(2)})`);
			}
			const fill = toRgba(style.backgroundColor);
			if (fill.a > 0.9 && rect.width * rect.height > 40000 && luminance(fill) > 0.8) {
				light.push(
					`${element.tagName.toLowerCase()} ${Math.round(rect.width)}x${Math.round(
						rect.height
					)}`
				);
			}
		}
		return { low: low.slice(0, 15), light: light.slice(0, 15), texts };
	}, root);

/** Adds a grey-on-grey text and a white block to the page, to prove the dark mode check sees them. */
export const plantDarkModeFaults = (page) =>
	page.evaluate(() => {
		const holder = document.createElement("div");
		holder.id = "e2e-planted";
		holder.innerHTML =
			'<p style="color:#777;background:#888;padding:4px">E2E planted low contrast</p>' +
			'<div style="background:#fff;width:300px;height:200px"></div>';
		document.body.appendChild(holder);
	});

/** A query value of the page's URL, decoded (the router writes a space as + and keeps [ ] and quotes as they are). */
export const urlParam = (page, name) => new URL(page.url()).searchParams.get(name);
