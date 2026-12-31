// Checks of the Staffing plans specs that read the whole page: the keyboard and dark mode.
// Same method as the Setup specs: a focus ring shows when the pixels around the element change
// once it loses focus, and a canvas turns any CSS colour into plain sRGB for the contrast.

/**
 * Dark mode checks (used by the Setup and Settings specs). Reads the computed colours of
 * every visible text in `root` and returns the ones under the WCAG contrast (4.5, or 3 for
 * large text), and the large blocks that are still near white. `root` is a CSS selector.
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
		// The colour behind an element: its own background and its ancestors' until one is solid.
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
			for (let node = element; node; node = node.parentElement) {
				value *= Number(getComputedStyle(node).opacity);
			}
			return value;
		};
		const visible = (element) => {
			const rect = element.getBoundingClientRect();
			const style = getComputedStyle(element);
			// A screen reader only text is 1 pixel wide, and nobody sees it.
			return (
				rect.width > 2 &&
				rect.height > 2 &&
				style.visibility !== "hidden" &&
				style.display !== "none"
			);
		};

		const container = document.querySelector(selector);
		const low = [];
		const light = [];
		for (const element of container.querySelectorAll("*")) {
			if (!visible(element)) continue;
			const style = getComputedStyle(element);
			const text = [...element.childNodes]
				.filter((node) => node.nodeType === Node.TEXT_NODE)
				.map((node) => node.textContent.trim())
				.join(" ")
				.trim();
			const background = backdrop(element);
			if (text) {
				const alpha = opacityOf(element);
				const fg = over(
					{ ...toRgba(style.color), a: toRgba(style.color).a * alpha },
					background
				);
				const [light1, dark1] = [luminance(fg), luminance(background)].sort(
					(a, b) => b - a
				);
				const ratio = (light1 + 0.05) / (dark1 + 0.05);
				const size = parseFloat(style.fontSize);
				const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
				if (ratio < (large ? 3 : 4.5)) {
					low.push(`${text.slice(0, 40)} (${ratio.toFixed(2)})`);
				}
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

/**
 * Presses Tab until focus goes back to the start of the page (or `limit` stops) and returns
 * every stop: its label, its place in the document and whether a focus ring shows. A ring
 * shows when the pixels around the element change once it loses focus. `wrapped` is true when
 * the last stop was reached and focus left it, so nothing in the page traps the keyboard.
 */
export const tabThrough = async (page, { limit = 120, from = 0 } = {}) => {
	const stops = [];
	let wrapped = false;
	for (let index = 0; index < from; index += 1) await page.keyboard.press("Tab");
	for (let index = 0; index < limit && !wrapped; index += 1) {
		await page.keyboard.press("Tab");
		const stop = await page.evaluate(() => {
			const element = document.activeElement;
			const rect = element.getBoundingClientRect();
			const all = [...document.querySelectorAll("*")];
			const label =
				element.getAttribute("aria-label") ||
				(element.tagName === "DIV"
					? "scroll area"
					: element.innerText || element.placeholder || "");
			window.__e2eStop = element;
			return {
				label: label.trim().replace(/\s+/g, " ").slice(0, 60),
				order: all.indexOf(element),
				clip: {
					x: Math.max(0, rect.x - 6),
					y: Math.max(0, rect.y - 6),
					width: Math.min(rect.width + 12, window.innerWidth),
					height: Math.min(rect.height + 12, window.innerHeight),
				},
			};
		});
		const focused = await page.screenshot({ clip: stop.clip });
		await page.evaluate(() => window.__e2eStop.blur());
		const blurred = await page.screenshot({ clip: stop.clip });
		await page.evaluate(() => window.__e2eStop.focus());
		const before = stops[stops.length - 1];
		wrapped = Boolean(before) && stop.order <= before.order;
		stops.push({ label: stop.label, order: stop.order, ring: !focused.equals(blurred) });
	}
	return { stops: wrapped ? stops.slice(0, -1) : stops, wrapped };
};
