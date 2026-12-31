// Browser-side checks the Calendar specs share: keyboard stops and dark mode colours.

/**
 * Presses Tab until focus goes back to the start of the page (or `limit` stops) and returns every
 * stop: its label, its place in the document and whether a focus ring shows. A ring shows when the
 * outline, shadow, border or background of the element change once it loses focus. `wrapped` is true
 * when the last stop was reached and focus left it, so nothing in the page traps the keyboard.
 */
export const tabThrough = async (page, { limit = 220 } = {}) => {
	const stops = [];
	let wrapped = false;
	for (let index = 0; index < limit && !wrapped; index += 1) {
		await page.keyboard.press("Tab");
		// One round trip per stop: the label, the place in the document, and the look with and without focus.
		const stop = await page.evaluate(() => {
			const element = document.activeElement;
			const look = () => {
				const style = getComputedStyle(element);
				return JSON.stringify([
					style.outlineStyle,
					style.outlineWidth,
					style.outlineColor,
					style.boxShadow,
					style.borderColor,
					style.backgroundColor,
				]);
			};
			const label =
				element.getAttribute("aria-label") ||
				(element.tagName === "DIV"
					? "scroll area"
					: element.innerText || element.placeholder || element.title || "");
			const order = [...document.querySelectorAll("*")].indexOf(element);
			const focused = look();
			element.blur();
			const blurred = look();
			element.focus();
			return {
				label: label.trim().replace(/\s+/g, " ").slice(0, 60),
				order,
				ring: focused !== blurred,
			};
		});
		const before = stops[stops.length - 1];
		wrapped = Boolean(before) && stop.order <= before.order;
		stops.push(stop);
	}
	return { stops: wrapped ? stops.slice(0, -1) : stops, wrapped };
};

/** The index of the first label that starts with each text, in the order given (-1 when missing). */
export const positions = (labels, texts) =>
	texts.map((text) => labels.findIndex((label) => label.startsWith(text)));

export const increasing = (numbers) =>
	numbers.every((number, index) => number >= 0 && (index === 0 || number > numbers[index - 1]));

/**
 * Text under 4.5:1 contrast (3:1 for large text) and big light blocks inside `root`, from the
 * computed colours. Meant for dark mode. Returns { low, light }, both lists of short descriptions.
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
			return (
				rect.width > 0 &&
				rect.height > 0 &&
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
			// A disabled control is exempt from the contrast rule.
			if (text && !element.closest(":disabled, [aria-disabled='true']")) {
				const alpha = opacityOf(element);
				const color = toRgba(style.color);
				const fg = over({ ...color, a: color.a * alpha }, background);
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

/**
 * Whether the page scrolls sideways, and which visible elements stick out of the window on the
 * right (their text and how far). Elements inside a scroll area that clips them are left out.
 */
export const overflowReport = (page) =>
	page.evaluate(() => {
		const width = document.documentElement.clientWidth;
		const clipped = (element) => {
			for (let node = element.parentElement; node; node = node.parentElement) {
				const { overflowX } = getComputedStyle(node);
				if (overflowX !== "visible" && node !== document.documentElement) return true;
			}
			return false;
		};
		const out = [];
		for (const element of document.body.querySelectorAll("*")) {
			const rect = element.getBoundingClientRect();
			if (!rect.width || !rect.height || getComputedStyle(element).position === "fixed")
				continue;
			if (rect.right > width + 1 && !clipped(element)) {
				out.push(
					`${element.tagName.toLowerCase()} "${(element.innerText || "").slice(
						0,
						30
					)}" +${Math.round(rect.right - width)}px`
				);
			}
		}
		return {
			sideways: document.documentElement.scrollWidth > width,
			bodySideways: document.body.scrollWidth > width,
			out: out.slice(0, 10),
		};
	});
