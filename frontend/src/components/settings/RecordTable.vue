<script setup lang="ts">
import { computed, ref } from "vue";
import { Button } from "frappe-ui";
import { shortDate } from "../../data/format";
import LinkCombobox from "../LinkCombobox.vue";
import RecordField from "./RecordField.vue";
import { fetchFrom, WIDE_TYPES, type RecordField as Field } from "../../data/records";

/**
 * The rows of a child table in a record form, like Desk's grid. A Table shows the
 * columns Desk shows in its grid, each as wide as Desk makes it; the chevron of a row
 * opens all of the row's fields below it. A Table MultiSelect is a set of links, shown
 * as chips with a picker to add one (Interview Type's interviewers).
 */
const props = withDefaults(defineProps<{ field: Field; disabled?: boolean }>(), {
	disabled: false,
});
const rows = defineModel<Record<string, unknown>[] | null>({ required: true });

type Column = Field & { in_list_view?: boolean; columns_width?: number | null };

// Desk's grid has 10 units for its columns (12, less the row number and the edit
// button). A column is `columns` units wide, or 2, or 3 for Small Text and 1 for Check.
const GRID_UNITS = 10;
const NUMBER_TYPES = ["Int", "Float", "Currency", "Percent"];
const TEXT_UNITS: Record<string, number> = { "Small Text": 3, Check: 1 };

const columns = computed(() => (props.field.columns ?? []) as Column[]);
const list = computed(() => rows.value ?? []);
const isMultiSelect = computed(() => props.field.fieldtype === "Table MultiSelect");

function unitsOf(column: Column) {
	return column.columns_width || TEXT_UNITS[column.fieldtype] || 2;
}

/** The columns in the grid: every `in_list_view` one, as Desk shows them all, or the
 * first ones that fit when none is marked. */
const gridColumns = computed(() => {
	const marked = columns.value.filter((column) => column.in_list_view);
	if (marked.length) return marked;
	const shown: Column[] = [];
	let units = 0;
	for (const column of columns.value) {
		units += unitsOf(column);
		if (units > GRID_UNITS && shown.length) break;
		shown.push(column);
	}
	return shown;
});
const gridTemplate = computed(() => {
	const tracks = gridColumns.value.map((column) => `minmax(0,${unitsOf(column)}fr)`);
	return `1.5rem ${tracks.join(" ")} ${props.disabled && !hasMore.value ? "" : "3.5rem"}`.trim();
});

const isNumber = (column: Column) => NUMBER_TYPES.includes(column.fieldtype);

/** A row has fields the grid does not show, so its chevron opens them. */
const hasMore = computed(() => columns.value.length > gridColumns.value.length);

// Table MultiSelect: the link column its chips stand for.
const linkColumn = computed(() => columns.value.find((column) => column.fieldtype === "Link"));
const picked = ref<string | null>(null);
function addLink(next: string | null) {
	const column = linkColumn.value?.fieldname;
	if (!next || !column) return;
	if (!list.value.some((row) => row[column] === next))
		rows.value = [...list.value, { [column]: next }];
	picked.value = null;
}

/** The row whose fields show below it, like Desk's open row form. */
const open = ref<number | null>(null);
function toggle(index: number) {
	open.value = open.value === index ? null : index;
}

function addRow() {
	const index = list.value.length;
	rows.value = [
		...list.value,
		Object.fromEntries(columns.value.map((column) => [column.fieldname, null])),
	];
	open.value = index;
}

function display(column: Column, value: unknown): string {
	if (value === null || value === undefined || value === "") return "";
	if (column.fieldtype === "Check") return value ? "Yes" : "No";
	if (column.fieldtype === "Int") return Number(value).toLocaleString();
	if (isNumber(column))
		return Number(value).toLocaleString(undefined, {
			minimumFractionDigits: 2,
			maximumFractionDigits: 2,
		});
	if (column.fieldtype === "Date") return shortDate(String(value));
	return String(value);
}
const canOpen = computed(() => !props.disabled || hasMore.value);
function removeRow(index: number) {
	rows.value = list.value.filter((_row, at) => at !== index);
	if (open.value === index) open.value = null;
	else if (open.value != null && open.value > index) open.value -= 1;
}
function setCell(index: number, fieldname: string, next: unknown) {
	rows.value = list.value.map((row, at) => (at === index ? { ...row, [fieldname]: next } : row));
	fillFetched(index, fieldname, next);
}

/** Desk's fetch: a link that changes fills the row's fields fetched from it. */
async function fillFetched(index: number, fieldname: string, next: unknown) {
	const row = list.value[index];
	const fetched = await fetchFrom(columns.value, fieldname, next, row);
	// Apply only if the row still holds that link: a later pick wins.
	if (!Object.keys(fetched).length || list.value[index]?.[fieldname] !== next) return;
	rows.value = list.value.map((other, at) => (at === index ? { ...other, ...fetched } : other));
}
</script>

