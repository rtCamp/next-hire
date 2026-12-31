<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Button, call, Dialog, Spinner, toast } from "frappe-ui";
import FormSkillsStep from "../../../../components/evaluation/FormSkillsStep.vue";
import FormQuestionsStep from "../../../../components/evaluation/FormQuestionsStep.vue";
import FormReviewStep from "../../../../components/evaluation/FormReviewStep.vue";
import EvaluateStep from "./EvaluateStep.vue";
import VerdictBadge from "./VerdictBadge.vue";
import type { Verdict } from "../../../../constants";
import { useCachedCall } from "../../../../data/call";
import { plural } from "../../../../data/format";
import { showError } from "../../../../data/notify";
import {
	EVALUATION_API,
	answerPending,
	evaluationScore,
	formItems,
	panelMinutes,
	ratedAnswers,
	type Answer,
	type Evaluation,
	type FormSkill,
} from "../../utils/evaluation";

const props = defineProps<{ interview: string | null }>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ submitted: [interview: string] }>();

type Step = "skills" | "questions" | "review" | "evaluate" | "done";
const SETUP_STEPS: { step: Step; label: string }[] = [
	{ step: "skills", label: "Skills" },
	{ step: "questions", label: "Questions" },
	{ step: "review", label: "Review" },
];

const current = ref<string | null>(null);
watch(
	open,
	(isOpen) => {
		if (isOpen) current.value = props.interview;
	},
	{ immediate: true }
);

const evaluation = useCachedCall<Evaluation>(
	EVALUATION_API + "get_evaluation",
	() => ({ interview: current.value }),
	() => open.value && Boolean(current.value)
);
const data = computed(() => evaluation.data);

const step = ref<Step>("evaluate");
const draft = ref<FormSkill[]>([]);
const focusSkill = ref<string | null>(null);
const answers = ref<Answer[]>([]);
const recommendation = ref<Verdict | null>(null);
const comment = ref("");
const section = ref(0);
const previewing = ref(false);
const submitted = ref<{ score: number | null } | null>(null);

function start(loaded: Evaluation, keep = false) {
	const form = loaded.form;
	draft.value = form.skills.map((row) => ({ ...row, questions: [...row.questions] }));
	const given: Answer[] = keep
		? answers.value
		: (loaded.mine?.answers ?? []).map((row) => ({
				...row,
				asked: true,
				note: row.note ?? "",
		  }));
	answers.value = formItems(form).map((item) => {
		const old = given.find(
			(row) => row.skill === item.skill && (row.question ?? null) === item.question
		);
		return old
			? { ...item, asked: old.asked, verdict: old.verdict, note: old.note ?? "" }
			: item;
	});
	section.value = 0;
	if (keep) return;
	recommendation.value = loaded.mine?.recommendation ?? null;
	comment.value = loaded.mine?.comment ?? "";
	previewing.value = false;
	submitted.value = null;
	step.value = !form.skills.length && form.can_edit ? "skills" : "evaluate";
}
function formKey(skills: FormSkill[]) {
	return JSON.stringify(skills.map((row) => [row.skill, row.questions.map((q) => q.question)]));
}

watch(
	() => (open.value ? data.value : null),
	(loaded, previous) => {
		if (!loaded) return;
		const another = previous?.mine?.name !== loaded.mine?.name && step.value !== "done";
		if (previous?.interview.name !== loaded.interview.name || another) start(loaded);
		else if (formKey(loaded.form.skills) !== formKey(previous.form.skills))
			start(loaded, true);
	},
	{ immediate: true }
);

const isSetup = computed(() => SETUP_STEPS.some((row) => row.step === step.value));
const stepIndex = computed(() => SETUP_STEPS.findIndex((row) => row.step === step.value));

const formDirty = computed(
	() => Boolean(data.value) && formKey(draft.value) !== formKey(data.value!.form.skills)
);

const title = computed(() => {
	if (!data.value) return "Evaluate";
	return isSetup.value
		? "Set up the evaluation form"
		: `Evaluate ${data.value.interview.applicant_name}`;
});
const subtitle = computed(() => {
	const info = data.value?.interview;
	if (!info) return "";
	if (isSetup.value) return `${info.interview_type} · panelists fill this after each interview`;
	return [info.round, info.job_title, data.value?.blocker ? "preview" : ""]
		.filter(Boolean)
		.join(" · ");
});

