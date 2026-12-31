<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Badge, Button } from "frappe-ui";
import UserAvatar from "../../../components/UserAvatar.vue";
import VerdictBadge from "./evaluation/VerdictBadge.vue";
import { longDate, relativeTime } from "../../../data/format";
import { RESULT_THEMES, type Feedback } from "../utils/api";

const props = withDefaults(
	defineProps<{
		feedback: Feedback;
		interview?: string | null;
		open?: boolean;
	}>(),
	{ interview: null, open: false }
);

const expanded = ref(props.open);
watch(
	() => props.open,
	(value) => (expanded.value = value)
);

const role = computed(() => props.feedback.interviewer.designation);
// Answers grouped by skill, in form order.
const sections = computed(() => {
	const groups = new Map<string, Feedback["answers"]>();
	for (const answer of props.feedback.answers)
		groups.set(answer.skill, [...(groups.get(answer.skill) ?? []), answer]);
	return [...groups].map(([skill, answers]) => ({ skill, answers }));
});
</script>

<template>
	<article class="flex flex-col gap-3 rounded-4 border border-outline-gray-1 px-3 py-2.5">
		<div class="flex cursor-pointer items-center gap-3" @click="expanded = !expanded">
			<UserAvatar
				:label="feedback.interviewer.full_name"
				:image="feedback.interviewer.image ?? undefined"
				size="md"
			/>
			<span class="flex min-w-0 flex-1 flex-col">
				<span class="truncate text-base text-ink-gray-9">
					{{ feedback.interviewer.full_name
					}}<span v-if="role" class="text-sm text-ink-gray-5"> · {{ role }}</span>
				</span>
				<span class="truncate text-sm text-ink-gray-5">
					{{ interview ? `${interview} · ` : "" }}Submitted
					{{ relativeTime(feedback.submitted_on)
					}}<span
						v-if="feedback.edited_on"
						class="text-ink-amber-8"
						:title="`Changed after submitting, on ${longDate(feedback.edited_on)}`"
					>
						· Edited {{ relativeTime(feedback.edited_on) }}</span
					>
				</span>
			</span>
			<VerdictBadge v-if="feedback.recommendation" :verdict="feedback.recommendation" />
			<Badge
				v-else-if="feedback.result"
				:theme="RESULT_THEMES[feedback.result] ?? 'gray'"
				:label="feedback.result"
			/>
			<span v-if="feedback.rating" class="text-lg font-medium tabular-nums text-ink-gray-9">
				{{ feedback.rating }}<span class="text-sm text-ink-gray-5"> / 5</span>
			</span>
			<Button
				variant="ghost"
				:icon="expanded ? 'lucide-chevron-up' : 'lucide-chevron-down'"
				:aria-label="expanded ? 'Hide the feedback' : 'Show the feedback'"
				:aria-expanded="expanded"
				@click.stop="expanded = !expanded"
			/>
		</div>
		<div v-if="expanded" class="flex flex-col gap-3 pl-11">
			<div v-if="sections.length" class="flex flex-col gap-3">
				<section
					v-for="group in sections"
					:key="group.skill"
					class="flex flex-col gap-1.5"
				>
					<span class="text-xs text-ink-gray-5">{{ group.skill }}</span>
					<div
						v-for="(answer, index) in group.answers"
						:key="answer.question ?? index"
						class="flex flex-col gap-1 rounded-4 bg-surface-gray-1 px-2.5 py-2"
					>
						<div class="flex items-start gap-3">
							<span class="flex-1 text-p-sm text-ink-gray-8">{{
								answer.question ?? `${group.skill} as a whole`
							}}</span>
							<VerdictBadge :verdict="answer.verdict" />
						</div>
						<p
							v-if="answer.note"
							class="whitespace-pre-line text-p-sm text-ink-gray-6"
						>
							{{ answer.note }}
						</p>
					</div>
				</section>
			</div>
			<div
				v-else-if="feedback.skills.length"
				class="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-2"
			>
				<div
					v-for="skill in feedback.skills"
					:key="skill.skill"
					class="flex flex-col gap-0.5 rounded-4 bg-surface-gray-1 px-2.5 py-2"
				>
					<span class="truncate text-xs text-ink-gray-5" :title="skill.skill">{{
						skill.skill
					}}</span>
					<span class="text-lg font-medium tabular-nums text-ink-gray-9">
						{{ skill.rating ?? "—" }}
					</span>
				</div>
			</div>
			<p
				v-if="feedback.comment"
				class="whitespace-pre-line border-l-2 border-outline-gray-2 pl-3 text-p-base text-ink-gray-7"
			>
				{{ feedback.comment }}
			</p>
			<p
				v-else-if="!feedback.skills.length && !sections.length"
				class="text-sm text-ink-gray-5"
			>
				No comment.
			</p>
		</div>
	</article>
</template>
