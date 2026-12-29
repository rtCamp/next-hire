<script setup lang="ts">
import SortControl from "../../components/SortControl.vue";
import { useSort, type SortOption } from "../../data/sort";
import { computed, ref, watch } from "vue";
import { useRouter } from "vue-router";
import {
	Badge,
	Breadcrumbs,
	Button,
	Combobox,
	Dropdown,
	PageHeader,
	toast,
	Tooltip,
} from "frappe-ui";
import TableFooter from "../../components/TableFooter.vue";
import DataTable, { type DataTableColumn } from "../../components/DataTable.vue";
import StatusBar from "./components/StatusBar.vue";
import { DAYS_OPEN_ALERT, DAYS_OPEN_WARNING, statusColor } from "./utils/statuses";
import { DocType, JobState, LinkDocType, type JobStateName } from "../../constants";
import { canCreate, canDelete, canExport, canWrite } from "../../data/boot";
import { deskUrl } from "../../data/desk";
import { useJobFormDialog } from "../../data/jobForm";
import { plural, relativeTime } from "../../data/format";
import {
	JOB_COLUMNS,
	jobMeta,
	JOBS_LAYOUT,
	JOB_DELETE_NOTE,
	jobRoute,
	canMove,
	setJobsState,
	useJobsCall,
	type CandidateTotals,
	type JobDates,
	type JobRow,
	type Jobs,
	type JobsSummary,
	type TeamMember,
} from "../../data/jobs";
import { JOB_PRIORITIES, JOB_STATES } from "../../data/status";
import { useListCount, usePageLength, usePagedCall } from "../../data/paged";
import {
	useFilterConditions,
	useFilterMeta,
	useFilterRows,
	type FilterField,
} from "../../data/filters";
import { useQueryJson, useQueryState } from "../../data/query";
import { isPhone } from "../../data/screen";
import DebouncedInput from "../../components/DebouncedInput.vue";
import LinkMultiSelect from "../../components/LinkMultiSelect.vue";
import FilterMenu from "../../components/FilterMenu.vue";
import SelectionBar from "../../components/SelectionBar.vue";
import DeleteDialog from "../../components/DeleteDialog.vue";
import AvatarStack from "../../components/AvatarStack.vue";
import JobTypeBadge from "../../components/jobs/JobTypeBadge.vue";
import PhoneToolbar from "../../components/PhoneToolbar.vue";
import RefreshButton from "../../components/RefreshButton.vue";
import ColumnsMenu from "../../components/ColumnsMenu.vue";
import ExportDialog from "../../components/ExportDialog.vue";
import LayoutMenu from "../../components/LayoutMenu.vue";
import LayoutSaveButtons from "../../components/LayoutSaveButtons.vue";
import { useListLayout } from "../../data/layouts";

const ACTIONS_COLUMN: DataTableColumn = {
	key: "actions",
	label: "",
	width: "3rem",
	align: "right",
};

// Sort fields with the Desk field labels.
const SORTS: SortOption[] = [
	{ value: "days_open", label: "Days Open", order: "desc" },
	{ value: "newest", label: "Posted On", order: "desc" },
	{ value: "title", label: "Job Title", order: "asc" },
	{ value: "openings", label: "Vacancies", order: "desc" },
	{ value: "priority", label: "Priority", order: "desc" },
	{ value: "last_updated", label: "Last Updated On", order: "desc" },
];

type Tab = "all" | typeof JobState[keyof typeof JobState];
const DOTS: Record<Tab, string> = {
	all: "bg-surface-gray-10",
	[JobState.OPEN]: "bg-surface-green-7",
	[JobState.CLOSED]: "bg-surface-gray-9",
	[JobState.DRAFT]: "bg-surface-amber-6",
	[JobState.APPROVED]: "bg-surface-blue-6",
};

const router = useRouter();

const { sort, order } = useSort(SORTS, "last_updated");

// Saved layouts: the filters, search, sort and columns under a name.
const layout = useListLayout(JOBS_LAYOUT);
const layoutMenu = ref<InstanceType<typeof LayoutMenu> | null>(null);
const columns = computed(() => {
	const byKey = new Map(JOB_COLUMNS.map((column) => [column.key, column]));
	return [...layout.columnKeys.flatMap((key) => byKey.get(key) ?? []), ACTIONS_COLUMN];
});

