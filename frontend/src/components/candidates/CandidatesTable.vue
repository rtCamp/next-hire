<script setup lang="ts">
import { computed, watch } from "vue";
import { RouterLink, useRoute } from "vue-router";
import { Tooltip } from "frappe-ui";
import UserAvatar from "../UserAvatar.vue";
import MatchAvatar from "./MatchAvatar.vue";
import StageBadge from "./StageBadge.vue";
import TableFooter from "../TableFooter.vue";
import DataTable from "../DataTable.vue";
import StatusBadge from "../StatusBadge.vue";
import NextStep from "./NextStep.vue";
import {
	CANDIDATE_COLUMNS,
	candidateRoute,
	candidateSubtitle,
	rememberListOrigin,
	type Candidate,
	type Candidates,
} from "../../data/candidates";
import { useListCount, usePageLength, usePagedCall } from "../../data/paged";
import { jobRoute } from "../../data/jobs";
import { DocType } from "../../constants";
import { canRead } from "../../data/boot";
import { relativeTime, shortDate } from "../../data/format";

const props = withDefaults(
	defineProps<{
		params: Record<string, unknown>;
		emptyTitle: string;
		emptyDescription: string;
		hiddenColumns?: string[];
		columnKeys?: string[];
		storageKey?: string;
		selectable?: boolean;
	}>(),
	{
		hiddenColumns: () => [],
		columnKeys: undefined,
		storageKey: "candidates",
		selectable: false,
	}
);

const selection = defineModel<string[]>("selection", { default: () => [] });

const columns = computed(() => {
	const byKey = new Map(CANDIDATE_COLUMNS.map((column) => [column.key, column]));
	return (props.columnKeys ?? CANDIDATE_COLUMNS.map((column) => column.key))
		.filter((key) => !props.hiddenColumns.includes(key))
		.flatMap((key) => byKey.get(key) ?? []);
});

// The row's link carries the list, so the Candidate page can step to the next one.
function rowRoute(row: Candidate, index: number) {
	return candidateRoute(row.name, { params: props.params, index });
}

const route = useRoute();
const page = route.name;
watch(
	() => [candidateRoute("", { params: props.params, index: 0 }).query?.list, route.fullPath],
	([key, path]) => key && route.name === page && rememberListOrigin(key, path!),
	{ immediate: true }
);

const pageLength = usePageLength();

const candidates = usePagedCall<Candidates>(
	"next_hire.api.candidates.get_candidates",
	() => props.params,
	pageLength
);
// The count does not depend on the sort, so a new sort does not count again.
const count = useListCount(
	"next_hire.api.candidates.get_candidates_count",
	() => ({
		job: props.params.job,
		status: props.params.status,
		search: props.params.search,
		conditions: props.params.conditions,
		overdue: props.params.overdue,
		all_jobs: props.params.all_jobs,
	}),
	() => candidates.hasMore && !candidates.fetching
);

/** True while the rows for new filters, search or sort are loading. */
const busy = defineModel<boolean>("busy", { default: false });
watch(
	() => candidates.fetching,
	(fetching) => (busy.value = fetching),
	{ immediate: true }
);
/** True once the first rows have loaded. The page loads its slower numbers after that. */
const loaded = defineModel<boolean>("loaded", { default: false });
watch(
	() => candidates.data != null,
	(ready) => ready && (loaded.value = true),
	{ immediate: true }
);

watch(
	() => JSON.stringify(props.params),
	() => (selection.value = [])
);

defineExpose({
	reload: () => Promise.all([candidates.reload(), count.reload()]),
	names: () => (candidates.data?.rows ?? []).map((row) => row.name),
});

const canOpenJob = canRead(DocType.JOB_OPENING);
</script>

<template>
	<div class="relative flex min-h-0 flex-1 flex-col px-5">
		<DataTable
			v-model:selection="selection"
			:selectable="selectable"
			:columns="columns"
			:rows="candidates.data?.rows ?? []"
			:row-route="rowRoute"
			:row-label="(row: Candidate) => row.applicant_name"
			:row-height="48"
			:storage-key="storageKey"
			min-table-width="64rem"
			:loading="candidates.pending"
			:refreshing="candidates.refreshing"
			:error="candidates.error?.message"
			:empty-title="emptyTitle"
			:empty-description="emptyDescription"
		>
			<template #cell="{ column, row, route: to }">
				<span v-if="column.key === 'candidate'" class="flex min-w-0 items-center gap-2">
					<MatchAvatar :label="row.applicant_name" :score="row.match_score" />
					<span class="flex min-w-0 flex-col gap-0.5">
						<Tooltip :text="row.applicant_name">
							<RouterLink
								:to="to"
								tabindex="-1"
								aria-hidden="true"
								@click.stop
								class="relative truncate font-medium text-ink-gray-9"
								>{{ row.applicant_name }}</RouterLink
							>
						</Tooltip>
						<span
							v-if="candidateSubtitle(row)"
							class="truncate text-xs text-ink-gray-5"
							:title="candidateSubtitle(row) ?? undefined"
							>{{ candidateSubtitle(row) }}</span
						>
					</span>
				</span>
				<Tooltip
					v-else-if="column.key === 'role' && row.job_opening && row.job_title"
					:text="row.job_title"
				>
					<component
						:is="canOpenJob ? RouterLink : 'span'"
						:to="canOpenJob ? jobRoute(row.job_opening) : undefined"
						@click.stop
						class="relative truncate text-ink-gray-8"
						:class="{ 'hover:underline': canOpenJob }"
						>{{ row.job_title }}</component
					>
				</Tooltip>
				<span v-else-if="column.key === 'role'" class="text-ink-gray-6">—</span>
				<template v-else-if="column.key === 'stage'">
					<StageBadge v-if="row.stage" :stage="row.stage" :kind="row.stage_kind" />
					<span v-else class="text-ink-gray-6">—</span>
				</template>
				<StatusBadge
					v-else-if="column.key === 'status'"
					:doctype="DocType.JOB_APPLICANT"
					:status="row.status"
				/>
				<span v-else-if="column.key === 'source'" class="truncate">{{
					row.source || "—"
				}}</span>
				<span v-else-if="column.key === 'applied'" class="whitespace-nowrap tabular-nums">
					{{ shortDate(row.applied_on) }}
				</span>
				<NextStep
					v-else-if="column.key === 'next_step'"
					:step="row.next_step"
					:overdue-days="row.overdue_days"
				/>
				<span v-else-if="column.key === 'last_activity'" class="whitespace-nowrap">
					{{ relativeTime(row.last_activity) }}
				</span>
				<span v-else-if="column.key === 'owner'" class="flex min-w-0 items-center gap-1.5">
					<template v-if="row.owner">
						<UserAvatar
							:label="row.owner.full_name"
							:image="row.owner.image ?? undefined"
							size="sm"
						/>
						<span class="truncate">{{ row.owner.full_name.split(" ")[0] }}</span>
					</template>
					<span v-else class="text-ink-gray-6">—</span>
				</span>
			</template>
		</DataTable>
		<!-- A floating bar over the rows, such as the bulk actions. -->
		<slot />
	</div>

	<TableFooter
		v-if="candidates.data?.rows.length"
		v-model="pageLength"
		:row-count="candidates.data.rows.length"
		:has-more="candidates.hasMore"
		:count="count.count"
		:count-more="count.more"
		:count-loading="count.loading"
		:loading="candidates.loadingMore"
		:busy="candidates.busy"
		@load-more="candidates.loadMore"
		@count-all="count.countAll"
	/>
</template>
