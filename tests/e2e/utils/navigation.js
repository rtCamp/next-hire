/** Opens a URL, trying again once if the server answers with an error (a cold route can 500). */
export const gotoWithRetry = async (page, url, { retries = 2 } = {}) => {
	let response;

	for (let attempt = 1; attempt <= retries; attempt++) {
		response = await page.goto(url, { waitUntil: "domcontentloaded" });
		if (!response || response.ok()) return response;

		if (attempt < retries) {
			await new Promise((resolve) => setTimeout(resolve, 2000));
		}
	}

	throw new Error(
		`${url} returned ${response.status()} on ${retries} attempts - server error, not a test failure.`
	);
};
