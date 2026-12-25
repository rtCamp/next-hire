<script setup lang="ts">
import SortControl from "../../components/SortControl.vue";
import RefreshButton from "../../components/RefreshButton.vue";
import PhoneToolbar from "../../components/PhoneToolbar.vue";
import { useSort } from "../../data/sort";
import { computed, ref, watch, type Ref } from "vue";
import { Breadcrumbs, Button, PageHeader, TabButtons } from "frappe-ui";
import JobMenu from "./components/JobMenu.vue";
import TopMatches from "./components/TopMatches.vue";
import { refreshAll } from "../../data/call";
import AddCandidateMenu from "../../components/candidates/add/AddCandidateMenu.vue";
import BulkEditDialog from "./components/BulkEditDialog.vue";
import BulkScheduleDialog from "./components/BulkScheduleDialog.vue";
import RejectDialog from "../../components/candidates/RejectDialog.vue";
import SelectionBar from "../../components/SelectionBar.vue";
import DeleteDialog from "../../components/DeleteDialog.vue";
import FilterMenu from "../../components/FilterMenu.vue";
import ColumnsMenu from "../../components/ColumnsMenu.vue";
import ExportDialog from "../../components/ExportDialog.vue";
import LayoutMenu from "../../components/LayoutMenu.vue";
import LayoutSaveButtons from "../../components/LayoutSaveButtons.vue";
import { useListLayout } from "../../data/layouts";
import DebouncedInput from "../../components/DebouncedInput.vue";
import CandidatesTable from "../../components/candidates/CandidatesTable.vue";
import CandidateBoard from "../../components/candidates/CandidateBoard.vue";
import {
	CANDIDATE_COLUMNS,
	CANDIDATE_DELETE_NOTE,
	CANDIDATES_LAYOUT,
	forgetCandidateLists,
	MAX_BULK_CANDIDATES,
	SORTS,
	useCandidatesCall,
	type JobOptions,
	type Stages,
} from "../../data/candidates";
import { DocType } from "../../constants";
import { canCreate, canDelete, canExport, canRead, canWrite } from "../../data/boot";
import { plural } from "../../data/format";
import { useQueryState } from "../../data/query";
import { isPhone } from "../../data/screen";
import {
	useFilterConditions,
	useFilterMeta,
	useFilterRows,
	type FilterField,
} from "../../data/filters";
import { showError } from "../../data/notify";

const job = useQueryState("job");
const jobScope = useQueryState<"" | "all">("scope", "", ["", "all"]);
// The Overdue quick filter: candidates past their stage's time limit.
const overdue = useQueryState<"" | "1">("overdue", "", ["", "1"]);
const view = useQueryState("view", "list", ["list", "board"]);
const { sort, order } = useSort(SORTS, "last_activity");

const search = useQueryState("q");
// Saved layouts: the filters, search, sort, view and columns under a name.
const layout = useListLayout(CANDIDATES_LAYOUT);
const layoutMenu = ref<InstanceType<typeof LayoutMenu> | null>(null);

// The quick filters (search, job menu, Overdue) and the Filter menu with every Job
// Applicant field Desk's filter offers, Status included. The job has its own
// parameter (`job`), so the menu leaves that field out.
const meta = useFilterMeta(DocType.JOB_APPLICANT, ["job_title"]);
const { rows: conditions, complete } = useFilterConditions();
// Older links (`?stage=Open`) meant the status: turn them into a Status row, unless
// the link already has one.
const legacyStatus = useQueryState("stage");
if (legacyStatus.value) {
	if (!conditions.value.some((row) => row.field === "status"))
		conditions.value = [
			...conditions.value,
			{ field: "status", operator: "=", value: legacyStatus.value },
		];
	legacyStatus.value = "";
}

const filterRows = useFilterRows(
	{
		q: { value: search, operator: "like" },
		job: { value: job, operator: "=" },
	},
	conditions
);

// The filters every call shares. A board column adds its status.
const params = computed(() => ({
	job: job.value || undefined,
	search: search.value || undefined,
	conditions: complete.value.length ? JSON.stringify(complete.value) : undefined,
	overdue: overdue.value || undefined,
	all_jobs: !job.value && jobScope.value === "all" ? 1 : undefined,
}));
// A "Status is X" row in the Filter menu: the board shows only that column.
const statusFilter = computed(
	() =>
		complete.value.find(([field, operator]) => field === "status" && operator === "=")?.[2] ??
		""
);

const isList = computed(() => view.value === "list");
// True once the list has shown its first rows.
const listLoaded = ref(false);
// The stage counts give the subtitle numbers and the board columns. The board needs
// them at once; the list shows its rows first and counts after.
const stages = useCandidatesCall<Stages>(
	"get_stages",
	() => params.value,
	() => !isList.value || listLoaded.value
);
// From the job menu's own call: the open job count and the jobs it lists.
const jobOptions = ref<JobOptions | null>(null);
// On a phone the job menu waits in the More options dialog, unmounted, so the page
// makes the same call. The menu then finds it cached.
const phoneJobOptions = useCandidatesCall<JobOptions>(
	"get_job_options",
	() => ({ search: undefined, selected: job.value || undefined }),
	() => isPhone.value
);
watch(
	() => phoneJobOptions.data,
	(data) => data && (jobOptions.value = data),
	{ immediate: true }
);

