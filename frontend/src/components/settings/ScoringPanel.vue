<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Button, Select, Spinner, Switch, TextInput, toast } from "frappe-ui";
import FieldListPicker from "./FieldListPicker.vue";
import PageMessage from "../PageMessage.vue";
import SettingsField from "./SettingsField.vue";
import SettingsFooter from "./SettingsFooter.vue";
import SettingsPage from "./SettingsPage.vue";
import SettingsSection from "./SettingsSection.vue";
import { AiProvider } from "../../constants";
import {
	saveScoring,
	testScoring,
	useScoring,
	type ScoringState,
	type ScoringValues,
	type SendableField,
} from "../../data/scoring";
import { errorMessage, showError } from "../../data/notify";
import { boot } from "../../data/boot";

/**
 * Settings, Match scoring: a language model scores how well each candidate fits their
 * job, next to the skills match. The provider (Claude through Anthropic's SDK, or any
 * OpenAI-compatible API), the model, the key and how much the AI assessment counts; then the
 * job and candidate fields sent, and the JSON the model gets. The key never comes back
 * from the server: an empty key field keeps the saved one.
 */
const DEFAULT_CLAUDE_MODEL = "claude-opus-5-5";
const DEFAULT_BASE_URL = "https://api.openai.com/v1";
const PROVIDERS = [
	{ label: "Anthropic (Claude)", value: AiProvider.ANTHROPIC },
	{ label: "OpenAI-compatible API", value: AiProvider.OPENAI },
];
// How much the AI assessment counts next to the skills match, which counts 1.
const WEIGHTS = [
	{ label: "Less than the skills match", value: "0.5" },
	{ label: "Same as the skills match", value: "1" },
	{ label: "More than the skills match", value: "2" },
];

const state = useScoring();

const NEAR_LIMIT = 0.8;
const usage = computed(() => {
	const calls = state.data?.calls_today ?? 0;
	const limit = state.data?.daily_limit ?? null;
	const share = limit ? Math.min(calls / limit, 1) : 0;
	const reached = limit !== null && calls >= limit;
	return {
		calls,
		limit,
		reached,
		left: limit === null ? null : Math.max(limit - calls, 0),
		width: `${share * 100}%`,
		...(reached
			? { bar: "bg-surface-red-6", track: "bg-surface-red-2", tone: "text-ink-red-6" }
			: share >= NEAR_LIMIT
			? { bar: "bg-surface-amber-6", track: "bg-surface-amber-1", tone: "text-ink-amber-8" }
			: {
					bar: "bg-surface-green-7",
					track: "bg-surface-green-1",
					tone: "text-ink-green-7",
			  }),
	};
});
const form = ref<ScoringValues>(valuesOf(null));

function valuesOf(data: ScoringState | null): ScoringValues {
	const provider = data?.provider ?? AiProvider.ANTHROPIC;
	return {
		enabled: Boolean(data?.enabled),
		provider,
		base_url: data?.base_url || DEFAULT_BASE_URL,
		model: data?.model || (provider === AiProvider.ANTHROPIC ? DEFAULT_CLAUDE_MODEL : ""),
		weight: data?.weight || 1,
		api_key: "",
		daily_limit: data?.daily_limit ?? null,
		max_tokens: data?.max_tokens ?? null,
		job_fields: [...(data?.job_fields ?? [])],
		candidate_fields: [...(data?.candidate_fields ?? [])],
	};
}
watch(
	() => state.data,
	(data) => (form.value = valuesOf(data)),
	{ immediate: true }
);

const canWrite = computed(() => Boolean(state.data?.can_write));
const canTest = computed(() => Boolean(state.data?.can_test));
// The provider and the API address: the workers send candidate data there, so only a
// System Manager (`can_test`) changes them; HR Managers set the rest.
const options = computed(() => state.data?.options ?? { job: [], candidate: [] });
const changed = computed(
	() => JSON.stringify(form.value) !== JSON.stringify(valuesOf(state.data))
);
const isClaude = computed(() => form.value.provider === AiProvider.ANTHROPIC);
const baseUrl = computed(() => form.value.base_url.trim().replace(/\/+$/, ""));
// A saved key is only kept for the provider and API address it was saved for.
const keepsKey = computed(
	() =>
		Boolean(state.data?.has_api_key) &&
		form.value.provider === state.data?.provider &&
		(isClaude.value || baseUrl.value === (state.data?.base_url ?? ""))
);
const connectable = computed(
	() =>
		Boolean(form.value.model.trim()) &&
		(isClaude.value
			? Boolean(form.value.api_key || keepsKey.value)
			: /^https?:\/\/\S+$/.test(baseUrl.value))
);
const ready = computed(() => !form.value.enabled || connectable.value);

const weightOptions = computed(() => {
	const value = String(form.value.weight);
	return WEIGHTS.some((option) => option.value === value)
		? WEIGHTS
		: [...WEIGHTS, { label: `Weight ${value}`, value }];
});