// The quick filters: the status menu, search, and departments and designations (each
// a multi-select, 5 at first, the rest found by search; lists in the URL). The Filter
// menu has every Job Opening field Desk's filter offers, as `conditions` in the URL
// (`filters`); search shows as its row too.
const tab = useQueryState<Tab>("state", "all", ["all", ...Object.values(JobState)]);
const search = useQueryState("q");
const isNames = (value: unknown): value is string[] =>
	Array.isArray(value) && value.every((item) => typeof item === "string");
const departments = useQueryJson<string[]>("department", [], isNames);
const designations = useQueryJson<string[]>("designation", [], isNames);
const meta = useFilterMeta(DocType.JOB_OPENING, []);
const { rows: conditions, complete } = useFilterConditions();
const filterRows = useFilterRows(
	{
		q: { value: search, operator: "like" },
	},
	conditions
);
const filterFields = computed<FilterField[]>(() => [
	{
		key: "q",
		label: "Job title",
		control: "text",
		single: true,
		placeholder: "Type a job title",
		operators: [{ label: "Like", value: "like" }],
	},
	...meta.fields.value,
]);

const APPROVAL_TABS: Tab[] = [JobState.DRAFT, JobState.APPROVED];
const tabs = computed(() =>
	(["all", ...APPROVAL_TABS, JobState.OPEN, JobState.CLOSED] as Tab[])
		.filter(
			(value) =>
				!APPROVAL_TABS.includes(value) ||
				summary.data?.approval ||
				Boolean(summary.data?.tabs[value as keyof JobsSummary["tabs"]]) ||
				tab.value === value
		)
		.map((value) => ({
			value,
			label: value === "all" ? "All jobs" : JOB_STATES[value].label,
		}))
);
// The board's title, which follows the status menu: All jobs, Open jobs, Closed jobs.
const pageTitle = computed(() =>
	tab.value === "all" ? "All jobs" : `${JOB_STATES[tab.value].label} jobs`
);
const hasFilters = computed(() =>
	Boolean(
		search.value ||
			departments.value.length ||
			designations.value.length ||
			tab.value !== "all" ||
			complete.value.length
	)
);

const pageLength = usePageLength();

const listFilters = () => ({
	state: tab.value === "all" ? undefined : tab.value,
	search: search.value || undefined,
	department: departments.value.length ? JSON.stringify(departments.value) : undefined,
	designation: designations.value.length ? JSON.stringify(designations.value) : undefined,
	conditions: complete.value.length ? JSON.stringify(complete.value) : undefined,
});
const summary = useJobsCall<JobsSummary>("get_summary");
const jobs = usePagedCall<Jobs>(
	"next_hire.api.jobs.get_jobs",
	() => ({ ...listFilters(), sort: sort.value, order: order.value }),
	pageLength
);
const jobsCount = useListCount(
	"next_hire.api.jobs.get_jobs_count",
	listFilters,
	() => jobs.hasMore && !jobs.fetching
);
// Counting candidates is the slow part of the subtitle: it waits for the jobs list.
const totals = useJobsCall<CandidateTotals>(
	"get_candidate_totals",
	() => ({}),
	() => jobs.data != null
);

// Export: a dialog for the file type and fields, with the list's filters and sort.
const exportOpen = ref(false);
const exporting = ref(false);
const canExportList = canExport(DocType.JOB_OPENING);

function teamLabel(team: TeamMember[]): string {
	return team.length
		? team.map((member) => `${member.full_name} (${member.role})`).join(", ")
		: "No hiring team";
}

/** Refresh: the rows, their count and the totals above the list. */
function refresh() {
	return Promise.all([jobs.reload(), jobsCount.reload(), summary.reload(), totals.reload()]);
}

const canCreateJob = canCreate(DocType.JOB_OPENING);
const {
	open: jobFormOpen,
	loaded: jobFormLoaded,
	component: JobFormDialog,
	show: createJob,
} = useJobFormDialog();
const canEditJobs = canWrite(DocType.JOB_OPENING);

// Checked rows, for the bulk Open and Close actions. A new list clears them.
const selection = ref<string[]>([]);
const bulkState = ref<JobStateName | null>(null);
watch(
	() => [
		tab.value,
		search.value,
		JSON.stringify(departments.value),
		JSON.stringify(designations.value),
		JSON.stringify(complete.value),
		sort.value,
		order.value,
	],
	() => (selection.value = [])
);

const canDeleteJobs = canDelete(DocType.JOB_OPENING);
const deleteOpen = ref(false);
const approvalOn = computed(() => Boolean(summary.data?.approval));

