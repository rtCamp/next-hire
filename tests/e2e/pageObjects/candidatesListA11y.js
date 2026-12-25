// Browser-side checks for the Candidates list: keyboard stops and dark mode colours.

/**
 * Presses Tab from the top until `until` (a function of a stop, run in Node) says to stop, or `limit`
 * presses. Each stop is { label, role, order, ring }. `order` is the element's place in the document, so
 * a rising order means focus follows the page. `ring` is true when something around the focused
 * element changes when it loses focus (a ring, an outline or a shadow).
 */
export async function tabStops(
	page,
	{ limit = 80, until = () => false, ringFrom = "Refresh" } = {}
) {
	const stops = [];
	// The focus ring is measured from the page's own controls on (the sidebar comes first): each measure takes two screenshots.
	let measuring = false;
	for (let press = 0; press < limit; press += 1) {
		await page.keyboard.press("Tab");
		const stop = await page.evaluate(() => {
			const element = document.activeElement;
			const rect = element.getBoundingClientRect();
			const label =
				element.getAttribute("aria-label") ||
				element.innerText ||
				element.getAttribute("placeholder") ||
				(element.tagName === "DIV" ? "(unnamed container)" : "");
			window.__e2eStop = element;
			return {
				label: label.trim().replace(/\s+/g, " ").slice(0, 60),
				role: element.getAttribute("role") || element.tagName.toLowerCase(),
				order: [...document.querySelectorAll("*")].indexOf(element),
				clip: {
					x: Math.max(0, rect.x - 6),
					y: Math.max(0, rect.y - 6),
					width: Math.max(1, Math.min(rect.width + 12, window.innerWidth)),
					height: Math.max(1, Math.min(rect.height + 12, window.innerHeight)),
				},
			};
		});
		measuring = measuring || stop.label.startsWith(ringFrom);
		let ring = true;
		if (measuring) {
			const focused = await page.screenshot({ clip: stop.clip });
			await page.evaluate(() => window.__e2eStop.blur());
			const blurred = await page.screenshot({ clip: stop.clip });
			await page.evaluate(() => window.__e2eStop.focus());
			ring = !focused.equals(blurred);
		}
		const before = stops.at(-1);
		stops.push({ label: stop.label, role: stop.role, order: stop.order, ring });
		// Focus left the last control and went back to the start of the page: nothing is left to reach.
		if (until(stops.at(-1)) || (before && stop.order <= before.order)) break;
	}
	return stops;
}

/** The index of the first stop whose label starts with each text, in the order given (-1 when it was never reached). */
export const positions = (stops, texts) =>
	texts.map((text) => stops.findIndex((stop) => stop.label.startsWith(text)));

export const increasing = (numbers) =>
	numbers.every((n, i) => n >= 0 && (i === 0 || n > numbers[i - 1]));

/**
 * Colours of every visible text in `root` (a CSS selector): the ones under the WCAG contrast
 * (4.5, or 3 for large text) in `low`, and large blocks that are still near white in `light`.
 * A canvas turns any CSS colour (rgb, oklch, color-mix) into plain sRGB.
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
		const visible = (element) => {
			const rect = element.getBoundingClientRect();
			const style = getComputedStyle(element);
			return (
				rect.width > 0 &&
				rect.height > 0 &&
				style.visibility !== "hidden" &&
				style.display !== "none"
			);
		};
		const low = [];
		const light = [];
		for (const element of document.querySelector(selector).querySelectorAll("*")) {
			if (!visible(element)) continue;
			const style = getComputedStyle(element);
			const text = [...element.childNodes]
				.filter((node) => node.nodeType === Node.TEXT_NODE)
				.map((node) => node.textContent.trim())
				.join(" ")
				.trim();
			const background = backdrop(element);
			if (text) {
				const own = toRgba(style.color);
				const fg = over({ ...own, a: own.a * opacityOf(element) }, background);
				const [bright, dim] = [luminance(fg), luminance(background)].sort((a, b) => b - a);
				const ratio = (bright + 0.05) / (dim + 0.05);
				const size = parseFloat(style.fontSize);
				const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
				if (ratio < (large ? 3 : 4.5))
					low.push(`${text.slice(0, 40)} (${ratio.toFixed(2)})`);
			}
			const rect = element.getBoundingClientRect();
			const own = toRgba(style.backgroundColor);
			if (own.a > 0.9 && rect.width * rect.height > 40000 && luminance(own) > 0.8) {
				light.push(
					`${element.tagName.toLowerCase()} ${Math.round(rect.width)}x${Math.round(
						rect.height
					)}`
				);
			}
		}
		return { low: low.slice(0, 15), light: light.slice(0, 15) };
	}, root);
