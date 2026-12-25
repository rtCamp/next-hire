<script setup lang="ts">
import { computed, ref } from "vue";
import { Badge, Button } from "frappe-ui";
import SectionCard from "../../../components/SectionCard.vue";
import DataState from "../../../components/state/DataState.vue";
import SkeletonList from "../../../components/skeleton/SkeletonList.vue";
import AvatarStack from "../../../components/AvatarStack.vue";
import EditStagesDialog from "./EditStagesDialog.vue";
import StageDialog from "./StageDialog.vue";
import type { useCachedCall } from "../../../data/call";
import { timeLimitLabel, type JobStage, type JobStages } from "../utils/api";

// The job's stages with their time limits and who is in each, on the Hiring plan.
// For users who may edit them: a click on a stage edits its time limit and interview,
// and Edit stages reorders, adds or removes stages (the board's Edit stages).
const props = defineProps<{
	job: string;
	stages: ReturnType<typeof useCachedCall<JobStages>>;
}>();

const rows = computed(() => props.stages.data?.stages ?? []);
const canEdit = computed(() => Boolean(props.stages.data?.can_edit));

const editing = ref<JobStage | null>(null);
const stageOpen = ref(false);
const stagesOpen = ref(false);
function edit(row: JobStage) {
	if (!canEdit.value) return;
	editing.value = row;
	stageOpen.value = true;
}

const position = computed(
	() => rows.value.findIndex((row) => row.stage === editing.value?.stage) + 1
);

const COLUMNS =
	"grid grid-cols-[2rem_minmax(0,1.4fr)_minmax(0,1.2fr)_7rem_7rem_8rem] items-center gap-3 px-2";
function team(row: JobStage) {
	return row.team_people.map((person) => ({
		key: person.email,
		name: person.name ?? person.email,
		image: person.image,
		unknown: !person.kind,
	}));
}
</script>

<template>
	<SectionCard
		title="Stages and time limits"
		:subtitle="
			canEdit
				? 'Candidates who stay in a stage past its limit are flagged as overdue. Click a stage to edit it.'
				: 'Candidates who stay in a stage past its limit are flagged as overdue.'
		"
	>
		<template v-if="canEdit" #actions>
			<Button
				icon-left="lucide-list-ordered"
				label="Edit stages"
				@click="stagesOpen = true"
			/>
		</template>
		<DataState
			:loading="stages.pending"
			:refreshing="stages.refreshing"
			:error="stages.error?.message"
			:empty="!rows.length"
			title="No stages yet"
			:description="
				canEdit
					? 'Add stages with Edit stages to move candidates through them.'
					: 'This job has no stages yet.'
			"
		>
			<template #skeleton><SkeletonList :rows="4" lead="none" /></template>
			<div class="max-lg:overflow-x-auto">
				<div
					role="table"
					aria-label="Stages and time limits"
					class="flex flex-col text-base max-lg:min-w-[44rem]"
				>
					<div
						role="row"
						:class="COLUMNS"
						class="border-b border-outline-gray-1 pb-2 text-sm text-ink-gray-5"
					>
						<span role="columnheader">#</span>
						<span role="columnheader">Stage</span>
						<span role="columnheader">Interview</span>
						<span role="columnheader">Team</span>
						<span role="columnheader" class="text-right">Time limit</span>
						<span role="columnheader" class="text-right">In this stage</span>
					</div>
					<div
						v-for="(row, index) in rows"
						:key="row.stage"
						role="row"
						:class="[
							COLUMNS,
							canEdit
								? 'cursor-pointer rounded-3 hover:bg-surface-gray-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-outline-gray-3'
								: '',
						]"
						class="border-b border-outline-gray-1 py-2.5 last:border-b-0"
						:tabindex="canEdit ? 0 : undefined"
						:aria-label="canEdit ? `Edit stage ${row.stage}` : undefined"
						@click="edit(row)"
						@keydown.enter.prevent="edit(row)"
						@keydown.space.prevent="edit(row)"
					>
						<span role="cell" class="tabular-nums text-ink-gray-5">{{
							index + 1
						}}</span>
						<span role="cell" class="truncate font-medium text-ink-gray-9">{{
							row.stage
						}}</span>
						<span
							role="cell"
							class="truncate"
							:class="row.interview_type ? 'text-ink-gray-8' : 'text-ink-gray-6'"
							>{{ row.interview_type || "No interview" }}</span
						>
						<span role="cell" class="flex min-w-0 items-center">
							<AvatarStack
								v-if="row.team_people.length"
								:people="team(row)"
								:max="4"
							/>
							<span v-else class="text-ink-gray-6">No team</span>
						</span>
						<span
							role="cell"
							class="text-right tabular-nums"
							:class="row.time_limit ? 'text-ink-gray-8' : 'text-ink-gray-6'"
							>{{ row.time_limit ? timeLimitLabel(row.time_limit) : "None" }}</span
						>
						<span
							role="cell"
							class="flex items-center justify-end gap-1.5 tabular-nums"
						>
							<Badge
								v-if="row.overdue"
								theme="red"
								size="sm"
								:label="`${row.overdue} overdue`"
							/>
							<span
								:class="row.candidates ? 'text-ink-gray-8' : 'text-ink-gray-6'"
								>{{ row.candidates ?? 0 }}</span
							>
						</span>
					</div>
				</div>
			</div>
		</DataState>
		<template v-if="canEdit">
			<StageDialog
				v-model:open="stageOpen"
				:job="job"
				:stage="editing"
				:position="position"
				:total="rows.length"
			/>
			<EditStagesDialog v-model:open="stagesOpen" :job="job" :stages="rows" />
		</template>
	</SectionCard>
</template>
