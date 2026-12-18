// Same projects and setup as playwright.config.js, with a lean report: no Allure and no videos.
const base = require("./playwright.config.js");

module.exports = {
	...base,
	// The base config stops after 5 failures on CI. This run reports everything.
	maxFailures: 0,
	reporter: [
		["list"],
		["html", { open: "never", outputFolder: "playwright-report" }],
		["json", { outputFile: "results.json" }],
	],
	// Videos make a report huge. Traces and the full-page failure screenshots stay.
	use: { ...base.use, video: "off" },
};
