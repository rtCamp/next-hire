const { test, expect } = require("../playwright.fixture.cjs");
import { uniqueName } from "../utils/names";
import { tagsOf } from "../utils/tags";
import { scaleTimeout } from "../utils/timeouts";
import { deskTodos, homeContext, todoTitle } from "./homeData";
import { homeDescribe } from "./homeScenarios";

export { homeDescribe };

// My ToDos tests. The card lists the first five ToDos by due date, and other tests and the baseline
// add ToDos for the same user. So a ToDo a test made is moved to a date long past (through the
// API) before the card is read: it is then among the first five whatever else is on the site.
const LONG_AGO = -9000;

const mine = (user, text) => [
	["description", "like", `%${text}%`],
	["allocated_to", "=", user],
];

/** The ToDo the Add dialog made (found by its unique text), tracked for deletion. */
const madeByDialog = async ({ seed, api, user, text }) => {
	let rows = [];
	await expect
		.poll(
			async () =>
				(rows = await api.getDocList("ToDo", mine(user, text), { fields: ["name"] }))
					.length
		)
		.toBe(1);
	await seed.trackWhere("ToDo", mine(user, text));
	return api.getDocument("ToDo", rows[0].name);
};

/** Sends a ToDo to a long past date, so it comes first on the card. */
const sortFirst = async (api, ctx, todo) =>
	api.updateDocument("ToDo", todo.name, { date: ctx.day(LONG_AGO) });

/**
 * Add ToDo: needs text, saves it for me with today's date and no toast, shows as typed, and a tick closes it
 * and takes one off the overdue badge. `typed` may hold HTML and an ampersand: the card shows the text.
 */
