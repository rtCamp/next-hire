const js = require("@eslint/js");
const globals = require("globals");
const playwright = require("eslint-plugin-playwright");

module.exports = [
	{
		ignores: [
			"node_modules/**",
			"auth/**",
			"test-results/**",
			"playwright-report/**",
			"allure-results/**",
			"allure-report/**",
		],
	},
	js.configs.recommended,
	{
		files: ["**/*.js", "**/*.cjs"],
		languageOptions: {
			// Playwright turns `import` into CommonJS.
			sourceType: "module",
			globals: { ...globals.node, ...globals.browser },
		},
		rules: {
			"no-unused-vars": ["error", { args: "none", caughtErrors: "none" }],
		},
	},
	{
		files: ["*.config.js", "*.fixture.cjs", "scripts/**/*.js"],
		languageOptions: { sourceType: "commonjs" },
		// A Playwright fixture must destructure its first argument, even when it is empty.
		rules: { "no-empty-pattern": "off" },
	},
	{
		...playwright.configs["flat/recommended"],
		files: ["specs/**/*.js", "pageObjects/**/*.js", "helpers/**/*.js"],
		rules: {
			...playwright.configs["flat/recommended"].rules,
			"playwright/no-wait-for-timeout": "error",
			"playwright/no-force-option": "error",
			"playwright/no-page-pause": "error",
			"playwright/no-focused-test": "error",
			"playwright/no-networkidle": "error",
			"playwright/no-element-handle": "error",
			"playwright/prefer-web-first-assertions": "error",
			"playwright/missing-playwright-await": "error",
			// test.skip(condition, reason) is how a test says what it needs.
			"playwright/no-skipped-test": ["warn", { allowConditional: true }],
			"playwright/expect-expect": "off",
		},
	},
	{
		files: ["specs/**/*.js"],
		rules: {
			"playwright/no-conditional-in-test": "error",
			"playwright/no-conditional-expect": "error",
		},
	},
];