function onProvider(value: unknown) {
	const provider = value === AiProvider.OPENAI ? AiProvider.OPENAI : AiProvider.ANTHROPIC;
	if (provider === form.value.provider) return;
	// A Claude model ID means nothing to another API, and the other way round.
	const model = form.value.model.trim();
	form.value = {
		...form.value,
		provider,
		model:
			provider === AiProvider.ANTHROPIC
				? model || DEFAULT_CLAUDE_MODEL
				: model.startsWith("claude-")
				? ""
				: model,
	};
}

// The JSON the model gets, with the picked fields' labels and placeholder values.
function sample(fields: string[], options: SendableField[]): Record<string, string> {
	const labels = new Map(options.map((field) => [field.fieldname, field.label]));
	return Object.fromEntries(fields.map((field) => [labels.get(field) ?? field, "…"]));
}
const preview = computed(() =>
	JSON.stringify(
		{
			job: sample(form.value.job_fields, options.value.job),
			candidate: sample(form.value.candidate_fields, options.value.candidate),
		},
		null,
		2
	)
);

const testing = ref(false);
async function test() {
	testing.value = true;
	try {
		await testScoring({
			provider: form.value.provider,
			base_url: baseUrl.value,
			model: form.value.model.trim(),
			api_key: form.value.api_key,
		});
		toast.success(`${form.value.model.trim()} answered`);
	} catch (error) {
		showError(error, "Match scoring did not connect");
	} finally {
		testing.value = false;
	}
}

const saving = ref(false);
const error = ref<string | null>(null);
watch(form, () => (error.value = null), { deep: true });
async function save() {
	saving.value = true;
	try {
		const { rescored } = await saveScoring({
			...form.value,
			base_url: baseUrl.value,
			model: form.value.model.trim(),
		});
		toast.success(
			rescored ? "Saved. Candidates are scored again in the background." : "Saved"
		);
		await state.reload();
	} catch (failure) {
		error.value = errorMessage(failure) || "Could not save Match scoring";
	} finally {
		saving.value = false;
	}
}
</script>