const filterFields = computed<FilterField[]>(() => [
	{
		key: "q",
		label: "Name or email",
		control: "text",
		single: true,
		placeholder: "Type a name or email",
		operators: [{ label: "contains", value: "like" }],
	},
	...(canRead(DocType.JOB_OPENING)
		? ([
				{
					key: "job",
					label: "Job",
					control: "link",
					doctype: DocType.JOB_OPENING,
					valueLabel: (value) =>
						jobOptions.value?.jobs.find((row) => row.name === value)?.title,
					single: true,
					placeholder: "Pick a job",
					operators: [{ label: "is", value: "=" }],
				},
		  ] as FilterField[])
		: []),
	...meta.fields.value,
]);
const listParams = computed(() => ({
	...params.value,
	sort: sort.value,
	order: order.value,
}));

// True while results for the current search, job, filters or sort load: the
// stage counts, or the list rows. The toolbar shows it.
const listBusy = ref(false);
const busy = computed(() => stages.fetching || (isList.value && listBusy.value));

const canAdd = canCreate(DocType.JOB_APPLICANT);
const canMove = canWrite(DocType.JOB_APPLICANT);

const views = [
	{ label: "List", value: "list", iconLeft: "lucide-list" },
	{ label: "Board", value: "board", iconLeft: "lucide-columns-3" },
];

const jobTitle = computed(
	() => jobOptions.value?.jobs.find((row) => row.name === job.value)?.title ?? job.value
);
const title = computed(() => (job.value ? jobTitle.value : "All Candidates"));

/** See all ranked on the Top matches strip: that job's list by match score, with the
 * other filters cleared, since the strip counts the job's active candidates only. */
function seeAllRanked(ranked: string) {
	job.value = ranked;
	search.value = "";
	overdue.value = "";
	conditions.value = [];
	sort.value = "match";
	order.value = "desc";
	view.value = "list";
}
const scope = computed(() => {
	if (job.value) return "One job";
	if (search.value || jobScope.value === "all") return "All jobs";
	const total = jobOptions.value?.total;
	return total == null ? "All open jobs" : `All open jobs · ${plural(total, "role")}`;
});
// Every closed status with candidates, so active and closed add up to the total.
const closedCounts = computed(() =>
	(stages.data?.stages ?? [])
		.filter((row) => row.count && stages.data?.closed.includes(row.status))
		.map((row) => `${row.count} ${row.status.toLowerCase()}`)
		.join(", ")
);

const hasFilters = computed(() => Boolean(search.value || overdue.value || complete.value.length));

/** The list or the board on screen, for Refresh. */
const shown = ref<{ reload: () => Promise<unknown>; names?: () => string[] } | null>(null);
// Export: a dialog for the file type and fields, with the list's filters and sort.
const exportOpen = ref(false);
const exporting = ref(false);
const canExportList = canExport(DocType.JOB_APPLICANT);
const topMatches = ref<{ reload: () => Promise<unknown> } | null>(null);

// Bulk actions on the checked rows of the list.
const selection = ref<string[]>([]);
const editOpen = ref(false);
const scheduleOpen = ref(false);
const rejectOpen = ref(false);
const canSchedule = canWrite(DocType.INTERVIEW);
const canDeleteCandidates = canDelete(DocType.JOB_APPLICANT);
const deleteOpen = ref(false);
function bulk(open: Ref<boolean>) {
	if (selection.value.length > MAX_BULK_CANDIDATES) {
		showError(
			`Pick at most ${MAX_BULK_CANDIDATES} candidates for one bulk action.`,
			"Too many candidates"
		);
		return;
	}
	open.value = true;
}
const bulkActions = computed(() => [
	...(canMove
		? [
				{
					label: "Edit stage or status",
					icon: "lucide-pencil",
					onClick: () => bulk(editOpen),
				},
				{ label: "Reject", icon: "lucide-ban", onClick: () => bulk(rejectOpen) },
		  ]
		: []),
	...(canMove && canSchedule
		? [
				{
					label: "Schedule interviews",
					icon: "lucide-calendar-plus",
					onClick: () => bulk(scheduleOpen),
				},
		  ]
		: []),
	...(canDeleteCandidates
		? [
				{
					label: "Delete",
					icon: "lucide-trash-2",
					theme: "red" as const,
					onClick: () => bulk(deleteOpen),
				},
		  ]
		: []),
]);
const allSelected = computed(() => {
	const names = shown.value?.names?.() ?? [];
	return names.length > 0 && names.every((name) => selection.value.includes(name));
});
function afterBulk() {
	selection.value = [];
	refresh();
}
function afterDelete(_deleted: string[], kept: string[]) {
	selection.value = kept;
	refresh();
}
/** Refresh: the counts per status, the Top matches strip, and the list or board on screen. */
function refresh() {
	forgetCandidateLists();
	return Promise.all([stages.reload(), topMatches.value?.reload(), shown.value?.reload()]);
}
</script>

