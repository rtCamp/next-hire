<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Button, TextInput } from "frappe-ui";
import { saveSetting, type FunnelStep, type Settings } from "../../data/settings";
import SettingsFooter from "./SettingsFooter.vue";
import SettingsPage from "./SettingsPage.vue";
import StagePicker from "./StagePicker.vue";

const props = defineProps<{ funnel: NonNullable<Settings["funnel"]> }>();
const emit = defineEmits<{ changed: [] }>();

// The steps being edited, in order. Saved together with Save.
type Draft = FunnelStep & { key: number };
let nextKey = 0;
const drafts = ref<Draft[]>([]);
function reset() {
	drafts.value = props.funnel.rows.map((row) => ({
		key: nextKey++,
		step_name: row.step_name,
		stages: [...row.stages],
	}));
}
watch(() => props.funnel.rows, reset, { immediate: true });

const saving = ref(false);
const error = ref<string | null>(null);
watch(drafts, () => (error.value = null), { deep: true });
const changed = computed(
	() =>
		JSON.stringify(drafts.value.map(({ step_name, stages }) => ({ step_name, stages }))) !==
		JSON.stringify(props.funnel.rows)
);
// A stage can be in one step only: each step's picker gets the stages the other steps have.
function takenByOthers(step: Draft): Record<string, string> {
	const taken: Record<string, string> = {};
	for (const other of drafts.value) {
		if (other === step) continue;
		for (const stage of other.stages) taken[stage] = other.step_name.trim() || "another step";
	}
	return taken;
}
const ready = computed(() =>
	drafts.value.every((step) => step.step_name.trim() && step.stages.length)
);

function add() {
	drafts.value.push({ key: nextKey++, step_name: "", stages: [] });
}

function remove(step: Draft) {
	drafts.value = drafts.value.filter((other) => other !== step);
}

async function save() {
	saving.value = true;
	try {
		const ok = await saveSetting(
			"save_funnel",
			{
				steps: drafts.value.map((step) => ({
					step_name: step.step_name.trim(),
					stages: step.stages,
				})),
			},
			"Funnel saved",
			(message) => (error.value = message)
		);
		if (ok) emit("changed");
	} finally {
		saving.value = false;
	}
}

// Drag a row by its handle to change the order. Arrow keys on the handle do the same.
const dragging = ref<Draft | null>(null);
const over = ref<Draft | null>(null);

function move(step: Draft, to: number) {
	const list = drafts.value.filter((other) => other !== step);
	list.splice(Math.max(0, Math.min(to, list.length)), 0, step);
	drafts.value = list;
}

// The drag starts on the handle, but the whole row is what moves, so it is the drag image.
function onDragStart(event: DragEvent, step: Draft) {
	dragging.value = step;
	const row = (event.currentTarget as HTMLElement).closest("li");
	if (!event.dataTransfer || !row) return;
	event.dataTransfer.effectAllowed = "move";
	// Firefox starts a drag only when it carries data.
	event.dataTransfer.setData("text/plain", step.step_name);
	const handle = (event.currentTarget as HTMLElement).getBoundingClientRect();
	const box = row.getBoundingClientRect();
	event.dataTransfer.setDragImage(
		row,
		event.clientX - box.left || handle.left - box.left,
		event.clientY - box.top || handle.top - box.top
	);
}

function onDrop(target: Draft) {
	const step = dragging.value;
	dragging.value = over.value = null;
	if (!step || step === target) return;
	move(step, drafts.value.indexOf(target));
}

function onHandleKey(event: KeyboardEvent, step: Draft) {
	const index = drafts.value.indexOf(step);
	if (event.key === "ArrowUp" && index > 0) move(step, index - 1);
	else if (event.key === "ArrowDown" && index < drafts.value.length - 1) move(step, index + 1);
	else return;
	event.preventDefault();
}

// On a phone a row is the step name with its stages below. From sm up they are columns.
const INDEX = "mt-1.5 w-6 shrink-0 text-right text-sm tabular-nums text-ink-gray-5";
const ROW = "flex gap-2.5 border-b border-outline-gray-1";
const CELLS = "flex min-w-0 flex-1 flex-col gap-2 sm:grid sm:grid-cols-2 sm:gap-2.5";
</script>

<template>
	<SettingsPage
		title="Recruitment funnel"
		description="The steps of the Dashboard funnel, between Applied and Joined. A candidate reaches a step when they enter one of its stages, and a stage can be in one step only. Drag the steps to change their order."
	>
		<ol aria-label="Funnel steps" class="mt-4">
			<li
				aria-hidden="true"
				:class="ROW"
				class="hidden items-center py-1.5 text-sm text-ink-gray-5 sm:flex"
			>
				<span class="w-6 shrink-0" />
				<span class="w-6 shrink-0 text-right">#</span>
				<span :class="CELLS">
					<span>Step</span>
					<span>Stages</span>
				</span>
				<span class="w-7 shrink-0" />
			</li>
			<li v-if="!drafts.length" class="py-6 text-center text-base text-ink-gray-6">
				No steps yet. The Dashboard shows the funnel once you add a step.
			</li>
			<li
				v-for="(step, index) in drafts"
				:key="step.key"
				:class="[
					ROW,
					over === step && dragging !== step ? 'border-t-2 border-t-outline-gray-4' : '',
					dragging === step ? 'opacity-50' : '',
				]"
				class="items-start py-2"
				@dragover.prevent="over = step"
				@dragleave="over === step && (over = null)"
				@drop.prevent="onDrop(step)"
			>
				<button
					v-if="funnel.can_write"
					type="button"
					draggable="true"
					class="mt-1 flex size-6 shrink-0 cursor-grab items-center justify-center rounded-4 text-ink-gray-6 hover:bg-surface-gray-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-outline-gray-4 active:cursor-grabbing"
					:aria-label="`Move ${step.step_name || 'step'} (step ${
						index + 1
					}). Drag, or press the up and down arrows.`"
					@dragstart="onDragStart($event, step)"
					@dragend="dragging = over = null"
					@keydown="onHandleKey($event, step)"
				>
					<span class="lucide-grip-vertical size-4" aria-hidden="true" />
				</button>
				<span :class="INDEX">{{ index + 1 }}</span>
				<span :class="CELLS">
					<TextInput
						v-model="step.step_name"
						placeholder="For example Screening"
						:disabled="!funnel.can_write"
						:aria-label="`Name of step ${index + 1}`"
					/>
					<StagePicker
						v-model="step.stages"
						:taken="takenByOthers(step)"
						placeholder="Pick its stages"
						:disabled="!funnel.can_write"
					/>
				</span>
				<span class="w-7 shrink-0">
					<Button
						v-if="funnel.can_write"
						variant="ghost"
						icon="lucide-x"
						:aria-label="`Remove ${step.step_name || 'step'}`"
						@click="remove(step)"
					/>
				</span>
			</li>
		</ol>
		<Button
			v-if="funnel.can_write"
			variant="ghost"
			label="Add step"
			icon-left="lucide-plus"
			class="-ml-2 mt-3"
			@click="add"
		/>
	</SettingsPage>
	<SettingsFooter
		note="The same steps are in Desk, in Recruitment Funnel"
		:editable="funnel.can_write"
		:changed="changed"
		:ready="ready"
		:saving="saving"
		:error="error"
		@cancel="reset"
		@save="save"
	/>
</template>
