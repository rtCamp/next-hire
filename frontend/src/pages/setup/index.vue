<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { Breadcrumbs, Button, PageHeader, Tooltip } from "frappe-ui";
import DataTable, { type DataTableColumn } from "../../components/DataTable.vue";
import FilterMenu from "../../components/FilterMenu.vue";
import PhoneToolbar from "../../components/PhoneToolbar.vue";
import RefreshButton from "../../components/RefreshButton.vue";
import SortControl from "../../components/SortControl.vue";
import DebouncedInput from "../../components/DebouncedInput.vue";
import TableFooter from "../../components/TableFooter.vue";
import RecordDialog from "../../components/setup/RecordDialog.vue";
import FormSetupDialog from "../../components/evaluation/FormSetupDialog.vue";
import BulkRecordActions from "../../components/setup/BulkRecordActions.vue";
import { canCreate, canDelete, canWrite } from "../../data/boot";
import {
	useFilterConditions,
	useFilterMeta,
	useFilterRows,
	type FilterField,
} from "../../data/filters";
import { useQueryState } from "../../data/query";
import { isPhone } from "../../data/screen";
import { durationLabel, relativeTime, shortDate } from "../../data/format";
import { useListCount, usePageLength, usePagedCall } from "../../data/paged";
import {
	GET_RECORDS,
	GET_RECORDS_COUNT,
	RECORD_SORTS,
	recordRoute,
	type RecordList,
	type RecordListRow,
	type SetupPage,
} from "../../data/setup";
import { useSort } from "../../data/sort";

/**
 * A Setup page: the records of one doctype (the route's `meta.setup`), with
 * a search box, the Filter menu with Desk's fields and operators, Desk's sorts, and a dialog to create and edit one.
 * The page title is the header's breadcrumb only.
 */
const route = useRoute();
const router = useRouter();
const page = computed(() => route.meta.setup as SetupPage);

const search = useQueryState("q");
const meta = useFilterMeta(page.value.doctype);
const { rows: conditions, complete } = useFilterConditions();

const filterRows = useFilterRows({ q: { value: search, operator: "like" } }, conditions);
const filterFields = computed<FilterField[]>(() => [
	{
		key: "q",
		label: "Name",
		control: "text",
		single: true,
		placeholder: "Type a name",
		operators: [{ label: "Like", value: "like" }],
	},
	...meta.fields.value,
]);
const { sort, order } = useSort(RECORD_SORTS, "modified");

const pageLength = usePageLength();
const filters = () => ({
	doctype: page.value.doctype,
	search: search.value || undefined,
	conditions: complete.value.length ? JSON.stringify(complete.value) : undefined,
});
const records = usePagedCall<RecordList>(
	GET_RECORDS,
	() => ({ ...filters(), sort: sort.value, order: order.value }),
	pageLength
);
const count = useListCount(GET_RECORDS_COUNT, filters, () => records.hasMore && !records.fetching);
function refresh() {
	return Promise.all([records.reload(), count.reload()]);
}

const selectable = computed(() => canDelete(page.value.doctype));
const selection = ref<string[]>([]);
const loadedNames = computed(() => (records.data?.rows ?? []).map((row) => row.name));
watch(
	() => JSON.stringify([filters(), sort.value, order.value]),
	() => (selection.value = [])
);

const columns = computed<DataTableColumn[]>(() => [
	{ key: "name", label: "Name", width: "minmax(12rem,1.6fr)" },
	...(records.data?.columns ?? []).map((column) => ({
		key: column.fieldname,
		label: column.label,
		width: "minmax(8rem,1fr)",
		align: ["Int", "Float", "Currency", "Percent"].includes(column.fieldtype)
			? ("right" as const)
			: undefined,
	})),
	{ key: "modified", label: "Last updated", width: "8rem" },
	...(hasFormColumn.value
		? [{ key: "evaluation_form", label: "Evaluation form", width: "11rem" }]
		: []),
]);

// Interview Types: set up a type's evaluation form here, before any interview exists.
const hasFormColumn = computed(
	() => Boolean(page.value.evaluationForm) && canWrite(page.value.doctype)
);
const formType = ref<string | null>(null);
const formOpen = ref(false);
function setUpForm(name: string) {
	formType.value = name;
	formOpen.value = true;
}
const fieldtypes = computed(
	() =>
		new Map(
			(records.data?.columns ?? []).map((column) => [column.fieldname, column.fieldtype])
		)
);
function cell(row: RecordListRow, fieldname: string): string {
	const value = row[fieldname];
	if (value == null || value === "") return "—";
	const fieldtype = fieldtypes.value.get(fieldname);
	if (fieldtype === "Check") return value ? "Yes" : "No";
	if (fieldtype === "Date" || fieldtype === "Datetime") return shortDate(String(value));
	if (fieldtype === "Duration") return durationLabel(Number(value));
	return String(value);
}

