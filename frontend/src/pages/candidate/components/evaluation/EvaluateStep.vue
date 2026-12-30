<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref } from "vue";
import { Button, Checkbox, TabButtons, Textarea, call } from "frappe-ui";
import type { Verdict } from "../../../../constants";
import { plural } from "../../../../data/format";
import { showError } from "../../../../data/notify";
import {
	VERDICT_OPTIONS,
	answerPending,
	type Answer,
	type EvaluationForm,
} from "../../utils/evaluation";

const props = defineProps<{
	form: EvaluationForm;
	applicantName: string;
	jobTitle: string | null;
	/** The interview whose notes can draft the comment, or null. */
	draftFrom: string | null;
}>();
const answers = defineModel<Answer[]>("answers", { required: true });
const recommendation = defineModel<Verdict | null>("recommendation", { required: true });
const comment = defineModel<string>("comment", { required: true });
const section = defineModel<number>("section", { required: true });

const drafting = ref(false);
// "Generated" shows this long, then the button leaves: it is offered only on an empty comment.
const DRAFTED_MS = 1500;
const drafted = ref(false);
let draftedTimer: ReturnType<typeof setTimeout> | undefined;
const showDraft = computed(
	() => Boolean(props.draftFrom) && (!comment.value.trim() || drafted.value)
);
async function draftComment() {
	if (!props.draftFrom || drafting.value) return;
	drafting.value = true;
	try {
		const draft = (await call("next_hire.api.interview_notes.get_feedback_draft", {
			interview: props.draftFrom,
		})) as { comment: string };
		comment.value = draft.comment.trim();
		drafted.value = true;
		draftedTimer = setTimeout(() => (drafted.value = false), DRAFTED_MS);
	} catch (error) {
		showError(error, "Could not draft the comment");
	} finally {
		drafting.value = false;
	}
}
onBeforeUnmount(() => clearTimeout(draftedTimer));

const overallIndex = computed(() => props.form.skills.length);
const isOverall = computed(() => section.value >= overallIndex.value);
const current = computed(() => props.form.skills[section.value] ?? null);

function itemsOf(skill: string) {
	return answers.value.filter((row) => row.skill === skill);
}

const nav = computed(() => [
	...props.form.skills.map((row) => {
		const items = itemsOf(row.skill);
		return {
			name: row.skill,
			rated: items.filter((item) => item.asked && item.verdict).length,
			pending: items.some(answerPending),
			done: false,
		};
	}),
	{
		name: "Overall",
		rated: 0,
		pending: false,
		done: Boolean(recommendation.value && comment.value.trim()),
	},
]);
const rated = computed(() => nav.value.reduce((sum, row) => sum + row.rated, 0));

// Notes opened by hand, by answer index.
const openNotes = reactive(new Set<number>());
function indexOf(answer: Answer) {
	return answers.value.indexOf(answer);
}
function noteShown(answer: Answer): boolean {
	return openNotes.has(indexOf(answer)) || Boolean(answer.note);
}
function toggleNote(answer: Answer) {
	const index = indexOf(answer);
	if (openNotes.has(index)) openNotes.delete(index);
	else openNotes.add(index);
}

function update(answer: Answer, change: Partial<Answer>) {
	const index = indexOf(answer);
	answers.value = answers.value.map((row, at) => (at === index ? { ...row, ...change } : row));
}
/** Ticking a question marks it asked. Unticking drops its rating and note. */
function setAsked(answer: Answer, asked: boolean) {
	update(answer, asked ? { asked } : { asked, verdict: null, note: "" });
	if (!asked) openNotes.delete(indexOf(answer));
}

function questionText(answer: Answer): string {
	return answer.question ?? `How strong is ${props.applicantName} in ${answer.skill}?`;
}
function hint(answer: Answer): string {
	if (!answer.asked) return "Tick it if you asked it";
	return answer.verdict ? "Rated" : "Pick a rating";
}
</script>