<template>
	<PageHeader>
		<div class="flex min-w-0 items-center gap-1">
			<Breadcrumbs :items="[{ label: 'Candidates', route: { name: 'Candidates' } }]" />
			<span class="text-ink-gray-4" aria-hidden="true">/</span>
			<LayoutMenu ref="layoutMenu" :layout="layout" />
		</div>
		<div class="flex shrink-0 items-center gap-2">
			<LayoutSaveButtons :layout="layout" @save-new="layoutMenu?.saveNew()" />
			<AddCandidateMenu
				v-if="canAdd"
				:job="job || null"
				:icon-only="isPhone"
				@added="refreshAll()"
			/>
		</div>
	</PageHeader>

	<div class="flex shrink-0 flex-wrap items-end justify-between gap-4 px-5 pb-4 pt-5">
		<div class="flex max-w-full shrink-0 flex-col gap-1">
			<h1 class="max-w-md truncate text-xl font-semibold text-ink-gray-9">{{ title }}</h1>
			<p class="min-h-4.5 text-sm text-ink-gray-5">
				{{ scope }} ·
				<template v-if="stages.data">
					<span class="text-ink-gray-8">{{ stages.data.active }} active</span
					><template v-if="closedCounts">, {{ closedCounts }}</template>
				</template>
				<span
					v-else-if="!stages.error"
					class="inline-block h-3 w-32 rounded-1 bg-surface-gray-2 align-middle motion-safe:animate-pulse"
					aria-label="Loading the candidate counts"
				/>
			</p>
		</div>
		<div class="flex flex-[1_1_40rem] flex-wrap items-center justify-end gap-2 lg:flex-nowrap">
			<PhoneToolbar :active="Boolean(job || overdue || complete.length)">
				<template #start><RefreshButton :refresh="refresh" /></template>
				<DebouncedInput
					v-model="search"
					icon
					:loading="busy && Boolean(search)"
					placeholder="Search candidates"
					class="min-w-30 flex-[0_1_13.75rem]"
				/>
				<template #more>
					<JobMenu
						v-model="job"
						v-model:scope="jobScope"
						@loaded="(options) => (jobOptions = options)"
					/>
					<Button
						:theme="overdue ? 'red' : 'gray'"
						icon-left="lucide-clock"
						:aria-pressed="Boolean(overdue)"
						@click="overdue = overdue ? '' : '1'"
					>
						Overdue
					</Button>
					<FilterMenu v-model="filterRows" :fields="filterFields" :busy="busy" />
					<SortControl v-model:sort="sort" v-model:order="order" :options="SORTS" />
					<ColumnsMenu
						v-if="isList"
						v-model="layout.columnKeys"
						:columns="CANDIDATE_COLUMNS"
						:fixed="CANDIDATES_LAYOUT.fixed"
					/>
					<Button
						v-if="isList && canExportList"
						icon="lucide-share"
						tooltip="Export"
						aria-label="Export"
						:loading="exporting"
						@click="exportOpen = true"
					/>
					<TabButtons v-model="view" :options="views" aria-label="View" />
				</template>
			</PhoneToolbar>
		</div>
	</div>

	<TopMatches ref="topMatches" v-model:job="job" @see-all="seeAllRanked" />

	<CandidatesTable
		v-if="isList"
		ref="shown"
		v-model:busy="listBusy"
		v-model:loaded="listLoaded"
		v-model:selection="selection"
		:selectable="canMove || canDeleteCandidates"
		:column-keys="layout.columnKeys"
		:storage-key="layout.storageKey"
		:params="listParams"
		:empty-title="overdue ? 'No overdue candidates' : 'No candidates'"
		:empty-description="
			hasFilters
				? 'No candidate matches these filters.'
				: 'Applications for open jobs will show here.'
		"
	>
		<SelectionBar
			:count="selection.length"
			noun="candidate"
			:actions="bulkActions"
			:all-selected="allSelected"
			@select-all="selection = shown?.names?.() ?? []"
			@clear="selection = []"
		/>
	</CandidatesTable>

	<CandidateBoard
		v-else
		ref="shown"
		:stages="stages.data?.stages ?? []"
		:params="{ ...params, sort, order }"
		:stage="statusFilter"
		:draggable="canMove"
	/>

	<BulkEditDialog v-model:open="editOpen" :names="selection" @done="afterBulk" />
	<RejectDialog v-model:open="rejectOpen" :names="selection" @done="afterBulk" />
	<DeleteDialog
		v-if="canDeleteCandidates"
		v-model:open="deleteOpen"
		:doctype="DocType.JOB_APPLICANT"
		:names="selection"
		noun="candidate"
		:description="CANDIDATE_DELETE_NOTE"
		@deleted="afterDelete"
	/>
	<BulkScheduleDialog
		v-if="canSchedule"
		v-model:open="scheduleOpen"
		:names="selection"
		@done="afterBulk"
	/>
	<ExportDialog
		v-if="canExportList"
		v-model:open="exportOpen"
		v-model:busy="exporting"
		list="candidates"
		:params="listParams"
		:columns="layout.columnKeys"
	/>
</template>