function movable(state: JobStateName) {
	return (jobs.data?.rows ?? [])
		.filter((job) => selection.value.includes(job.name))
		.filter((job) => canMove(job.state, state, approvalOn.value))
		.map((job) => job.name);
}
const bulkActions = computed(() => [
	...(canEditJobs && movable(JobState.CLOSED).length
		? [
				{
					label: "Close",
					icon: "lucide-circle-stop",
					onClick: () => bulkSet(JobState.CLOSED),
				},
		  ]
		: []),
	...(canEditJobs && movable(JobState.OPEN).length
		? [
				{
					label: approvalOn.value ? "Reopen" : "Open",
					icon: "lucide-circle-play",
					onClick: () => bulkSet(JobState.OPEN),
				},
		  ]
		: []),
	...(canDeleteJobs
		? [
				{
					label: "Delete",
					icon: "lucide-trash-2",
					theme: "red" as const,
					onClick: () => (deleteOpen.value = true),
				},
		  ]
		: []),
]);
const jobTitles = computed(() =>
	Object.fromEntries((jobs.data?.rows ?? []).map((job) => [job.name, job.title]))
);
function afterDelete(_deleted: string[], kept: string[]) {
	selection.value = kept;
	reloadJobs();
}
const allSelected = computed(() => {
	const rows = jobs.data?.rows ?? [];
	return rows.length > 0 && rows.every((job) => selection.value.includes(job.name));
});

async function bulkSet(state: JobStateName) {
	bulkState.value = state;
	try {
		const { changed, dates } = await setJobsState(movable(state), state);
		if (changed.length) {
			const done =
				state === JobState.CLOSED
					? "closed"
					: approvalOn.value
					? "reopened as Draft"
					: "opened";
			toast.success(`${plural(changed.length, "job")} ${done}`, {
				action: { label: "Undo", onClick: () => undoState(changed, state, dates) },
			});
			selection.value = selection.value.filter((name) => !changed.includes(name));
			reloadJobs();
		}
	} finally {
		bulkState.value = null;
	}
}

/** Puts the jobs of a bulk Open or Close back in the state they had. */
async function undoState(names: string[], state: JobStateName, dates: JobDates) {
	const { changed } = await setJobsState(
		names,
		state === JobState.OPEN ? JobState.CLOSED : JobState.OPEN,
		dates
	);
	if (changed.length) toast.success("Undone");
	reloadJobs();
}

function reloadJobs() {
	jobs.reload();
	jobsCount.reload();
	summary.reload();
	totals.reload();
}

const subtitle = computed(() => {
	const t = totals.data;
	const parts = [];
	if (t?.filled != null) parts.push(`${t.filled} filled`);
	if (t?.active != null) parts.push(plural(t.active, "active candidate"));
	return parts;
});

function daysTone(job: JobRow): string {
	if (job.state === JobState.CLOSED) return "text-ink-gray-6";
	if (job.days_open >= DAYS_OPEN_ALERT) return "font-medium text-ink-red-7";
	if (job.days_open >= DAYS_OPEN_WARNING) return "font-medium text-ink-amber-8";
	return "text-ink-gray-7";
}

function rowRoute(job: JobRow) {
	return jobRoute(job.name);
}

// The status bar and the avatars sit above the row's link for their hover cards, so a
// click on them opens the job here; Ctrl or Cmd opens it in a new tab, as the link does.
function openJob(event: MouseEvent, job: JobRow) {
	if (event.metaKey || event.ctrlKey)
		window.open(router.resolve(rowRoute(job)).href, "_blank", "noopener");
	else router.push(rowRoute(job));
}

function candidatesRoute(job: JobRow) {
	return { name: "Candidates", query: { job: job.name } };
}

function actions(job: JobRow) {
	return [
		{
			label: "View candidates",
			icon: "lucide-users",
			onClick: () => router.push(candidatesRoute(job)),
		},
		{
			label: "Open in Desk",
			icon: "lucide-external-link",
			onClick: () => window.open(deskUrl(DocType.JOB_OPENING, job.name), "_blank"),
		},
	];
}
</script>

