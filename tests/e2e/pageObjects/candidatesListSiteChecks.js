import { expect } from "@playwright/test";
import {
	SORTS,
	deskColumns,
	deskHeader,
	deskRows,
	deskSummary,
	footerFor,
	listScope,
	scopedFilters,
	sortDiff,
	stable,
} from "../helpers/candidatesListData";
import { POLL } from "./candidatesListFlows";

// Checks of numbers that cover the whole site, for the @readonly phase: the page against Desk. Other
// tests write to the shared site while a developer runs these, so every check reads Desk before and
// after the page (`stable`) and tries again until Desk held still. ctx is { list, api }.

/** expect.poll with the long timeout these reads need. */
// eslint-disable-next-line playwright/valid-expect
export const poll = (read, options) => expect.poll(read, { ...POLL, ...options });

/** The header (open roles, active, rejected) and the footer equal Desk. */
export async function headerEqualsDesk({ list, api }) {
	await list.goto();
	await poll(() =>
		stable(
			async () => {
				const { total, ...desk } = await deskHeader(api);
				return { scope: true, ...desk, footer: footerFor(total) };
			},
			async () => {
				const header = await list.reloadedHeader();
				return {
					scope: header.scope.startsWith("All open jobs"),
					roles: header.roles,
					active: header.active,
					rejected: header.rejected,
					footer: await list.footerText(),
				};
			}
		)
	).toBe("equal");
}

/** The first `count` rows (page size 100 for more than 20) equal Desk's, newest change first. */
export async function firstRowsEqualDesk({ list, api }, count = 20) {
	await poll(() =>
		stable(
			async () => deskRows(api, { filters: (await listScope(api)).filters, limit: count }),
			async () => {
				await list.goto();
				if (count > 20) {
					await list.pageSizes.getByRole("radio", { name: "100", exact: true }).click();
					// The list reloads at the new size: read it once the footer shows the rows or the full total.
					await expect
						.poll(async () => {
							const [shown, total] = (await list.footerText()).split(" of ");
							return Number(shown) >= count || shown === total;
						})
						.toBe(true);
				}
				return list.readRows(count);
			}
		)
	).toBe("equal");
}

/** The first 10 candidates of every sort, in both directions, equal Desk's. */
export async function sortsEqualDesk({ api }) {
	const scope = await listScope(api);
	for (const sort of SORTS) {
		for (const order of ["asc", "desc"]) {
			await poll(() => sortDiff(api, scope, sort, order), {
				message: `sort ${sort.key} ${order}`,
			}).toBe("equal");
		}
	}
}

/** The board's columns (one per status, Rejected last) and counts equal Desk's. */
export async function boardEqualsDesk({ list, api }) {
	await list.goto({ view: "board" });
	await poll(() =>
		stable(
			() => deskColumns(api),
			async () => {
				await list.page.reload();
				await list.waitForBoard();
				return list.columns();
			}
		)
	).toBe("equal");
}

/** A filter given in the URL: the first rows and the footer total equal Desk's. */
export async function filterEqualsDesk({ list, api }, condition) {
	await poll(
		() =>
			stable(
				async () => deskSummary(api, scopedFilters(await listScope(api), [condition])),
				async () => {
					await list.goto({ filters: JSON.stringify([condition]) });
					return list.summary();
				}
			),
		{ message: condition.join(" ") }
	).toBe("equal");
}

/** A search in the URL (all jobs): the first rows and the footer total equal Desk's for the same name or email LIKE. */
export async function searchEqualsDesk({ list, api }, text, like) {
	const either = [
		["applicant_name", "like", like],
		["email_id", "like", like],
	];
	await poll(
		() =>
			stable(
				() => deskSummary(api, [], { orFilters: either }),
				async () => {
					await list.goto({ q: text });
					return list.summary();
				}
			),
		{ message: `search ${text}` }
	).toBe("equal");
}
