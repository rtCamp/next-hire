// The dark mode audit. The method is added to `DashboardPage`.
export const darkReader = {
	/**
	 * Dark mode audit: the text whose contrast is under 4.5 (3 for large text) and the large blocks
	 * that stay light. It reads the computed colors, so it needs no screenshot.
	 */
	darkAudit() {
		return this.page.evaluate(() => {
			const canvas = document
				.createElement("canvas")
				.getContext("2d", { willReadFrequently: true });
			const rgba = (css) => {
				canvas.clearRect(0, 0, 1, 1);
				canvas.fillStyle = "#000";
				canvas.fillStyle = css;
				canvas.fillRect(0, 0, 1, 1);
				const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
				return { r, g, b, a: a / 255 };
			};
			const over = (top, under) => ({
				r: top.r * top.a + under.r * (1 - top.a),
				g: top.g * top.a + under.g * (1 - top.a),
				b: top.b * top.a + under.b * (1 - top.a),
				a: 1,
			});
			const light = (c) =>
				[c.r, c.g, c.b]
					.map((v) => {
						const x = v / 255;
						return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
					})
					.reduce((sum, x, i) => sum + x * [0.2126, 0.7152, 0.0722][i], 0);
			const ratio = (a, b) => {
				const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
				return (hi + 0.05) / (lo + 0.05);
			};
			const backdrop = (el) => {
				const layers = [];
				for (let node = el; node; node = node.parentElement) {
					layers.push(rgba(getComputedStyle(node).backgroundColor));
				}
				return layers.reverse().reduce((under, layer) => over(layer, under), {
					r: 255,
					g: 255,
					b: 255,
					a: 1,
				});
			};
			const low = [];
			const blocks = [];
			for (const el of document.querySelectorAll("body *")) {
				// The sidebar is not part of the Dashboard.
				if (el.closest('nav[aria-label="Main"]')) continue;
				const style = getComputedStyle(el);
				const box = el.getBoundingClientRect();
				if (
					style.visibility === "hidden" ||
					style.display === "none" ||
					!box.width ||
					!box.height
				)
					continue;
				const own = [...el.childNodes].some(
					(n) => n.nodeType === 3 && n.textContent.trim()
				);
				if (own && !el.closest(".sr-only")) {
					const bg = backdrop(el);
					const fg = over(rgba(style.color), bg);
					const size = parseFloat(style.fontSize);
					const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
					const value = ratio(fg, bg);
					if (value < (large ? 3 : 4.5)) {
						low.push(`${el.textContent.trim().slice(0, 30)} (${value.toFixed(2)})`);
					}
				}
				const paint = rgba(style.backgroundColor);
				if (paint.a > 0.9 && box.width * box.height > 40000 && light(paint) > 0.8) {
					blocks.push(
						`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)}`
					);
				}
			}
			return { low, blocks };
		});
	},
};