// A row opens its record in the dialog. `?open=<name>` opens it from a link, and
// leaves the URL once the dialog is open.
const canCreateRecord = computed(() => canCreate(page.value.doctype));
const dialogOpen = ref(false);
const openName = ref<string | null>(null);
function show(name: string | null) {
	openName.value = name;
	dialogOpen.value = true;
}
watch(
	() => route.query.open,
	(value) => {
		if (!value) return;
		show(String(value));
		const query = { ...route.query };
		delete query.open;
		router.replace({ query });
	},
	{ immediate: true }
);
// The row's link keeps the page's search, filters and sort, so opening a record (and
// closing it) leaves the list as it was.
function rowRoute(row: RecordListRow) {
	const target = recordRoute(page.value.name, row.name);
	return { ...target, query: { ...route.query, ...target.query } };
}
</script>

<template>
	<PageHeader>
		<Breadcrumbs :items="[{ label: page.section }]" />
		<Tooltip v-if="canCreateRecord && isPhone" :text="`New ${page.doctype}`">
			<Button
				variant="solid"
				icon="lucide-plus"
				:aria-label="`New ${page.doctype}`"
				class="shrink-0"
				@click="show(null)"
			/>
		</Tooltip>
		<Button
			v-else-if="canCreateRecord"
			variant="solid"
			icon-left="lucide-plus"
			:label="`New ${page.doctype}`"
			class="shrink-0"
			@click="show(null)"
		/>
	</PageHeader>

	<div class="flex shrink-0 flex-wrap items-center justify-between gap-2 px-5 pb-3 pt-4">
		<h1 class="truncate text-xl font-semibold text-ink-gray-9">{{ page.doctype }}</h1>
		<div class="flex flex-wrap items-center justify-end gap-2 max-sm:w-full">
			<PhoneToolbar :active="complete.length > 0">
				<template #start>
					<RefreshButton :refresh="refresh" />
				</template>
				<DebouncedInput
					v-model="search"
					icon
					:loading="records.fetching && Boolean(search)"
					:placeholder="`Search ${page.doctype}`"
					class="w-56"
				/>
				<template #more>
					<FilterMenu
						v-model="filterRows"
						:fields="filterFields"
						:busy="records.fetching"
					/>
					<SortControl
						v-model:sort="sort"
						v-model:order="order"
						:options="RECORD_SORTS"
					/>
				</template>
			</PhoneToolbar>
		</div>
	</div>

	<div class="relative flex min-h-0 flex-1 flex-col px-5">
		<DataTable
			v-model:selection="selection"
			:selectable="selectable"
			:columns="columns"
			:rows="records.data?.rows ?? []"
			:row-route="rowRoute"
			:row-label="(row: RecordListRow) => row.title || row.name"
			:storage-key="`setup-${page.path}`"
			:loading="records.pending"
			:refreshing="records.refreshing"
			:error="records.error?.message"
			:empty-title="`No ${page.doctype} found`"
			:empty-description="
				search || complete.length
					? `No ${page.doctype} matches these filters.`
					: `Records you add will show here.`
			"
		>
			<template #cell="{ column, row }">
				<span v-if="column.key === 'name'" class="flex min-w-0 flex-col gap-0.5">
					<span class="truncate font-medium text-ink-gray-9">{{
						row.title || row.name
					}}</span>
					<span
						v-if="row.title && row.title !== row.name"
						class="truncate text-xs text-ink-gray-5"
					>
						{{ row.name }}
					</span>
				</span>
				<span v-else-if="column.key === 'modified'" class="whitespace-nowrap">
					{{ relativeTime(row.modified) }}
				</span>
				<Button
					v-else-if="column.key === 'evaluation_form'"
					class="relative z-[1]"
					size="sm"
					icon-left="lucide-clipboard-list"
					:aria-label="`Evaluation form for ${row.title || row.name}`"
					@click.stop="setUpForm(row.name)"
				>
					Evaluation form
				</Button>
				<span v-else class="truncate">{{ cell(row, column.key) }}</span>
			</template>
		</DataTable>
		<BulkRecordActions
			v-if="selectable"
			v-model="selection"
			:doctype="page.doctype"
			:all-selected="selection.length === loadedNames.length"
			@select-all="selection = [...loadedNames]"
			@done="refresh"
		/>
	</div>

	<TableFooter
		v-if="records.data?.rows.length"
		v-model="pageLength"
		:row-count="records.data.rows.length"
		:has-more="records.hasMore"
		:count="count.count"
		:count-more="count.more"
		:count-loading="count.loading"
		:loading="records.loadingMore"
		:busy="records.busy"
		@load-more="records.loadMore"
		@count-all="count.countAll"
	/>

	<FormSetupDialog v-if="hasFormColumn" v-model:open="formOpen" :interview-type="formType" />
	<RecordDialog
		v-model:open="dialogOpen"
		:doctype="page.doctype"
		:label="page.doctype"
		:name="openName"
		:description="page.description"
	/>
</template>
