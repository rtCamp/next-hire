<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import { Checkbox } from "frappe-ui";
import DebouncedInput from "../DebouncedInput.vue";
import { useCachedCall } from "../../data/call";
import { plural } from "../../data/format";
import { EVALUATION_API, type FormSkill, type LibrarySkill } from "../../data/evaluationForm";

/** Step 1 of the form editor: the skills panelists rate, one form section each. */
const skills = defineModel<FormSkill[]>({ required: true });

// The form's own skills come first. Read once, so ticking a card does not reload the list.
const include = JSON.stringify(skills.value.map((row) => row.skill));
const search = ref("");
const library = useCachedCall<LibrarySkill[]>(EVALUATION_API + "get_skills", () => ({
	txt: search.value,
	include,
}));

const picked = computed(() => new Set(skills.value.map((row) => row.skill)));

const counts = reactive(new Map<string, number>());
watch(
	() => library.data,
	(rows) => rows?.forEach((row) => counts.set(row.skill, row.questions)),
	{ immediate: true }
);
// Picked skills stay on screen while a search shows others.
const cards = computed(() => {
	const rows = library.data ?? [];
	const shown = new Set(rows.map((row) => row.skill));
	const extra = skills.value
		.filter((row) => !shown.has(row.skill))
		.map((row) => ({
			skill: row.skill,
			description: row.description,
			questions: counts.get(row.skill) ?? 0,
		}));
	return [...extra, ...rows];
});

function toggle(card: LibrarySkill, on: boolean) {
	if (on && !picked.value.has(card.skill)) {
		skills.value = [
			...skills.value,
			{ skill: card.skill, description: card.description, questions: [] },
		];
	} else if (!on) {
		skills.value = skills.value.filter((row) => row.skill !== card.skill);
	}
}

function meta(card: LibrarySkill): string {
	const own = skills.value.find((row) => row.skill === card.skill)?.questions.length ?? 0;
	const parts = [plural(card.questions, "suggested question")];
	if (own) parts.push(`${own} picked`);
	return parts.join(" · ");
}
</script>

<template>
	<div class="flex flex-col gap-4">
		<div class="flex flex-wrap items-end justify-between gap-3">
			<span class="flex flex-col gap-0.5">
				<span class="text-base font-medium text-ink-gray-9"
					>Which skills should panelists rate?</span
				>
				<span class="text-p-sm text-ink-gray-6"
					>Each skill becomes one section of the form.</span
				>
			</span>
			<DebouncedInput
				v-model="search"
				icon
				:loading="library.fetching"
				placeholder="Search skills"
				aria-label="Search skills"
				class="w-56"
			/>
		</div>

		<div v-if="library.pending" class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
			<div
				v-for="i in 6"
				:key="i"
				class="h-20 rounded-4 bg-surface-gray-2 motion-safe:animate-pulse"
			/>
		</div>
		<p v-else-if="!cards.length" class="py-6 text-center text-ink-gray-5">
			{{
				search
					? `No skill matches "${search}".`
					: "No skills yet. Add them in Setup > Skill."
			}}
		</p>
		<div
			v-else
			class="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
			:class="{ 'opacity-60': library.refreshing }"
		>
			<label
				v-for="card in cards"
				:key="card.skill"
				class="flex cursor-pointer items-start gap-3 rounded-4 border p-3 transition-colors"
				:class="
					picked.has(card.skill)
						? 'border-outline-gray-4 bg-surface-gray-1'
						: 'border-outline-gray-2 hover:border-outline-gray-3'
				"
			>
				<Checkbox
					:model-value="picked.has(card.skill)"
					class="mt-0.5"
					@update:model-value="(on) => toggle(card, Boolean(on))"
				/>
				<span class="flex min-w-0 flex-col gap-0.5">
					<span class="truncate text-base text-ink-gray-9">{{ card.skill }}</span>
					<span v-if="card.description" class="line-clamp-2 text-p-sm text-ink-gray-6">{{
						card.description
					}}</span>
					<span class="text-xs text-ink-gray-5">{{ meta(card) }}</span>
				</span>
			</label>
		</div>
	</div>
</template>
