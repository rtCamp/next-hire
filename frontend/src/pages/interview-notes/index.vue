<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { Breadcrumbs, PageHeader } from "frappe-ui";
import AvatarStack from "../../components/AvatarStack.vue";
import BulkRecordActions from "../../components/setup/BulkRecordActions.vue";
import DataTable, { type DataTableColumn } from "../../components/DataTable.vue";
import DebouncedInput from "../../components/DebouncedInput.vue";
import FilterMenu from "../../components/FilterMenu.vue";
import PhoneToolbar from "../../components/PhoneToolbar.vue";
import RefreshButton from "../../components/RefreshButton.vue";
import TableFooter from "../../components/TableFooter.vue";
import { DocType, LinkDocType } from "../../constants";
import { canDelete } from "../../data/boot";
import {
	useFilterConditions,
	useFilterMeta,
	useFilterRows,
	type FilterField,
} from "../../data/filters";
import { shortDate, timeRange } from "../../data/format";
import {
	GET_NOTES_COUNT,
	GET_NOTES_LIST,
	notesRoute,
	type NotesList,
	type NotesRow,
} from "../../data/interviewNotes";
import { useListCount, usePageLength, usePagedCall } from "../../data/paged";
import { useQueryState } from "../../data/query";

const COLUMNS: DataTableColumn[] = [
	{ key: "candidate", label: "Candidate", width: "minmax(11rem,1.2fr)" },
	{ key: "interview", label: "Interview", width: "minmax(9rem,1fr)" },
	{ key: "when", label: "When", width: "11rem" },
	{ key: "panel", label: "Panel", width: "7rem" },
	{ key: "provider", label: "Provider", width: "7.5rem" },
	{ key: "recording", label: "Recording", width: "6rem", align: "center" },
];

const route = useRoute();

const search = useQueryState("q");
const candidate = useQueryState("candidate");
const job = useQueryState("job");
const interviewer = useQueryState("interviewer");
const dates = useQueryState("dates");
const provider = useQueryState("provider");
const recording = useQueryState("recording", "", ["", "1", "0"]);
const PROVIDERS = [
	{ label: "Any provider", value: "" },
	{ label: "Google Meet", value: "Google Meet" },
	{ label: "Zoom", value: "Zoom" },
];
const HAS = (what: string) => [
	{ label: `${what}: any`, value: "" },
	{ label: `With ${what.toLowerCase()}`, value: "1" },
	{ label: `Without ${what.toLowerCase()}`, value: "0" },
];
type Range = [] | [string, string];
const range = computed<Range>({
	get: (): Range => {
		const [from, to] = dates.value ? dates.value.split(",") : [];
		return from && to ? [from, to] : [];
	},
	set: (value: Range) => (dates.value = value.length ? value.join(",") : ""),
});
const quick = computed(() => {
	const [from_date, to_date] = range.value;
	const values = {
		job_applicant: candidate.value,
		job_opening: job.value,
		interviewer: interviewer.value,
		from_date,
		to_date,
		provider: provider.value,
		recording: recording.value,
	};
	return Object.fromEntries(Object.entries(values).filter(([, value]) => value));
});
const quickCount = computed(() => Object.keys(quick.value).length);
const meta = useFilterMeta(DocType.INTERVIEW_NOTES);
const { rows: conditions, complete } = useFilterConditions();

const filterRows = useFilterRows(
	{
		candidate: { value: candidate, operator: "=" },
		job: { value: job, operator: "=" },
		interviewer: { value: interviewer, operator: "=" },
		dates: { value: dates, operator: "between" },
		provider: { value: provider, operator: "=" },
		recording: { value: recording, operator: "=" },
	},
	conditions
);
const EQUALS = [{ label: "Equals", value: "=" }];
const COVERED = new Set([
	"job_applicant",
	"job_opening",
	"provider",
	"started_on",
	"recording_link",
]);
const filterFields = computed<FilterField[]>(() => [
	{
		key: "candidate",
		label: "Candidate",
		control: "link",
		doctype: LinkDocType.JOB_APPLICANT,
		single: true,
		operators: EQUALS,
	},
	{
		key: "job",
		label: "Job",
		control: "link",
		doctype: DocType.JOB_OPENING,
		single: true,
		operators: EQUALS,
	},
	{
		key: "interviewer",
		label: "Panel member",
		control: "link",
		doctype: LinkDocType.USER,
		single: true,
		operators: EQUALS,
	},
	{
		key: "dates",
		label: "Call date",
		control: "date",
		single: true,
		operators: [{ label: "Between", value: "between" }],
	},
	{
		key: "provider",
		label: "Provider",
		control: "select",
		options: PROVIDERS.slice(1),
		single: true,
		operators: EQUALS,
	},
	{
		key: "recording",
		label: "Recording",
		control: "select",
		options: HAS("Recording").slice(1),
		single: true,
		operators: EQUALS,
	},
	...meta.fields.value.filter((field) => !COVERED.has(field.key)),
]);

const pageLength = usePageLength();
const filters = () => ({
	search: search.value || undefined,
	conditions: complete.value.length ? JSON.stringify(complete.value) : undefined,
	quick: quickCount.value ? JSON.stringify(quick.value) : undefined,
});
const notes = usePagedCall<NotesList>(GET_NOTES_LIST, filters, pageLength);
const notesCount = useListCount(GET_NOTES_COUNT, filters, () => notes.hasMore && !notes.fetching);