<template>
	<PageHeader>
		<div class="flex min-w-0 items-center gap-1">
			<Breadcrumbs :items="[{ label: 'Jobs', route: { name: 'Jobs' } }]" />
			<span class="text-ink-gray-4" aria-hidden="true">/</span>
			<LayoutMenu ref="layoutMenu" :layout="layout" />
		</div>
		<div class="flex shrink-0 items-center gap-2">
			<LayoutSaveButtons :layout="layout" @save-new="layoutMenu?.saveNew()" />
			<Tooltip v-if="canCreateJob && isPhone" text="Create job">
				<Button
					variant="solid"
					icon="lucide-plus"
					aria-label="Create job"
					@click="createJob"
				/>
			</Tooltip>
			<Button
				v-else-if="canCreateJob"
				variant="solid"
				icon-left="lucide-plus"
				label="Create job"
				@click="createJob"
			/>
		</div>
	</PageHeader>

	<div class="flex shrink-0 flex-wrap items-end justify-between gap-4 px-5 pb-4 pt-5">
		<div class="flex max-w-full shrink-0 flex-col gap-1">
			<h1 class="max-w-md truncate text-xl font-semibold text-ink-gray-9">
				{{ pageTitle }}
			</h1>
			<p class="min-h-4.5 text-sm text-ink-gray-5">
				<template v-if="summary.data">
					<span class="text-ink-gray-8">{{ summary.data.tabs.open }} open</span>
					· {{ plural(summary.data.openings, "opening") }}
					<template v-for="part in subtitle" :key="part"> · {{ part }}</template>
					<span
						v-if="!totals.data && !totals.error"
						class="ml-1 inline-block h-3 w-40 rounded-1 bg-surface-gray-2 align-middle motion-safe:animate-pulse"
						aria-label="Loading the candidate totals"
					/>
				</template>
			</p>
		</div>
		<div class="flex flex-[1_1_40rem] flex-wrap items-center justify-end gap-2 lg:flex-nowrap">
			<PhoneToolbar
				:active="
					Boolean(
						departments.length ||
							designations.length ||
							tab !== 'all' ||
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
					:loading="jobs.fetching && Boolean(search)"
					placeholder="Search jobs"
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
						v-model="tab"
						:options="tabs"
						trigger="button"
						hide-search
						class="w-44 shrink-0"
						aria-label="Status"
					>
						<template #prefix>
							<span
								class="size-1.5 rounded-full"
								:class="DOTS[tab]"
								aria-hidden="true"
							/>
						</template>
						<template #item-prefix="{ item }">
							<span
								class="size-1.5 rounded-full"
								:class="DOTS[(item as { value: Tab }).value]"
								aria-hidden="true"
							/>
						</template>
					</Combobox>
					<FilterMenu
						v-model="filterRows"
						:fields="filterFields"
						:busy="jobs.fetching"
					/>
					<SortControl v-model:sort="sort" v-model:order="order" :options="SORTS" />
					<ColumnsMenu
						v-model="layout.columnKeys"
						:columns="JOB_COLUMNS"
						:fixed="JOBS_LAYOUT.fixed"
					/>
					<Button
						v-if="canExportList"
						icon="lucide-share"
						tooltip="Export"
						aria-label="Export"
						:loading="exporting"
						@click="exportOpen = true"
					/>
				</template>
			</PhoneToolbar>
		</div>
	</div>

	<div
		class="flex shrink-0 max-sm:hidden flex-wrap items-center gap-x-4 gap-y-1 px-5 pb-2 text-xs text-ink-gray-5"
	>
		<span>Applicant status:</span>
		<span
			v-for="(status, index) in jobs.data?.statuses"
			:key="status"
			class="flex items-center gap-1.5"
		>
			<span class="size-2 rounded-1" :class="statusColor(index)" />{{ status }}
		</span>
	</div>

	<div class="relative flex min-h-0 flex-1 flex-col px-5">
		<DataTable
			v-model:selection="selection"
			:selectable="canEditJobs || canDeleteJobs"
			:columns="columns"
			:rows="jobs.data?.rows ?? []"
			:row-route="rowRoute"
			:row-height="56"
			:storage-key="layout.storageKey"
			min-table-width="62rem"
			:loading="jobs.pending"
			:refreshing="jobs.refreshing"
			:error="jobs.error?.message"
			empty-title="No jobs"
			:empty-description="
				hasFilters
					? 'No job matches these filters.'
					: 'Jobs you recruit for will show here.'
			"
		>
			<template #cell="{ column, row: job, route: to }">
				<span v-if="column.key === 'title'" class="flex min-w-0 flex-col gap-1">
					<span class="flex min-w-0 items-center gap-1.5">
						<Tooltip :text="job.title">
							<RouterLink
								:to="to"
								tabindex="-1"
								aria-hidden="true"
								@click.stop
								class="relative truncate font-medium text-ink-gray-9"
								>{{ job.title }}</RouterLink
							>
						</Tooltip>
						<span v-if="job.job_type" class="shrink-0">
							<JobTypeBadge :type="job.job_type" />
						</span>
					</span>
					<span class="truncate text-xs text-ink-gray-5">{{
						jobMeta(job) || "No department"
					}}</span>
				</span>
				<span
					v-else-if="column.key === 'team'"
					class="flex min-w-0 items-center"
					:aria-label="teamLabel(job.team)"
					@click="openJob($event, job)"
				>
					<AvatarStack
						v-if="job.team.length"
						:people="
							job.team.map((member) => ({
								key: member.user,
								name: `${member.full_name} (${member.role})`,
								image: member.image,
							}))
						"
					/>
					<span v-else class="text-ink-gray-6">—</span>
				</span>
				<Badge
					v-else-if="column.key === 'state'"
					:theme="JOB_STATES[job.state].theme"
					:label="JOB_STATES[job.state].label"
				/>
				<template v-else-if="column.key === 'priority'">
					<Badge
						v-if="job.priority"
						:theme="JOB_PRIORITIES[job.priority] ?? 'gray'"
						:label="job.priority"
					/>
					<span v-else class="text-ink-gray-6">—</span>
				</template>
				<span
					v-else-if="column.key === 'openings'"
					class="flex flex-col items-end gap-1.5"
				>
					<span class="text-sm text-ink-gray-8">
						{{ job.filled ?? "—" }}
						<span class="text-ink-gray-5">{{
							job.vacancies ? `of ${job.vacancies} filled` : "filled"
						}}</span>
					</span>
					<span
						v-if="job.vacancies"
						class="block h-1 w-18 overflow-hidden rounded-full bg-surface-gray-2"
					>
						<span
							class="block h-full bg-surface-green-7"
							:style="{
								width: `${Math.min(
									100,
									Math.round(((job.filled ?? 0) / job.vacancies) * 100)
								)}%`,
							}"
						/>
					</span>
				</span>
				<template v-else-if="column.key === 'statuses'">
					<StatusBar
						v-if="job.status_counts"
						@click="openJob($event, job)"
						:statuses="jobs.data?.statuses ?? []"
						:counts="job.status_counts"
						:title="job.title"
					/>
					<span v-else class="text-ink-gray-6">—</span>
				</template>
				<template v-else-if="column.key === 'new'">
					<Badge v-if="job.new" theme="blue" :label="job.new" class="tabular-nums" />
					<span v-else class="text-ink-gray-6">–</span>
				</template>
				<span
					v-else-if="column.key === 'days_open'"
					class="tabular-nums"
					:class="daysTone(job)"
				>
					{{ job.days_open }}d
				</span>
				<span v-else-if="column.key === 'last_activity'" class="whitespace-nowrap text-sm">
					{{ relativeTime(job.last_activity) }}
				</span>
				<span v-else-if="column.key === 'actions'" class="relative">
					<Dropdown :options="actions(job)" align="end">
						<Button variant="ghost" :aria-label="`More actions for ${job.title}`">
							<span class="lucide-ellipsis size-4" aria-hidden="true" />
						</Button>
					</Dropdown>
				</span>
			</template>
		</DataTable>
		<SelectionBar
			:count="selection.length"
			noun="job"
			:actions="bulkActions"
			:all-selected="allSelected"
			:busy="bulkState !== null"
			@select-all="selection = (jobs.data?.rows ?? []).map((job) => job.name)"
			@clear="selection = []"
		/>
		<DeleteDialog
			v-if="canDeleteJobs"
			v-model:open="deleteOpen"
			:doctype="DocType.JOB_OPENING"
			:names="selection"
			:labels="jobTitles"
			noun="job"
			:description="JOB_DELETE_NOTE"
			@deleted="afterDelete"
		/>
	</div>

	<TableFooter
		v-if="jobs.data?.rows.length"
		v-model="pageLength"
		:row-count="jobs.data.rows.length"
		:has-more="jobs.hasMore"
		:count="jobsCount.count"
		:count-more="jobsCount.more"
		:count-loading="jobsCount.loading"
		:loading="jobs.loadingMore"
		:busy="jobs.busy"
		@load-more="jobs.loadMore"
		@count-all="jobsCount.countAll"
	/>

	<JobFormDialog v-if="canCreateJob && jobFormLoaded" v-model:open="jobFormOpen" />
	<ExportDialog
		v-if="canExportList"
		v-model:open="exportOpen"
		v-model:busy="exporting"
		list="jobs"
		:params="{ ...listFilters(), sort, order }"
		:columns="layout.columnKeys"
	/>
</template>
