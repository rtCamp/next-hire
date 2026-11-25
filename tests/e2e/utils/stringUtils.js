/** Escapes a string so it matches literally inside a RegExp. */
export const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Collapses whitespace (non-breaking spaces too) to one space and trims. */
export const normalizeSpace = (text) =>
	String(text ?? "")
		.replace(/\s+/g, " ")
		.trim();
