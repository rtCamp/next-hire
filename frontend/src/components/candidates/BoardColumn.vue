<script setup lang="ts">
import { computed, ref } from "vue";
import { RouterLink } from "vue-router";
import { Badge, Button, Dropdown, Spinner } from "frappe-ui";
import UserAvatar from "../UserAvatar.vue";
import NextStep from "./NextStep.vue";
import MatchAvatar from "./MatchAvatar.vue";
import StageBadge from "./StageBadge.vue";
import {
	candidateRoute,
	candidateSubtitle,
	type Candidate,
	type Candidates,
} from "../../data/candidates";
import { usePagedCall } from "../../data/paged";
import { jobRoute } from "../../data/jobs";
import { DocType } from "../../constants";
import { canRead } from "../../data/boot";
import { relativeTime } from "../../data/format";
import { statusTheme } from "../../data/status";

const props = withDefaults(
	defineProps<{
		status: string;
		count: number;
		/** The page filters, the same as the list. */
		params: Record<string, unknown>;
		/** True when the user can change a candidate's status, by dragging or with the Move menu. */
		draggable: boolean;
		/** Every status, for the Move menu. With a Status filter, more than the board shows. */
		statuses: string[];
		/** Candidates whose new status is being saved. Their cards dim under a spinner. */
		moving?: string[];
		/** A move is saving somewhere on the board. */
		saving?: boolean;
		/** Show the job on each card. Off on a page about one job. */
		showJob?: boolean;
	}>(),
	{ moving: () => [], saving: false, showJob: true }
);
const emit = defineEmits<{ drop: [candidate: Candidate, from: string, to: string] }>();

const CARDS = 10;
const DOTS: Record<string, string> = {
	gray: "bg-surface-gray-6",
	blue: "bg-surface-blue-6",
	green: "bg-surface-green-7",
	amber: "bg-surface-amber-6",
	red: "bg-surface-red-7",
	violet: "bg-surface-violet-6",
};

const cardsPerLoad = ref(CARDS);
const candidates = usePagedCall<Candidates>(
	"next_hire.api.candidates.get_candidates",
	() => ({ ...props.params, status: props.status }),
	cardsPerLoad
);

defineExpose({
	reload: () => candidates.reload(),
	take: (name: string) => candidates.take(name) as Candidate | null,
	put: (row: Candidate) => candidates.put(row),
});

const over = ref(false);

const moreLabel = computed(() => {
	const left = props.count - (candidates.data?.rows.length ?? 0);
	return left > 0 ? `Show ${Math.min(CARDS, left)} more` : "Show more";
});

const canMove = computed(() => props.draggable && !candidates.loadingMore);

function onDragStart(event: DragEvent, candidate: Candidate) {
	event.dataTransfer?.setData(
		"application/json",
		JSON.stringify({ candidate, from: props.status })
	);
	if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
}

function moveOptions(candidate: Candidate) {
	return props.statuses
		.filter((status) => status !== props.status)
		.map((status) => ({
			label: status,
			onClick: () => emit("drop", candidate, props.status, status),
		}));
}

function onDrop(event: DragEvent) {
	over.value = false;
	const data = event.dataTransfer?.getData("application/json");
	if (!data) return;
	const { candidate, from } = JSON.parse(data) as { candidate: Candidate; from: string };
	if (from !== props.status) emit("drop", candidate, from, props.status);
}
const canOpenJob = canRead(DocType.JOB_OPENING);
</script>