<template>
	<SettingsPage
		title="Match scoring"
		description="Score how well each candidate fits their job with AI, next to the skills match."
	>
		<div v-if="state.pending" class="flex justify-center py-10">
			<Spinner class="size-5 text-ink-gray-5" aria-label="Loading" />
		</div>
		<PageMessage
			v-else-if="!state.data"
			icon="lucide-sparkles"
			title="Could not load Match scoring"
			:description="state.error?.message ?? 'Try again.'"
		>
			<Button label="Try again" @click="state.reload()" />
		</PageMessage>
		<template v-else>
			<SettingsSection title="AI scoring">
				<div
					v-if="state.data.enabled"
					class="flex flex-col gap-2 rounded-4 border border-outline-gray-2 px-3.5 py-3"
				>
					<div class="flex items-center justify-between gap-3">
						<span class="text-sm text-ink-gray-6">Model calls today</span>
						<span class="text-xs text-ink-gray-5"
							>Resets at midnight<template v-if="boot.timeZone">
								({{ boot.timeZone }})</template
							></span
						>
					</div>
					<div class="flex items-baseline gap-1.5" aria-live="polite">
						<span class="text-2xl font-semibold tabular-nums text-ink-gray-9">{{
							usage.calls
						}}</span>
						<span v-if="usage.limit" class="text-base tabular-nums text-ink-gray-5"
							>of {{ usage.limit }}</span
						>
						<span
							class="ms-auto text-sm tabular-nums"
							:class="usage.limit === null ? 'text-ink-gray-6' : usage.tone"
							>{{
								usage.limit === null
									? "No daily limit"
									: usage.reached
									? "Limit reached"
									: `${usage.left} left`
							}}</span
						>
					</div>
					<div
						v-if="usage.limit"
						class="h-1.5 overflow-hidden rounded-full transition-colors duration-500"
						:class="usage.track"
						role="progressbar"
						aria-label="Model calls today"
						:aria-valuenow="usage.calls"
						aria-valuemin="0"
						:aria-valuemax="usage.limit"
					>
						<div
							class="h-full rounded-full transition-[width,background-color] duration-500"
							:class="usage.bar"
							:style="{ width: usage.width }"
						/>
					</div>
					<p class="text-xs text-ink-gray-5">
						<template v-if="usage.reached"
							>New and changed candidates keep their last score until tomorrow.
						</template>
						A candidate is sent only when their data or the job changed. Retries of
						failed calls are not counted.
					</p>
				</div>
				<label class="flex items-center justify-between gap-3">
					<span class="flex flex-col gap-0.5">
						<span class="text-base text-ink-gray-8">Score candidates with AI</span>
						<span class="text-sm text-ink-gray-5"
							>Each candidate gets an AI assessment next to the skills match, with
							the requirements met and missing, a one-line reason and a summary. It
							only advises: it never moves or rejects a candidate.</span
						>
					</span>
					<Switch v-model="form.enabled" :disabled="!canWrite" />
				</label>
			</SettingsSection>

			<SettingsSection
				title="Provider"
				description="The API that scores, and how much its score counts."
			>
				<template v-if="canTest" #actions>
					<Button
						label="Test connection"
						icon-left="lucide-plug-zap"
						:loading="testing"
						:disabled="!connectable"
						@click="test"
					/>
				</template>
				<div class="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
					<SettingsField
						label="Provider"
						:description="
							isClaude
								? 'Claude, through Anthropic\'s official SDK. The answer follows a fixed JSON schema.'
								: 'OpenAI, Azure OpenAI, OpenRouter, or a self-hosted Ollama or vLLM.'
						"
					>
						<Select
							:model-value="form.provider"
							:options="PROVIDERS"
							:disabled="!canWrite || !canTest"
							@update:model-value="onProvider"
						/>
					</SettingsField>
					<SettingsField
						v-if="!isClaude"
						label="API base URL"
						description="For a self-hosted Ollama: http://<host>:11434/v1"
						required
					>
						<TextInput
							v-model="form.base_url"
							:placeholder="DEFAULT_BASE_URL"
							:disabled="!canWrite || !canTest"
						/>
					</SettingsField>
					<SettingsField
						label="Model"
						:description="
							isClaude ? 'A Claude model ID.' : 'The model\'s name at that API.'
						"
						required
					>
						<TextInput v-model="form.model" :disabled="!canWrite" />
					</SettingsField>
					<SettingsField
						label="API key"
						:required="isClaude && !keepsKey"
						:description="
							keepsKey
								? 'A key is saved. Leave empty to keep it.'
								: isClaude
								? 'From the Anthropic Console (console.anthropic.com).'
								: 'Leave empty for an API that needs no key, such as a local Ollama.'
						"
					>
						<TextInput
							v-model="form.api_key"
							type="password"
							autocomplete="off"
							:placeholder="keepsKey ? '••••••••' : ''"
							:disabled="!canWrite"
						/>
					</SettingsField>
					<SettingsField
						label="Daily limit of model calls"
						description="Over every job, including comments drafted from interview notes. Reused answers and retries do not count. Empty means no limit."
					>
						<TextInput
							:model-value="form.daily_limit ?? ''"
							type="number"
							min="0"
							:disabled="!canWrite"
							@update:model-value="
								(text: string) =>
									(form.daily_limit = text === '' ? null : Math.max(0, Math.floor(Number(text))) || null)
							"
						/>
					</SettingsField>
					<SettingsField
						v-if="isClaude"
						label="Max tokens"
						description="The most tokens Claude may use per candidate, its thinking included, up to 128000. Only the tokens used are billed."
					>
						<TextInput
							:model-value="form.max_tokens ?? ''"
							type="number"
							min="1"
							max="128000"
							:disabled="!canWrite"
							@update:model-value="
								(text: string) =>
									(form.max_tokens = text === '' ? null : Math.min(128000, Math.max(0, Math.floor(Number(text)))) || null)
							"
						/>
					</SettingsField>
					<SettingsField
						label="AI assessment counts"
						description="The match score is the weighted mean of the skills match and the AI assessment."
					>
						<Select
							:model-value="String(form.weight)"
							:options="weightOptions"
							:disabled="!canWrite"
							@update:model-value="(value) => (form.weight = Number(value) || 1)"
						/>
					</SettingsField>
				</div>
			</SettingsSection>

			<SettingsSection
				title="Job fields sent"
				description="Job Opening fields the model gets as the job, in this order. Empty fields are left out."
			>
				<FieldListPicker
					v-model="form.job_fields"
					label="Job fields sent"
					:options="options.job"
					:disabled="!canWrite"
				/>
			</SettingsSection>

			<SettingsSection
				title="Candidate fields sent"
				description="Job Applicant fields the model gets as the candidate. Name, email and phone fields cannot be picked, and the candidate's name, email and phone are removed from text. A candidate is scored only when one of these text fields has a value."
			>
				<FieldListPicker
					v-model="form.candidate_fields"
					label="Candidate fields sent"
					:options="options.candidate"
					:disabled="!canWrite"
				/>
			</SettingsSection>

			<SettingsSection
				title="What the model gets"
				description="One JSON object, keyed by field label. A list field, such as Required Skills, is a list."
			>
				<pre
					class="overflow-x-auto rounded-4 bg-surface-gray-1 p-3 font-mono text-sm text-ink-gray-8"
					>{{ preview }}</pre
				>
			</SettingsSection>
		</template>
	</SettingsPage>
	<SettingsFooter
		:editable="canWrite"
		:changed="changed"
		:ready="ready"
		:saving="saving"
		:error="error"
		@cancel="form = valuesOf(state.data)"
		@save="save"
	/>
</template>