function refresh() {
	return Promise.all([notes.reload(), notesCount.reload()]);
}

const selectable = canDelete(DocType.INTERVIEW_NOTES);
const selection = ref<string[]>([]);
const loadedNames = computed(() => (notes.data?.rows ?? []).map((row) => row.name));
watch(
	() => JSON.stringify(filters()),
	() => (selection.value = [])
);

function rowRoute(row: NotesRow) {
	return { ...notesRoute(row.interview), query: route.query };
}

function when(row: NotesRow): string {
	if (!row.date) return "No date";
	const time = timeRange(row.from_time, row.to_time);
	return time ? `${shortDate(row.date)} · ${time}` : shortDate(row.date);
}

const hasFilters = computed(
	() => Boolean(search.value) || complete.value.length > 0 || quickCount.value > 0
);
</script>

<template>
	<PageHeader>
		<Breadcrumbs :items="[{ label: DocType.INTERVIEW_NOTES }]" />
	</PageHeader>
	<div class="flex shrink-0 flex-wrap items-end justify-between gap-4 px-5 pb-4 pt-5">
		<div class="flex max-w-full shrink-0 flex-col gap-1">
			<h1 class="max-w-md truncate text-xl font-semibold text-ink-gray-9">
				{{ hasFilters ? "Matching interview notes" : "All interview notes" }}
			</h1>
			<p class="min-h-4.5 text-sm text-ink-gray-5">
				Interview transcripts and recordings<template v-if="notes.data?.keep_days">
					· kept {{ notes.data.keep_days }} days after the hiring decision</template
				>
			</p>
		</div>
		<div class="flex flex-wrap items-center justify-end gap-2 max-sm:w-full">
			<PhoneToolbar :active="complete.length > 0 || quickCount > 0">
				<template #start>
					<RefreshButton :refresh="refresh" />
				</template>
				<DebouncedInput
					v-model="search"
					icon
					:loading="notes.fetching && Boolean(search)"
					placeholder="Search candidate, interview or link"
					class="w-64"
				/>
				<template #more>
					<FilterMenu
						v-model="filterRows"
						:fields="filterFields"
						:busy="notes.fetching"
					/>
				</template>
			</PhoneToolbar>
		</div>
	</div>

	<div class="relative flex min-h-0 flex-1 flex-col px-5">
		<DataTable
			v-model:selection="selection"
			:selectable="selectable"
			:columns="COLUMNS"
			:rows="notes.data?.rows ?? []"
			:row-route="rowRoute"
			:row-label="(row: NotesRow) => `${row.applicant_name} · ${row.title || 'Interview'}`"
			storage-key="interview-notes"
			min-table-width="58rem"
			:loading="notes.pending"
			:refreshing="notes.refreshing"
			:error="notes.error?.message"
			:empty-title="`No ${DocType.INTERVIEW_NOTES} found`"
			:empty-description="
				hasFilters
					? `No ${DocType.INTERVIEW_NOTES} match these filters.`
					: 'After a Google Meet interview ends, its transcript and recording link show here.'
			"
		>
			<template #cell="{ column, row }">
				<span v-if="column.key === 'candidate'" class="flex min-w-0 flex-col gap-0.5">
					<span class="truncate font-medium text-ink-gray-9">{{
						row.applicant_name
					}}</span>
					<span class="truncate text-xs text-ink-gray-5">{{
						row.job_title || "—"
					}}</span>
				</span>
				<span v-else-if="column.key === 'interview'" class="truncate">
					{{ row.title || row.interview_type || "Interview" }}
				</span>
				<span v-else-if="column.key === 'when'" class="whitespace-nowrap">
					{{ when(row) }}
				</span>
				<AvatarStack
					v-else-if="column.key === 'panel'"
					:people="
						row.panel.map((person: NotesRow['panel'][number]) => ({
							key: person.user,
							name: person.full_name,
							image: person.image,
						}))
					"
				/>
				<span v-else-if="column.key === 'provider'" class="truncate">
					{{ row.provider || "—" }}
				</span>
				<span
					v-else-if="column.key === 'recording' && row.has_recording"
					class="lucide-video inline-block size-4 text-ink-gray-7"
					aria-label="Has a recording"
				/>
				<span v-else-if="column.key === 'recording'" class="text-ink-gray-4">—</span>
			</template>
		</DataTable>
		<BulkRecordActions
			v-if="selectable"
			v-model="selection"
			:doctype="DocType.INTERVIEW_NOTES"
			:all-selected="selection.length === loadedNames.length"
			@select-all="selection = [...loadedNames]"
			@done="refresh"
		/>
	</div>

	<TableFooter
		v-if="notes.data?.rows.length"
		v-model="pageLength"
		:row-count="notes.data.rows.length"
		:has-more="notes.hasMore"
		:count="notesCount.count"
		:count-more="notesCount.more"
		:count-loading="notesCount.loading"
		:loading="notes.loadingMore"
		:busy="notes.busy"
		@load-more="notes.loadMore"
		@count-all="notesCount.countAll"
	/>
</template>
