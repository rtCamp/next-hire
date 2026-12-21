<script setup lang="ts">
import { computed, ref } from "vue";
import { useRouter } from "vue-router";
import { Breadcrumbs, Button, Combobox, PageHeader, TabButtons } from "frappe-ui";
import { NumberCard } from "frappe-ui/charts";
import DebouncedInput from "../../components/DebouncedInput.vue";
import LinkMultiSelect from "../../components/LinkMultiSelect.vue";
import FilterMenu from "../../components/FilterMenu.vue";
import SortControl from "../../components/SortControl.vue";
import PhoneToolbar from "../../components/PhoneToolbar.vue";
import RefreshButton from "../../components/RefreshButton.vue";
import ColumnsMenu from "../../components/ColumnsMenu.vue";
import ExportDialog from "../../components/ExportDialog.vue";
import LayoutMenu from "../../components/LayoutMenu.vue";
import LayoutSaveButtons from "../../components/LayoutSaveButtons.vue";
import SelectionBar from "../../components/SelectionBar.vue";
import DeleteDialog from "../../components/DeleteDialog.vue";
import OfferFormDialog from "../../components/offers/OfferFormDialog.vue";
import { canCreate, canDelete, canExport } from "../../data/boot";
import { useListLayout } from "../../data/layouts";
import OffersBoard from "./components/OffersBoard.vue";
import OffersList from "./components/OffersList.vue";
import { DocType, LinkDocType } from "../../constants";
import { useCachedCall } from "../../data/call";
import { plural } from "../../data/format";
import {
	useFilterConditions,
	useFilterMeta,
	useFilterRows,
	type FilterField,
} from "../../data/filters";
import { useQueryJson, useQueryState } from "../../data/query";
import { useSort } from "../../data/sort";
import { THEME_DOTS } from "../../data/status";
import {
	APPROVAL_KEYS,
	APPROVAL_OPTIONS,
	COLUMN_BY_KEY,
	COLUMN_KEYS,
	GET_OFFERS_SUMMARY,
	OFFER_COLUMNS,
	OFFER_SORTS,
	OFFER_TABLE_COLUMNS,
	OFFERS_LAYOUT,
	type OfferColumnKey,
	type OffersSummary,
} from "./utils/api";

const router = useRouter();

const layout = useListLayout(OFFERS_LAYOUT);
const layoutMenu = ref<InstanceType<typeof LayoutMenu> | null>(null);
const columns = computed(() => {
	const byKey = new Map(OFFER_TABLE_COLUMNS.map((item) => [item.key, item]));
	return layout.columnKeys.flatMap((key) => byKey.get(key) ?? []);
});

const canCreateOffer = canCreate(DocType.JOB_OFFER);
const newOfferOpen = ref(false);
function openOffer(offer: string) {
	router.push({ name: "Offer", params: { name: offer } });
}

const canExportList = canExport(DocType.JOB_OFFER);
const exportOpen = ref(false);
const exporting = ref(false);

const canDeleteOffers = canDelete(DocType.JOB_OFFER);
const selection = ref<string[]>([]);
const deleteOpen = ref(false);
const bulkActions = [
	{
		label: "Delete",
		icon: "lucide-trash-2",
		theme: "red" as const,
		onClick: () => (deleteOpen.value = true),
	},
];
const allSelected = computed(() => {
	const names = list.value?.names() ?? [];
	return names.length > 0 && names.every((offer) => selection.value.includes(offer));
});
function afterDelete(_deleted: string[], kept: string[]) {
	selection.value = kept;
	refresh();
}

const VIEWS = ["list", "board"] as const;
const VIEW_OPTIONS = [
	{ label: "List", value: "list", iconLeft: "lucide-list" },
	{ label: "Board", value: "board", iconLeft: "lucide-columns-3" },
];

const view = useQueryState<typeof VIEWS[number]>("view", "list", VIEWS);
const column = useQueryState<OfferColumnKey | "">("status", "", ["", ...COLUMN_KEYS]);
// The board shows every column, so the status filter applies to the list only.
const listColumn = computed(() => (view.value === "board" ? "" : column.value));
const approvalStatus = useQueryState("approval", "", APPROVAL_KEYS);
const search = useQueryState("q");
const isNames = (value: unknown): value is string[] =>
	Array.isArray(value) && value.every((item) => typeof item === "string");