// ---- Form editor ----
const questionCount = computed(() =>
	draft.value.reduce((sum, row) => sum + row.questions.length, 0)
);
const skillsNoteWarn = computed(() => draft.value.length < 2 || draft.value.length > 5);

function goQuestions() {
	focusSkill.value = draft.value[0]?.skill ?? null;
	step.value = "questions";
}
function editSkill(skill: string) {
	focusSkill.value = skill;
	step.value = "questions";
}

const saving = ref(false);
async function saveAndPreview() {
	const loaded = data.value;
	if (!loaded) return;
	if (formDirty.value) {
		saving.value = true;
		try {
			await call(EVALUATION_API + "save_form", {
				interview_type: loaded.interview.interview_type,
				skills: JSON.stringify(draft.value.map((row) => row.skill)),
				questions: JSON.stringify(
					draft.value.flatMap((row) =>
						row.questions.map((item) => ({
							question: item.question,
							skill: row.skill,
						}))
					)
				),
			});
			await evaluation.reload();
			if (evaluation.data) start(evaluation.data, true);
			toast.success("Evaluation form saved");
		} catch (error) {
			showError(error, "Could not save the form");
			return;
		} finally {
			saving.value = false;
		}
	}
	previewing.value = true;
	step.value = "evaluate";
}

const lastSection = computed(() => data.value?.form.skills.length ?? 0);
const rated = computed(() => ratedAnswers(answers.value));
const gap = computed<{ note: string; section: number } | null>(() => {
	const form = data.value?.form;
	if (!form) return null;
	const pending = answers.value.filter(answerPending);
	if (pending.length) {
		return {
			note: `Rate the ${plural(pending.length, "question")} you ticked`,
			section: form.skills.findIndex((row) => row.skill === pending[0].skill),
		};
	}
	if (!rated.value.length) {
		return { note: "Tick and rate at least one question you asked", section: 0 };
	}
	if (!recommendation.value) {
		return { note: "Pick an overall recommendation", section: form.skills.length };
	}
	if (!comment.value.trim()) {
		return {
			note: "Add a comment that explains your recommendation",
			section: form.skills.length,
		};
	}
	return null;
});
const evaluateNote = computed(() => {
	if (data.value?.blocker) return data.value.blocker;
	if (gap.value && section.value >= lastSection.value) return gap.value.note;
	if (data.value?.mine) return "Already submitted. Changes update the evaluation.";
	return `${plural(rated.value.length, "question")} rated`;
});
const nextLabel = computed(() => {
	if (section.value < lastSection.value) {
		const next = data.value?.form.skills[section.value + 1]?.skill ?? "Overall";
		return `Next: ${next}`;
	}
	return data.value?.mine ? "Update evaluation" : "Submit evaluation";
});

const submitting = ref(false);
async function next() {
	if (section.value < lastSection.value) {
		section.value++;
		return;
	}
	if (gap.value) {
		section.value = gap.value.section;
		return;
	}
	await submit();
}

async function submit() {
	const loaded = data.value;
	if (!loaded || loaded.blocker) return;
	submitting.value = true;
	try {
		const result = await call<{ name: string; score: number | null }>(
			EVALUATION_API + "submit_evaluation",
			{
				interview: loaded.interview.name,
				recommendation: recommendation.value,
				answers: JSON.stringify(
					rated.value.map(({ skill, question, verdict, note }) => ({
						skill,
						question,
						verdict,
						note,
					}))
				),
				comment: comment.value,
			}
		);
		submitted.value = { score: result.score };
		step.value = "done";
		emit("submitted", loaded.interview.name);
		// The user's evaluation and the menu change.
		evaluation.reload();
	} catch (error) {
		showError(error, "Could not submit the evaluation");
	} finally {
		submitting.value = false;
	}
}
const score = computed(
	() => submitted.value?.score ?? evaluationScore(rated.value, recommendation.value)
);

function close() {
	open.value = false;
}
</script>