export const todoAddAndTick = (ids, role, { home, typed = "Tom & Jerry", pr }) =>
	test(
		`${ids}: Add ToDo needs text, saves, shows as typed, tick completes`,
		tagsOf(pr),
		async ({ page, api, seed }) => {
			const ctx = await homeContext({ api, role });
			const unique = uniqueName("ToDo");
			const text = `${unique}: ${typed}`;
			await home().goto();
			await home().addTodo.click();
			await expect(home().todoSubmit).toBeDisabled();
			await home().todoText.fill("   ");
			await expect(home().todoSubmit).toBeDisabled();
			await home().todoText.fill(text);
			await expect(home().todoSubmit).toBeEnabled();
			await home().todoText.fill("");
			await expect(home().todoSubmit).toBeDisabled();
			await home().todoText.fill(text);
			await home().todoSubmit.click();
			await expect(home().todoDialog).toBeHidden();
			// The doc asks for a toast only when a request fails.
			await expect(home().shell.toasts.getByRole("listitem")).toHaveCount(0);

			const todo = await madeByDialog({ seed, api, user: ctx.user, text: unique });
			// Desk requires a date, so "No due date" saves today.
			expect(todo.date).toBe(ctx.today);
			expect(todo.reference_type || null).toBeNull();
			const shown = todoTitle(todo.description);
			expect(shown).toContain(unique);

			await sortFirst(api, ctx, todo);
			await home().reload();
			await expect(home().todoCheckbox(shown)).toBeVisible();
			// Special characters show as text: no entity, no tag.
			expect(shown).not.toMatch(/&(amp|lt|gt|quot|#39);|<[^>]+>/);

			await home().todoCheckbox(shown).click();
			await expect(home().todoCheckbox(shown)).toBeHidden();
			// After a reload the ToDo is still off the list: it was saved as done.
			await home().reload();
			await expect(home().todoCheckbox(shown)).toBeHidden();
			// The overdue badge follows Desk (other tests change the same user's ToDos, so no fixed step).
			await expect
				.poll(
					async () => {
						const badge = Number(
							(await home().headingBadge(home().todosHeading, "My ToDos")).match(
								/\d+/
							)?.[0] ?? 0
						);
						return badge - (await deskTodos(await homeContext({ api, role }))).overdue;
					},
					{ timeout: scaleTimeout(60000) }
				)
				.toBe(0);
		}
	);

/** The Home card text of a ToDo and what it points to. A ToDo linked to a candidate or a job shows that record's title. */
export const todoLinked = (ids, role, { home }) =>
	test(`${ids}: A linked ToDo shows the record it points to and opens in a dialog`, async ({
		page,
		api,
		hiring,
	}) => {
		const ctx = await homeContext({ api, role });
		const job = await hiring.createJob();
		const applicant = await hiring.createApplicant({ job });
		const onApplicant = await hiring.createTodo({
			assignee: role,
			description: uniqueName("ToDo for a candidate"),
			day: LONG_AGO,
			link: { doctype: "Job Applicant", name: applicant.name },
		});
		const onJob = await hiring.createTodo({
			assignee: role,
			description: uniqueName("ToDo for a job"),
			day: LONG_AGO,
			link: { doctype: "Job Opening", name: job.name },
		});
		await home().goto();
		await expect(home().todoButton(onApplicant.description)).toBeVisible();
		const rows = await home().readTodos();
		const row = (todo) => rows.find((item) => item.title === todo.description);
		expect(row(onApplicant).reference).toBe(applicant.applicant_name);
		expect(row(onJob).reference).toBe(job.job_title);
		void ctx;

		await home().todoButton(onApplicant.description).click();
		// The dialog is titled with the ToDo text, not with its id.
		await expect(
			page.getByRole("dialog").getByRole("heading", { name: onApplicant.description })
		).toBeVisible();
		await expect(
			page.getByRole("dialog").getByRole("button", { name: "Delete" })
		).toBeVisible();
	});

/** A ToDo of more than 140 characters is cut at 140 with an ellipsis and stays inside the card. */
export const todoLong = (ids, role, { home }) =>
	test(`${ids}: A long ToDo is cut with an ellipsis`, async ({ api, hiring }) => {
		const unique = uniqueName("Long ToDo");
		const todo = await hiring.createTodo({
			assignee: role,
			description: `${unique} ${"long text ".repeat(30)}end`,
			day: LONG_AGO,
		});
		expect(todo.description.length).toBeGreaterThan(280);
		const expected = todoTitle(todo.description);
		expect(expected).toHaveLength(140);
		await home().goto();
		const title = home().todos.getByText(expected, { exact: true });
		await expect(title).toBeVisible();
		expect(expected.endsWith("…")).toBe(true);
		const [box, card] = await Promise.all([title.boundingBox(), home().todos.boundingBox()]);
		expect(box.x).toBeGreaterThanOrEqual(card.x);
		expect(box.x + box.width).toBeLessThanOrEqual(card.x + card.width);
		void api;
	});

/** The ToDo dialog opened from a card row, loaded. */
const openTodo = async (home, title) => {
	await home().todoButton(title).click();
	const dialog = home().recordDialog;
	await expect(dialog.getByRole("status", { name: "Loading the ToDo" })).toBeHidden();
	await expect(dialog.getByRole("button", { name: "Save" })).toBeVisible();
	return dialog;
};

/**
 * The ToDo dialog: Priority saves, Delete asks first and Keep it keeps the ToDo, a second Delete removes it.
 * The ToDo has 292 characters, so its row is cut at 140.
 */
export const todoDialogFlow = (ids, role, { home }) =>
	test(`${ids}: ToDo dialog: Save, Delete with Keep it, long text`, async ({ api, hiring }) => {
		const text = `${uniqueName("ToDo dialog")} ${"x".repeat(292 - 30)}`;
		const todo = await hiring.createTodo({ assignee: role, description: text, day: LONG_AGO });
		await home().goto();
		const shown = todoTitle(todo.description);
		expect(shown).toHaveLength(140);
		await expect(home().todoCheckbox(shown)).toBeVisible();
		const dialog = await openTodo(home, shown);
		// The dialog is titled with the ToDo's text (cut at 140), not its id.
		await expect(dialog.getByRole("heading", { name: shown, exact: true })).toBeVisible();
		await dialog.getByRole("combobox", { name: "Priority" }).click();
		await home().page.getByRole("option", { name: "High", exact: true }).click();
		await dialog.getByRole("button", { name: "Save" }).click();
		await expect
			.poll(async () => (await api.getDocument("ToDo", todo.name)).priority)
			.toBe("High");

		await dialog.getByRole("button", { name: "Delete" }).click();
		await expect(dialog.getByText(`Delete ${todo.name}?`)).toBeVisible();
		await dialog.getByRole("button", { name: "Keep it" }).click();
		await expect(dialog.getByText(`Delete ${todo.name}?`)).toBeHidden();
		expect(await api.getDocument("ToDo", todo.name)).not.toBeNull();

		await dialog.getByRole("button", { name: "Delete" }).click();
		await dialog.getByRole("button", { name: "Delete" }).last().click();
		await expect.poll(() => api.getDocument("ToDo", todo.name)).toBeNull();
		await expect(dialog).toBeHidden();
		await expect(home().todoCheckbox(shown)).toBeHidden();
	});

/**
 * Add a ToDo, open it, change the description, the due date and the priority, save, close, tick it done:
 * Desk has every change. Spaces only are refused.
 */
export const todoEditAndDone = (ids, role, { home }) =>
	test(`${ids}: ToDo: add, edit description, due date and priority, mark done`, async ({
		api,
		seed,
	}) => {
		const ctx = await homeContext({ api, role });
		const unique = uniqueName("ToDo edit");
		await home().goto();
		await home().addTodo.click();
		await home().todoText.fill("    ");
		await expect(home().todoSubmit).toBeDisabled();
		await home().todoText.fill(unique);
		await home().todoSubmit.click();
		await expect(home().todoDialog).toBeHidden();
		const todo = await madeByDialog({ seed, api, user: ctx.user, text: unique });
		await sortFirst(api, ctx, todo);
		await home().reload();
		const dialog = await openTodo(home, unique);
		const due = ctx.day(-3);
		await dialog.getByRole("combobox", { name: "Due Date" }).fill(due);
		await dialog.getByRole("combobox", { name: "Due Date" }).press("Enter");
		await dialog.getByRole("combobox", { name: "Priority" }).click();
		await home().page.getByRole("option", { name: "High", exact: true }).click();
		await dialog
			.getByRole("group", { name: /^Description/ })
			.getByRole("textbox")
			.click();
		await home().page.keyboard.press("End");
		await home().page.keyboard.type(" edited");
		await dialog.getByRole("button", { name: "Save" }).click();
		// The due date is kept as a Desk read: the date field's shown format is not checked on screen here.
		await expect.poll(async () => (await api.getDocument("ToDo", todo.name)).date).toBe(due);
		// Two Close buttons: the X in the header and the one in the footer.
		await dialog.getByRole("button", { name: "Close" }).last().click();
		await expect(dialog).toBeHidden();
		// After a reload the dialog shows the saved priority and description.
		await home().reload();
		const reopened = await openTodo(home, `${unique} edited`);
		await expect(reopened.getByRole("combobox", { name: "Priority" })).toContainText("High");
		await expect(
			reopened.getByRole("group", { name: /^Description/ }).getByRole("textbox")
		).toContainText(`${unique} edited`);
		await reopened.getByRole("button", { name: "Close" }).last().click();
		await expect(reopened).toBeHidden();
		await home().todoCheckbox(`${unique} edited`).click();
		await expect(home().todoCheckbox(`${unique} edited`)).toBeHidden();
		await home().reload();
		await expect(home().todoCheckbox(`${unique} edited`)).toBeHidden();
	});

/** Add a ToDo, open it and delete it: it is saved for the user and can be removed. */
export const todoAddAndDelete = (ids, role, { home }) =>
	test(`${ids}: My ToDos: add and delete`, async ({ api, seed }) => {
		const ctx = await homeContext({ api, role });
		const unique = uniqueName("ToDo to delete");
		await home().goto();
		await home().addTodoWith(unique);
		const todo = await madeByDialog({ seed, api, user: ctx.user, text: unique });
		expect(todo.allocated_to).toBe(ctx.user);
		await sortFirst(api, ctx, todo);
		await home().reload();
		const dialog = await openTodo(home, unique);
		await dialog.getByRole("button", { name: "Delete" }).click();
		await dialog.getByRole("button", { name: "Delete" }).last().click();
		await expect.poll(() => api.getDocument("ToDo", todo.name)).toBeNull();
		await expect(home().todoCheckbox(unique)).toBeHidden();
	});

const FAILURE = {
	status: 500,
	contentType: "application/json",
	body: JSON.stringify({
		exc_type: "ValidationError",
		exception: "frappe.exceptions.ValidationError: E2E forced failure",
		_server_messages: JSON.stringify([JSON.stringify({ message: "E2E forced failure" })]),
	}),
};

/** A failed save shows an error toast, keeps the dialog and saves nothing. */
export const todoAddFails = (ids, role, { home }) =>
	test(`${ids}: A failed ToDo save shows an error and saves nothing`, async ({ page, api }) => {
		const ctx = await homeContext({ api, role });
		const unique = uniqueName("ToDo that fails");
		await page.route("**/api/method/frappe.client.insert*", (route) => route.fulfill(FAILURE));
		await home().goto();
		await home().addTodo.click();
		await home().todoText.fill(unique);
		await home().todoSubmit.click();
		await expect(home().shell.toasts.getByText("E2E forced failure")).toBeVisible();
		await expect(home().todoDialog).toBeVisible();
		await expect(home().todoText).toHaveValue(unique);
		await expect(home().todoSubmit).toBeEnabled();
		expect(await api.getDocList("ToDo", mine(ctx.user, unique))).toEqual([]);
	});

/** A failed tick shows an error toast and the ToDo stays open. */
export const todoTickFails = (ids, role, { home }) =>
	test(`${ids}: A failed tick shows an error and keeps the ToDo`, async ({
		page,
		api,
		hiring,
	}) => {
		const todo = await hiring.createTodo({
			assignee: role,
			description: uniqueName("ToDo tick fails"),
			day: LONG_AGO,
		});
		await page.route("**/api/method/frappe.client.set_value*", (route) =>
			route.fulfill(FAILURE)
		);
		await home().goto();
		await home().todoCheckbox(todo.description).click();
		await expect(home().shell.toasts.getByText("E2E forced failure")).toBeVisible();
		await expect(home().todoCheckbox(todo.description)).toBeVisible();
		expect((await api.getDocument("ToDo", todo.name)).status).toBe("Open");
	});

/** Two quick clicks on Add ToDo save one ToDo. */
export const todoDoubleClick = (ids, role, { home }) =>
	test(`${ids}: A double click on Add ToDo saves one ToDo`, async ({ api, seed }) => {
		const ctx = await homeContext({ api, role });
		const unique = uniqueName("ToDo twice");
		await home().goto();
		await home().addTodo.click();
		await home().todoText.fill(unique);
		await home().todoSubmit.dblclick();
		await expect(home().todoDialog).toBeHidden();
		await seed.trackWhere("ToDo", mine(ctx.user, unique));
		await expect
			.poll(async () => (await api.getDocList("ToDo", mine(ctx.user, unique))).length)
			.toBe(1);
	});