const departments = useQueryJson<string[]>("department", [], isNames);
const designations = useQueryJson<string[]>("designation", [], isNames);
const { sort, order } = useSort(OFFER_SORTS, "last_updated");

const meta = useFilterMeta(DocType.JOB_OFFER, ["custom_nh_approval_chain"]);
const { rows: conditions, complete } = useFilterConditions();
const filterRows = useFilterRows({ q: { value: search, operator: "like" } }, conditions);
const filterFields = computed<FilterField[]>(() => [
	{
		key: "q",
		label: "Applicant name",
		control: "text",
		single: true,
		placeholder: "Type a name",
		operators: [{ label: "Like", value: "like" }],
	},
	...meta.fields.value,
]);

const statusOptions = computed(() => [
	{ value: "", label: "All statuses" },
	...OFFER_COLUMNS.map((item) => ({ value: item.key, label: item.label })),
]);

const filters = () => ({
	search: search.value || undefined,
	department: departments.value.length ? JSON.stringify(departments.value) : undefined,
	designation: designations.value.length ? JSON.stringify(designations.value) : undefined,
	approval_status: approvalStatus.value || undefined,
	conditions: complete.value.length ? JSON.stringify(complete.value) : undefined,
});
const listFilters = () => ({ ...filters(), column: column.value || undefined });
const boardParams = computed(() => ({ ...filters(), sort: sort.value, order: order.value }));

const summary = useCachedCall<OffersSummary>(GET_OFFERS_SUMMARY, filters);
const listParams = computed(() => ({ ...listFilters(), sort: sort.value, order: order.value }));

const board = ref<InstanceType<typeof OffersBoard> | null>(null);
const list = ref<InstanceType<typeof OffersList> | null>(null);
function refresh() {
	return Promise.all([
		summary.reload(),
		view.value === "board" ? board.value?.reload() : list.value?.reload(),
	]);
}

const hasFilters = computed(() =>
	Boolean(
		search.value ||
			departments.value.length ||
			designations.value.length ||
			approvalStatus.value ||
			column.value ||
			complete.value.length
	)
);

const tiles = computed(() => {
	const s = summary.data;
	if (!s) return [];
	const rate = s.answered ? Math.round((s.accepted / s.answered) * 100) : null;
	return [
		...(s.approval_enabled
			? [
					{
						key: "approval",
						label: "Waiting for approval",
						value: s.waiting_approval,
						caption: s.waiting_for_me
							? `${s.waiting_for_me} waiting for you`
							: "None waiting for you",
					},
			  ]
			: []),
		{ key: "ready", label: "Ready to send", value: s.ready, caption: "Approved, not sent" },
		{
			key: "awaiting",
			label: "Awaiting response",
			value: s.columns.awaiting,
			caption: "Sent to the candidate",
		},
		{
			key: "rate",
			label: "Acceptance rate",
			value: rate == null ? "—" : `${rate}%`,
			caption: `Last ${s.acceptance_days} days · ${s.accepted} of ${plural(
				s.answered,
				"answer"
			)}`,
		},
	];
});
</script>