<template>
	<Dialog v-model:open="open" :title="title" size="4xl" :dismissible="!saving && !submitting">
		<Dialog.Description
			class="-mt-2 mb-3 flex flex-wrap items-center gap-2 text-p-base text-ink-gray-6"
		>
			<span class="flex-1">{{ subtitle }}</span>
		</Dialog.Description>

		<ol v-if="isSetup" class="mb-4 flex items-center gap-2" aria-label="Steps">
			<template v-for="(row, index) in SETUP_STEPS" :key="row.step">
				<li v-if="index" class="h-px w-8 bg-surface-gray-3" aria-hidden="true" />
				<li>
					<Button
						variant="ghost"
						:aria-current="row.step === step ? 'step' : undefined"
						:disabled="!draft.length && index > 0"
						@click="row.step === 'questions' ? goQuestions() : (step = row.step)"
					>
						<template #prefix>
							<span
								class="flex size-5 items-center justify-center rounded-full text-xs"
								:class="
									index < stepIndex
										? 'bg-surface-green-2 text-ink-green-7'
										: row.step === step
										? 'bg-surface-gray-10 text-ink-base dark:text-ink-gray-1'
										: 'bg-surface-gray-2 text-ink-gray-6'
								"
							>
								<span
									v-if="index < stepIndex"
									class="lucide-check size-3"
									aria-hidden="true"
								/>
								<template v-else>{{ index + 1 }}</template>
							</span>
						</template>
						{{ row.label }}
					</Button>
				</li>
			</template>
		</ol>

		<!-- A fixed height, so the dialog keeps its size from step to step and scrolls inside. -->
		<div class="-mx-4 h-[min(36rem,calc(100dvh-16rem))] overflow-y-auto px-4 sm:-mx-6 sm:px-6">
			<div
				v-if="evaluation.pending || (open && !data && !evaluation.error)"
				class="flex h-64 items-center justify-center"
			>
				<Spinner class="size-5 text-ink-gray-5" aria-label="Loading the evaluation" />
			</div>
			<p v-else-if="!data" class="py-10 text-center text-ink-gray-6">
				Could not load this evaluation.
			</p>
			<div
				v-else
				:class="{ 'pointer-events-none opacity-60': evaluation.refreshing && !submitted }"
			>
				<FormSkillsStep v-if="step === 'skills'" v-model="draft" />
				<FormQuestionsStep
					v-else-if="step === 'questions'"
					v-model="draft"
					v-model:skill="focusSkill"
					:can-add="data.form.can_add_questions"
				/>
				<FormReviewStep v-else-if="step === 'review'" v-model="draft" @edit="editSkill" />
				<template v-else-if="step === 'evaluate'">
					<p
						v-if="!data.form.skills.length"
						class="py-10 text-center text-p-base text-ink-gray-6"
					>
						{{ data.blocker }}
					</p>
					<EvaluateStep
						v-else
						v-model:answers="answers"
						v-model:recommendation="recommendation"
						v-model:comment="comment"
						v-model:section="section"
						:form="data.form"
						:applicant-name="data.interview.applicant_name"
						:job-title="data.interview.job_title"
					/>
				</template>
				<div v-else class="flex flex-col gap-4" role="status">
					<div class="flex items-center gap-3">
						<span
							class="flex size-9 items-center justify-center rounded-full bg-surface-green-2 text-ink-green-7"
							aria-hidden="true"
						>
							<span class="lucide-check size-5" />
						</span>
						<span class="flex flex-col">
							<span class="text-lg font-medium text-ink-gray-9"
								>Your feedback for {{ data.interview.applicant_name }} is in</span
							>
							<span class="text-p-sm text-ink-gray-6"
								>It counts toward the score and recommendation on the Evaluation
								tab.</span
							>
						</span>
					</div>
					<div class="flex flex-col rounded-4 border border-outline-gray-1">
						<div
							class="flex items-center gap-3 border-b border-outline-gray-1 px-4 py-3"
						>
							<span class="flex flex-1 flex-col">
								<span class="text-base font-medium text-ink-gray-9"
									>Overall recommendation</span
								>
								<span class="text-sm text-ink-gray-5">
									{{ rated.length }} of
									{{ plural(answers.length, "question") }} rated ·
									{{ data.interview.round ?? data.interview.interview_type }}
								</span>
							</span>
							<VerdictBadge v-if="recommendation" :verdict="recommendation" />
							<span class="text-lg font-medium tabular-nums text-ink-gray-9"
								>{{ score ?? "—"
								}}<span class="text-sm text-ink-gray-5"> / 5</span></span
							>
						</div>
						<ol class="flex flex-col divide-y divide-outline-gray-1">
							<li
								v-for="(answer, index) in rated"
								:key="`${answer.skill}|${answer.question}`"
								class="flex gap-3 px-4 py-2.5"
							>
								<span class="w-8 shrink-0 text-sm tabular-nums text-ink-gray-5"
									>Q{{ index + 1 }}</span
								>
								<span class="flex min-w-0 flex-1 flex-col gap-1">
									<span class="text-p-sm text-ink-gray-8">{{
										answer.question ?? `${answer.skill} as a whole`
									}}</span>
									<span class="text-xs text-ink-gray-5">{{ answer.skill }}</span>
									<span
										v-if="answer.note?.trim()"
										class="whitespace-pre-line text-p-sm text-ink-gray-6"
										>{{ answer.note }}</span
									>
								</span>
								<VerdictBadge v-if="answer.verdict" :verdict="answer.verdict" />
							</li>
						</ol>
						<div
							v-if="comment.trim()"
							class="flex flex-col gap-1 border-t border-outline-gray-1 px-4 py-3"
						>
							<span class="text-xs text-ink-gray-5">Comment</span>
							<p class="whitespace-pre-line text-p-sm text-ink-gray-7">
								{{ comment }}
							</p>
						</div>
					</div>
				</div>
			</div>
		</div>

		<template v-if="data" #actions>
			<div class="flex flex-wrap items-center gap-2">
				<template v-if="step === 'skills'">
					<Button label="Cancel" @click="close" />
					<span
						class="flex-1 text-center text-sm"
						:class="skillsNoteWarn ? 'text-ink-amber-8' : 'text-ink-gray-5'"
						>{{ plural(draft.length, "skill") }} selected · pick 2–5</span
					>
					<Button
						variant="solid"
						label="Next: Questions"
						icon-right="lucide-arrow-right"
						:disabled="!draft.length"
						@click="goQuestions"
					/>
				</template>
				<template v-else-if="step === 'questions'">
					<Button icon-left="lucide-arrow-left" label="Back" @click="step = 'skills'" />
					<span class="flex-1 text-center text-sm text-ink-gray-5">
						{{ plural(questionCount, "question") }} ·
						{{ panelMinutes(formItems({ skills: draft }).length + 1) }} for panelists
					</span>
					<Button
						variant="solid"
						label="Next: Review"
						icon-right="lucide-arrow-right"
						@click="step = 'review'"
					/>
				</template>
				<template v-else-if="step === 'review'">
					<Button
						icon-left="lucide-arrow-left"
						label="Back"
						@click="step = 'questions'"
					/>
					<span class="flex-1 text-center text-sm text-ink-gray-5">{{
						formDirty ? "Unsaved changes" : "No changes"
					}}</span>
					<Button
						variant="solid"
						:label="formDirty ? 'Save and preview' : 'Preview form'"
						:loading="saving"
						:disabled="!draft.length"
						@click="saveAndPreview"
					/>
				</template>
				<template v-else-if="step === 'evaluate'">
					<Button
						v-if="previewing"
						icon-left="lucide-arrow-left"
						label="Back to review"
						@click="step = 'review'"
					/>
					<Button
						v-else-if="data.form.can_edit"
						icon-left="lucide-pencil"
						label="Edit form"
						@click="step = 'review'"
					/>
					<span
						class="flex-1 text-center text-sm"
						:class="
							gap && section >= lastSection && !data.blocker
								? 'text-ink-red-6'
								: 'text-ink-gray-5'
						"
						>{{ evaluateNote }}</span
					>
					<Button
						variant="solid"
						:label="nextLabel"
						:loading="submitting"
						:disabled="
							section >= lastSection &&
							(Boolean(data.blocker) || !data.form.skills.length)
						"
						@click="next"
					/>
				</template>
				<template v-else>
					<Button
						icon-left="lucide-pencil"
						label="Edit feedback"
						@click="step = 'evaluate'"
					/>
					<span class="flex-1 text-center text-sm text-ink-gray-5">
						You can edit it until the interview is decided
					</span>
					<Button variant="solid" label="Done" @click="close" />
				</template>
			</div>
		</template>
	</Dialog>
</template>
