/**
 * The header row of a page: the breadcrumbs and the page's buttons. It is the first block inside the
 * main area. It has no landmark role of its own, because the main area wraps it.
 *
 * @param {import('@playwright/test').Page} page
 */
export const pageHeader = (page) => page.getByRole("main").locator(":scope > div").first();
