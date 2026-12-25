/** Escapes a string so it matches literally inside a RegExp. */
export const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The text of an HTML fragment, such as a Frappe error message: every tag removed. It repeats until
 * nothing changes, so a tag split by another (`<scr<b>ipt>`) cannot survive as a whole tag.
 */
export const stripTags = (html) => {
	let text = String(html ?? "");
	let previous;
	do {
		previous = text;
		text = text.replace(/<[^>]*>/g, "");
	} while (text !== previous);
	return text;
};

/** Collapses whitespace (non-breaking spaces too) to one space and trims. */
export const normalizeSpace = (text) =>
	String(text ?? "")
		.replace(/\s+/g, " ")
		.trim();