<template>
	<div class="grid grid-cols-1 gap-5 sm:grid-cols-[13rem_1fr]">
		<nav class="flex flex-col gap-1 sm:sticky sm:top-0 sm:self-start" aria-label="Sections">
			<span class="px-2 pb-1 text-xs text-ink-gray-5">Sections</span>
			<Button
				v-for="(row, index) in nav"
				:key="row.name"
				variant="ghost"
				class="!justify-start"
				:class="{ '!bg-surface-gray-2': index === section }"
				:aria-current="index === section ? 'true' : undefined"
				@click="section = index"
			>
				<span class="flex w-full min-w-0 items-center gap-2">
					<span class="flex-1 truncate text-left">{{ row.name }}</span>
					<span
						v-if="row.pending"
						class="lucide-circle-alert size-3.5 text-ink-amber-7"
						aria-label="Asked, not rated yet"
					/>
					<span
						v-else-if="row.done"
						class="lucide-check size-3.5 text-ink-green-6"
						aria-label="Done"
					/>
					<span v-else-if="row.rated" class="text-xs tabular-nums text-ink-gray-5">{{
						row.rated
					}}</span>
				</span>
			</Button>
			<p class="px-2 pt-2 text-p-xs text-ink-gray-5">
				Rate only the questions you asked. {{ plural(rated, "question") }} rated so far.
			</p>
		</nav>

		<section v-if="!isOverall && current" class="flex min-w-0 flex-col gap-3">
			<div class="flex items-baseline justify-between gap-2">
				<span class="text-base font-medium text-ink-gray-9"
					>{{ current.skill }} questions</span
				>
				<span class="text-sm text-ink-gray-5"
					>{{ nav[section].rated }} of {{ itemsOf(current.skill).length }} rated</span
				>
			</div>
			<span class="text-xs text-ink-gray-5">{{
				current.description || "Tick the questions you asked, then rate each one"
			}}</span>

			<ul class="flex flex-col gap-1.5">
				<li
					v-for="(answer, index) in itemsOf(current.skill)"
					:key="answer.question ?? answer.skill"
				>
					<div class="flex items-start gap-3 py-2.5">
						<Checkbox
							:model-value="answer.asked"
							class="mt-0.5"
							:aria-label="`Asked: ${questionText(answer)}`"
							@update:model-value="(on) => setAsked(answer, Boolean(on))"
						/>
						<div class="flex min-w-0 flex-1 flex-col gap-2">
							<div class="flex items-start gap-2">
								<button
									type="button"
									class="flex min-w-0 flex-1 cursor-pointer flex-col gap-0.5 text-left"
									@click="setAsked(answer, !answer.asked)"
								>
									<span class="text-p-base text-ink-gray-9">
										<span class="me-1.5 text-sm tabular-nums text-ink-gray-5"
											>Q{{ index + 1 }}</span
										>{{ questionText(answer) }}
									</span>
									<span
										class="text-xs"
										:class="
											answerPending(answer)
												? 'text-ink-amber-8'
												: 'text-ink-gray-5'
										"
										>{{ hint(answer) }}</span
									>
								</button>
								<Button
									v-if="answer.asked"
									variant="ghost"
									icon-left="lucide-message-square"
									:label="noteShown(answer) ? 'Hide note' : 'Add note'"
									:aria-expanded="noteShown(answer)"
									@click="toggleNote(answer)"
								/>
							</div>
							<template v-if="answer.asked">
								<TabButtons
									:model-value="answer.verdict ?? undefined"
									:options="VERDICT_OPTIONS"
									:aria-label="questionText(answer)"
									@update:model-value="
										(value) => update(answer, { verdict: value as Verdict })
									"
								/>
								<Textarea
									v-if="noteShown(answer)"
									:model-value="answer.note"
									:rows="2"
									placeholder="Add a note"
									aria-label="Note"
									@update:model-value="
										(value: string) => update(answer, { note: value })
									"
								/>
							</template>
						</div>
					</div>
				</li>
			</ul>
		</section>

		<section v-else class="flex min-w-0 flex-col gap-3">
			<span class="text-base font-medium text-ink-gray-9">Overall</span>
			<span class="text-xs text-ink-gray-5">Your recommendation and why.</span>
			<div class="flex flex-col gap-2 py-2.5">
				<span class="text-p-base text-ink-gray-9">
					Would you hire {{ applicantName }}{{ jobTitle ? ` as ${jobTitle}` : "" }}?
					<span class="select-none text-ink-red-5" aria-hidden="true">*</span>
					<span class="sr-only">(required)</span>
				</span>
				<TabButtons
					:model-value="recommendation ?? undefined"
					:options="VERDICT_OPTIONS"
					aria-label="Overall recommendation"
					@update:model-value="(value) => (recommendation = value as Verdict)"
				/>
			</div>
			<div class="flex flex-col gap-1.5">
				<label for="evaluation-comment" class="text-sm text-ink-gray-7">
					Comments
					<span class="select-none text-ink-red-5" aria-hidden="true">*</span>
					<span class="sr-only">(required)</span>
				</label>
				<div class="relative">
					<Textarea
						id="evaluation-comment"
						v-model="comment"
						:rows="5"
						required
						placeholder="Explain why you gave this recommendation"
					/>
					<Transition
						leave-active-class="transition duration-200 ease-in motion-reduce:transition-none"
						leave-to-class="translate-y-1 opacity-0"
					>
						<Button
							v-if="showDraft"
							class="absolute bottom-2 right-2"
							size="sm"
							variant="subtle"
							aria-label="Draft from interview notes"
							:tooltip="
								drafting || drafted ? undefined : 'Draft from interview notes'
							"
							:disabled="drafting || drafted"
							@click="draftComment"
						>
							<span class="flex items-center">
								<span
									class="size-4"
									:class="
										drafted
											? 'lucide-check'
											: drafting
											? 'lucide-loader-circle animate-spin'
											: 'lucide-sparkles sparkle'
									"
									aria-hidden="true"
								/>
								<span
									class="overflow-hidden whitespace-nowrap transition-[max-width,opacity,margin] duration-300 ease-out motion-reduce:transition-none"
									:class="
										drafting || drafted
											? 'ms-1.5 max-w-60 opacity-100'
											: 'ms-0 max-w-0 opacity-0'
									"
								>
									{{ drafted ? "Generated" : "Drafting" }}
								</span>
							</span>
						</Button>
					</Transition>
				</div>
			</div>
		</section>
	</div>
</template>

<style scoped>
/* A slow twinkle, so the idle sparkle draws the eye without moving the layout. */
.sparkle {
	animation: sparkle 2.4s ease-in-out infinite;
}
@keyframes sparkle {
	0%,
	70%,
	100% {
		transform: scale(1) rotate(0deg);
		opacity: 1;
	}
	80% {
		transform: scale(1.2) rotate(12deg);
		opacity: 0.7;
	}
	90% {
		transform: scale(0.95) rotate(-6deg);
	}
}
@media (prefers-reduced-motion: reduce) {
	.sparkle {
		animation: none;
	}
}
</style>