<template>
	<PageHeader>
		<div class="flex min-w-0 items-center gap-1">
			<Breadcrumbs :items="[{ label: 'Offers', route: { name: 'Offers' } }]" />
			<span class="text-ink-gray-4" aria-hidden="true">/</span>
			<LayoutMenu ref="layoutMenu" :layout="layout" />
		</div>
		<div class="flex shrink-0 items-center gap-2">
			<LayoutSaveButtons :layout="layout" @save-new="layoutMenu?.saveNew()" />
			<Button
				v-if="canCreateOffer"
				variant="solid"
				icon-left="lucide-plus"
				label="New offer"
				@click="newOfferOpen = true"
			/>
		</div>
	</PageHeader>

	<div class="flex shrink-0 flex-wrap items-end justify-between gap-4 px-5 pb-4 pt-5">
		<div class="flex max-w-full shrink-0 flex-col gap-1">
			<h1 class="max-w-md truncate text-xl font-semibold text-ink-gray-9">
				{{ listColumn ? `${COLUMN_BY_KEY[listColumn].label} offers` : "All offers" }}
			</h1>
		</div>
		<div class="flex flex-[1_1_40rem] flex-wrap items-center justify-end gap-2 lg:flex-nowrap">
			<PhoneToolbar
				:active="
					Boolean(
						departments.length ||
							designations.length ||
							approvalStatus ||
							listColumn ||
							complete.length
					)
				"
			>
				<template #start>
					<RefreshButton :refresh="refresh" />
				</template>
				<DebouncedInput
					v-model="search"
					icon
					:loading="summary.fetching && Boolean(search)"
					placeholder="Search candidates"
					class="min-w-30 flex-[0_1_13.75rem]"
				/>
				<template #more>
					<div class="w-44 shrink-0">
						<LinkMultiSelect
							v-model="departments"
							:doctype="LinkDocType.DEPARTMENT"
							placeholder="All departments"
						/>
					</div>
					<div class="w-44 shrink-0">
						<LinkMultiSelect
							v-model="designations"
							:doctype="LinkDocType.DESIGNATION"
							placeholder="All designations"
						/>
					</div>
					<Combobox
						v-if="view === 'list'"
						v-model="column"
						:options="statusOptions"
						trigger="button"
						hide-search
						class="w-44 shrink-0"
						aria-label="Status"
					>
						<template #prefix>
							<span
								class="size-1.5 rounded-full"
								:class="
									column
										? THEME_DOTS[COLUMN_BY_KEY[column].theme]
										: 'bg-surface-gray-10'
								"
								aria-hidden="true"
							/>
						</template>
					</Combobox>
					<Combobox
						v-if="summary.data?.approval_enabled || approvalStatus"
						v-model="approvalStatus"
						:options="APPROVAL_OPTIONS"
						trigger="button"
						hide-search
						class="w-48 shrink-0"
						aria-label="Approval"
					/>
					<FilterMenu
						v-model="filterRows"
						:fields="filterFields"
						:busy="summary.fetching"
					/>
					<SortControl
						v-model:sort="sort"
						v-model:order="order"
						:options="OFFER_SORTS"
					/>
					<ColumnsMenu
						v-if="view === 'list'"
						v-model="layout.columnKeys"
						:columns="OFFER_TABLE_COLUMNS"
						:fixed="OFFERS_LAYOUT.fixed"
					/>
					<Button
						v-if="view === 'list' && canExportList"
						icon="lucide-share"
						tooltip="Export"
						aria-label="Export"
						:loading="exporting"
						@click="exportOpen = true"
					/>
					<TabButtons v-model="view" :options="VIEW_OPTIONS" aria-label="View" />
				</template>
			</PhoneToolbar>
		</div>
	</div>

	<div
		class="grid shrink-0 grid-cols-[repeat(auto-fit,minmax(12rem,1fr))] gap-4 px-5 pb-4 max-sm:grid-cols-2 max-sm:gap-2"
	>
		<template v-if="summary.data">
			<NumberCard
				v-for="tile in tiles"
				:key="tile.key"
				:title="tile.label"
				:value="tile.value"
				:delta-caption="tile.caption"
			/>
		</template>
		<template v-else>
			<div
				v-for="i in 4"
				:key="i"
				class="h-24 rounded-4 bg-surface-gray-2 motion-safe:animate-pulse"
			/>
		</template>
	</div>

	<OffersBoard
		v-if="view === 'board'"
		ref="board"
		:params="boardParams"
		:counts="summary.data?.columns ?? null"
	/>

	<template v-else>
		<OffersList
			ref="list"
			v-model:selection="selection"
			:params="listParams"
			:count-params="listFilters()"
			:has-filters="hasFilters"
			:columns="columns"
			:storage-key="layout.storageKey"
			:selectable="canDeleteOffers"
		/>
		<SelectionBar
			:count="selection.length"
			noun="offer"
			:actions="bulkActions"
			:all-selected="allSelected"
			@select-all="selection = list?.names() ?? []"
			@clear="selection = []"
		/>
		<DeleteDialog
			v-if="canDeleteOffers"
			v-model:open="deleteOpen"
			:doctype="DocType.JOB_OFFER"
			:names="selection"
			noun="offer"
			description="Only draft offers can be deleted; withdraw a sent offer instead."
			@deleted="afterDelete"
		/>
	</template>

	<OfferFormDialog
		v-if="canCreateOffer"
		v-model:open="newOfferOpen"
		:name="null"
		@saved="openOffer"
	/>
	<ExportDialog
		v-if="canExportList"
		v-model:open="exportOpen"
		v-model:busy="exporting"
		list="offers"
		:params="{ ...listFilters(), sort, order }"
		:columns="layout.columnKeys"
	/>
</template>