<template>
	<section
		:aria-label="status"
		class="flex max-h-full w-72 shrink-0 flex-col gap-2.5 rounded-4 p-2.5 transition-colors hover:bg-surface-gray-2"
		:class="over ? 'bg-surface-gray-2' : 'bg-surface-gray-1'"
		@dragover.prevent="canMove && (over = true)"
		@dragleave="over = false"
		@drop.prevent="canMove && onDrop($event)"
	>
		<div class="flex h-7 items-center gap-2 px-1">
			<span
				class="size-2 shrink-0 rounded-full"
				:class="DOTS[statusTheme(DocType.JOB_APPLICANT, status)]"
			/>
			<span class="grow truncate text-base font-medium text-ink-gray-8">{{ status }}</span>
			<Spinner
				v-if="candidates.refreshing"
				class="size-3.5 text-ink-gray-5"
				aria-label="Updating"
			/>
			<span class="text-xs tabular-nums text-ink-gray-5">{{ count }}</span>
		</div>

		<div
			class="-mx-1 flex min-h-0 flex-col gap-3 overflow-y-auto px-1 pb-1 transition-opacity"
			:class="candidates.refreshing ? 'opacity-50' : ''"
		>
			<template v-if="candidates.pending">
				<div
					v-for="i in 3"
					:key="i"
					class="h-32 rounded-4 bg-surface-gray-2 motion-safe:animate-pulse"
				/>
			</template>
			<p v-else-if="candidates.error" class="px-1 text-sm text-ink-red-7">
				{{ candidates.error.message }}
			</p>
			<p
				v-else-if="!candidates.data?.rows.length"
				class="px-1 py-6 text-center text-sm text-ink-gray-5"
			>
				No candidates
			</p>

			<div
				v-for="(row, index) in candidates.data?.rows"
				:key="row.name"
				:draggable="canMove && !moving.includes(row.name)"
				style="--nh-card-bg: var(--surface-elevation-2)"
				class="group/card relative flex shrink-0 flex-col gap-2.5 rounded-4 border border-outline-gray-1 bg-surface-elevation-2 px-3.5 pb-2.5 pt-3 text-base text-ink-gray-9 transition-shadow hover:border-outline-gray-2 hover:shadow-sm"
				:class="canMove ? 'cursor-grab active:cursor-grabbing' : ''"
				:aria-busy="moving.includes(row.name)"
				@dragstart="onDragStart($event, row)"
			>
				<RouterLink
					:to="candidateRoute(row.name, { params: { ...params, status }, index })"
					class="absolute inset-0 rounded-4"
					:aria-label="row.applicant_name"
					draggable="false"
				/>
				<span
					v-if="moving.includes(row.name)"
					class="absolute inset-0 z-10 flex items-center justify-center rounded-4 bg-surface-base/70 text-ink-gray-6"
				>
					<Spinner class="size-4" aria-label="Moving" />
				</span>
				<span class="flex min-w-0 items-center gap-2">
					<MatchAvatar :label="row.applicant_name" :score="row.match_score" />
					<span class="flex min-w-0 grow flex-col gap-0.5">
						<span class="truncate text-base font-medium text-ink-gray-9">{{
							row.applicant_name
						}}</span>
						<span
							v-if="candidateSubtitle(row)"
							class="truncate text-xs text-ink-gray-5"
							:title="candidateSubtitle(row) ?? undefined"
							>{{ candidateSubtitle(row) }}</span
						>
					</span>
				</span>
				<span v-if="row.stage" class="flex min-w-0 flex-wrap items-center gap-1.5">
					<StageBadge :stage="row.stage" :kind="row.stage_kind" />
				</span>
				<component
					:is="canOpenJob ? RouterLink : 'span'"
					v-if="showJob && row.job_opening && row.job_title"
					:to="canOpenJob ? jobRoute(row.job_opening) : undefined"
					class="relative max-w-full self-start"
					:class="{ 'hover:underline': canOpenJob }"
					:title="row.job_title"
					draggable="false"
				>
					<Badge theme="gray" class="max-w-full">
						<template #prefix>
							<span class="lucide-briefcase size-3" aria-hidden="true" />
						</template>
						<span class="truncate">{{ row.job_title }}</span>
					</Badge>
				</component>
				<span v-if="row.next_step || row.overdue_days" class="text-sm"
					><NextStep :step="row.next_step" :overdue-days="row.overdue_days"
				/></span>
				<span
					class="flex items-center justify-between gap-2 border-t border-outline-gray-2 pt-2"
				>
					<UserAvatar
						v-if="row.owner"
						:label="row.owner.full_name"
						:image="row.owner.image ?? undefined"
						size="sm"
						:title="`Owner: ${row.owner.full_name}`"
					/>
					<span v-else class="text-xs text-ink-gray-6">Unassigned</span>
					<span class="flex items-center gap-1">
						<span class="text-xs tabular-nums text-ink-gray-5" title="Last activity">
							{{ relativeTime(row.last_activity) }}
						</span>
						<span
							v-if="canMove && !moving.includes(row.name) && statuses.length > 1"
							class="relative z-10 opacity-0 transition-opacity group-focus-within/card:opacity-100 group-hover/card:opacity-100"
						>
							<Dropdown :options="moveOptions(row)" align="end">
								<Button
									variant="ghost"
									size="sm"
									icon="lucide-arrow-right-left"
									:aria-label="`Move ${row.applicant_name} to another status`"
									title="Move to"
								/>
							</Dropdown>
						</span>
					</span>
				</span>
			</div>

			<Button
				v-if="candidates.hasMore"
				variant="ghost"
				:loading="candidates.loadingMore"
				:disabled="candidates.busy || saving"
				:label="moreLabel"
				@click="candidates.loadMore"
			/>
		</div>
	</section>
</template>
