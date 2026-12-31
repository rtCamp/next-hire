const LISTS_KEY = "next-hire:candidate-lists";

/**
 * The list a Candidate page was opened from: the parameters behind `?list=`. The address holds a short
 * key and the app keeps the parameters in this browser. An older address holds the JSON itself.
 *
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Record<string, unknown> | null>}
 */
export const readListParam = async (page) => {
	const value = new URL(page.url()).searchParams.get("list");
	if (!value) return null;
	if (value.startsWith("{")) return JSON.parse(value);
	return page.evaluate(
		([storeKey, key]) => JSON.parse(localStorage.getItem(storeKey) ?? "{}")[key] ?? null,
		[LISTS_KEY, value]
	);
};