<template>
	<div v-if="isMultiSelect && linkColumn" class="flex flex-col gap-2">
		<div v-if="list.length" class="flex flex-wrap gap-1.5">
			<span
				v-for="(row, index) in list"
				:key="String(row[linkColumn.fieldname!])"
				class="inline-flex items-center gap-1 rounded-4 bg-surface-gray-2 py-0.5 pl-2 pr-0.5 text-sm text-ink-gray-8"
			>
				{{ row[linkColumn.fieldname!] }}
				<Button
					v-if="!disabled"
					variant="ghost"
					size="sm"
					icon="lucide-x"
					:aria-label="`Remove ${row[linkColumn.fieldname!]}`"
					@click="removeRow(index)"
				/>
			</span>
		</div>
		<p v-else class="text-sm text-ink-gray-5">None yet.</p>
		<LinkCombobox
			v-if="!disabled"
			:model-value="picked"
			:doctype="String(linkColumn.options ?? '')"
			:placeholder="`Add ${linkColumn.label.toLowerCase()}`"
			class="w-full sm:w-72"
			@update:model-value="addLink"
		/>
	</div>

	<div
		v-else
		role="table"
		:aria-label="field.label"
		class="flex min-w-0 flex-col overflow-hidden rounded-4 border border-outline-gray-2"
		:style="{ '--nh-grid': gridTemplate }"
	>
		<div
			role="row"
			class="grid items-center gap-3 bg-surface-gray-2 px-3 py-2 text-sm text-ink-gray-6 max-sm:hidden sm:[grid-template-columns:var(--nh-grid)]"
		>
			<span role="columnheader" class="text-right">#</span>
			<span
				v-for="column in gridColumns"
				:key="column.fieldname"
				role="columnheader"
				class="truncate"
				:class="isNumber(column) ? 'text-right' : ''"
				:title="column.label"
			>
				{{ column.label }}
				<span v-if="column.reqd && !disabled" class="text-ink-red-5" aria-hidden="true"
					>*</span
				>
			</span>
			<span v-if="canOpen" aria-hidden="true" />
		</div>
		<p v-if="!list.length" class="px-3 py-4 text-center text-sm text-ink-gray-5">
			No rows yet.
		</p>
		<template v-for="(row, index) in list" :key="index">
			<div
				role="row"
				class="grid items-center gap-3 border-t border-outline-gray-1 px-3 py-2 text-base text-ink-gray-8 max-sm:grid-cols-1 sm:[grid-template-columns:var(--nh-grid)]"
				:class="[
					canOpen ? 'cursor-pointer hover:bg-surface-gray-1' : '',
					open === index ? 'bg-surface-gray-1' : '',
				]"
				:tabindex="canOpen ? 0 : undefined"
				:aria-expanded="canOpen ? open === index : undefined"
				@click="canOpen && toggle(index)"
				@keydown.enter.self="canOpen && toggle(index)"
			>
				<span
					role="cell"
					class="text-right text-sm tabular-nums text-ink-gray-5 max-sm:hidden"
				>
					{{ index + 1 }}
				</span>
				<span
					v-for="column in gridColumns"
					:key="column.fieldname"
					role="cell"
					class="min-h-5 min-w-0 truncate"
					:class="isNumber(column) ? 'text-right tabular-nums' : ''"
					:title="display(column, row[column.fieldname!])"
				>
					{{ display(column, row[column.fieldname!]) }}
				</span>
				<span v-if="canOpen" class="flex items-center justify-end gap-0.5">
					<span
						:class="open === index ? 'lucide-chevron-up' : 'lucide-chevron-down'"
						class="size-4 text-ink-gray-5"
						aria-hidden="true"
					/>
					<Button
						v-if="!disabled"
						variant="ghost"
						size="sm"
						icon="lucide-x"
						:aria-label="`Remove row ${index + 1}`"
						@click.stop="removeRow(index)"
					/>
				</span>
			</div>
			<div
				v-if="open === index"
				role="row"
				class="border-t border-outline-gray-1 bg-surface-base p-3"
			>
				<div
					role="cell"
					class="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2"
					:aria-label="`Row ${index + 1}`"
				>
					<div
						v-for="column in columns"
						:key="column.fieldname"
						class="min-w-0"
						:class="WIDE_TYPES.includes(column.fieldtype) ? 'sm:col-span-2' : ''"
					>
						<RecordField
							:model-value="row[column.fieldname!]"
							:field="column"
							:required="column.reqd"
							:disabled="disabled || Boolean(column.read_only)"
							@update:model-value="(next) => setCell(index, column.fieldname!, next)"
						/>
					</div>
				</div>
			</div>
		</template>
		<div v-if="!disabled" class="border-t border-outline-gray-1 px-1.5 py-1.5">
			<Button variant="ghost" icon-left="lucide-plus" label="Add row" @click="addRow" />
		</div>
	</div>
</template>
