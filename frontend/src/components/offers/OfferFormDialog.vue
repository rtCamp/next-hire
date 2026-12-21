<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Alert, Button, call, Dialog, Spinner, toast } from "frappe-ui";
import RecordFormBody from "../settings/RecordFormBody.vue";
import { DocType } from "../../constants";
import { getCall, refreshAll } from "../../data/call";
import { errorMessage } from "../../data/notify";
import { useFormScript } from "../../data/formScripts";
import {
	fetchFrom,
	isMissingIn,
	SAVE_RECORD,
	useRecordEditor,
	useRecordForm,
} from "../../data/records";

const props = defineProps<{
	name: string | null;
	defaults?: Record<string, unknown> | null;
}>();
const emit = defineEmits<{ saved: [name: string] }>();
const open = defineModel<boolean>("open", { default: false });

const OFFER_DEFAULTS = "next_hire.api.candidate.get_offer_defaults";

const form = useRecordForm(
	() => DocType.JOB_OFFER,
	() => props.name,
	() => open.value,
	() => props.defaults ?? undefined
);
const {
	values,
	toSave,
	reset,
	markEdited,
	markSaved,
	editable,
	changed,
	required,
	locked,
	groups,
	missing,
	ready,
} = useRecordEditor(form);
const script = useFormScript(() => DocType.JOB_OFFER, values, {
	isNew: () => !props.name,
	fields: () => form.data?.fields ?? [],
	changed,
	markSaved,
});

const step = ref(0);
const error = ref<string | null>(null);
const busy = ref(false);
const discarding = ref(false);
watch(
	open,
	(isOpen) => {
		if (!isOpen) return;
		reset();
		step.value = 0;
		error.value = null;
		discarding.value = false;
	},
	{ immediate: true }
);

const isNew = computed(() => props.name === null);
const loading = computed(
	() => form.pending || Boolean(form.data && (form.data.name ?? null) !== props.name)
);

const steps = computed(() => {
	const result: { label: string; groups: typeof groups.value }[] = [];
	for (const group of groups.value) {
		const label = group.tab ?? "Details";
		const last = result.at(-1);
		const shown = { ...group, label: group.label === group.tab ? null : group.label };
		if (last?.label === label) last.groups.push(shown);
		else result.push({ label, groups: [shown] });
	}
	return result;
});
const current = computed(() => steps.value[step.value] ?? steps.value[0]);
const missingByStep = computed(() =>
	steps.value.map(
		(item) =>
			missing.value.filter((field) =>
				item.groups.some((group) => isMissingIn(group.fields, field))
			).length
	)
);

async function setField(fieldname: string, value: unknown) {
	values.value[fieldname] = value;
	const fetched = await fetchFrom(form.data?.fields ?? [], fieldname, value, values.value);
	if (values.value[fieldname] === value) Object.assign(values.value, fetched);
	if (fieldname === "job_applicant" && isNew.value && value)
		await fillFromCandidate(String(value));
}

async function fillFromCandidate(applicant: string) {
	try {
		const filled = await getCall<Record<string, unknown>>(OFFER_DEFAULTS, { name: applicant });
		if (values.value.job_applicant !== applicant) return;
		for (const [key, value] of Object.entries(filled))
			if (key in values.value && (key === "job_applicant" || !values.value[key]))
				values.value[key] = value;
		error.value = null;
	} catch (failure) {
		error.value = errorMessage(failure) || "Could not fill the offer from the candidate";
	}
}

async function save() {
	busy.value = true;
	error.value = null;
	try {
		const saved = await call<string>(SAVE_RECORD, {
			doctype: DocType.JOB_OFFER,
			name: props.name ?? undefined,
			values: toSave(),
		});
		markSaved();
		toast.success(isNew.value ? `Created ${saved}` : `Saved ${saved}`);
		refreshAll();
		emit("saved", saved);
		open.value = false;
	} catch (failure) {
		error.value = errorMessage(failure) || "Could not save the offer";
	} finally {
		busy.value = false;
	}
}

function close() {
	if (changed.value && !discarding.value) discarding.value = true;
	else open.value = false;
}
</script>

<template>
	<Dialog
		v-model:open="open"
		:title="isNew ? 'New job offer' : `Edit ${name}`"
		size="4xl"
		:dismissible="!busy && !changed"
	>
		<div
			v-if="loading"
			class="flex h-[min(36rem,calc(100dvh-16rem))] items-center justify-center"
		>
			<Spinner class="size-5 text-ink-gray-5" aria-label="Loading the offer" />
		</div>
		<p v-else-if="!form.data" class="py-10 text-center text-p-base text-ink-gray-6">
			{{ form.error?.message ?? "Could not open the offer." }}
		</p>
		<div v-else class="flex h-[min(36rem,calc(100dvh-16rem))] flex-col gap-4">
			<div class="flex flex-col gap-3">
				<ol class="flex flex-wrap gap-1">
					<li v-for="(item, index) in steps" :key="item.label">
						<button
							type="button"
							class="flex items-center gap-2 rounded-4 px-2 py-1.5 text-sm transition-colors hover:bg-surface-gray-2"
							:class="
								index === step
									? 'font-medium text-ink-gray-9'
									: missingByStep[index]
									? 'text-ink-red-7'
									: 'text-ink-gray-6'
							"
							:aria-current="index === step ? 'step' : undefined"
							:title="
								missingByStep[index]
									? `${missingByStep[index]} required field(s) to fill`
									: undefined
							"
							@click="step = index"
						>
							<span
								class="grid size-5 place-items-center rounded-full text-xs tabular-nums transition-colors"
								:class="
									index === step
										? 'bg-surface-gray-9 text-ink-gray-1'
										: missingByStep[index]
										? 'bg-surface-red-2 text-ink-red-7'
										: 'bg-surface-gray-2 text-ink-gray-6'
								"
								>{{ index + 1 }}</span
							>
							{{ item.label }}
						</button>
					</li>
				</ol>
				<div class="h-1 overflow-hidden rounded-full bg-surface-gray-2" aria-hidden="true">
					<div
						class="h-full rounded-full bg-surface-gray-9 transition-[width] duration-300 ease-out"
						:style="{ width: `${((step + 1) / Math.max(steps.length, 1)) * 100}%` }"
					/>
				</div>
			</div>

			<Alert
				v-if="error"
				theme="red"
				title="Could not save"
				:description="error"
				dismissible
				@dismiss="error = null"
			/>

			<div class="-m-1 min-h-0 flex-1 overflow-y-auto p-1">
				<Transition
					mode="out-in"
					enter-active-class="transition duration-150 ease-out"
					enter-from-class="translate-x-2 opacity-0"
					leave-active-class="transition duration-100 ease-in"
					leave-to-class="-translate-x-2 opacity-0"
				>
					<div v-if="current" :key="step">
						<RecordFormBody
							:groups="current.groups"
							:values="values"
							:required="required"
							:locked="locked"
							:script="script"
							@set="setField"
							@edited="markEdited"
						/>
					</div>
				</Transition>
			</div>
		</div>

		<template #actions>
			<div class="flex w-full flex-wrap items-center gap-2">
				<template v-if="discarding">
					<span class="text-sm text-ink-gray-7">Discard your changes?</span>
					<Button class="ml-auto" label="Keep editing" @click="discarding = false" />
					<Button variant="solid" theme="red" label="Discard" @click="open = false" />
				</template>
				<template v-else>
					<Button
						v-if="step > 0"
						icon-left="lucide-arrow-left"
						label="Back"
						:disabled="busy"
						@click="step--"
					/>
					<span
						class="ml-auto text-sm text-ink-gray-5 max-sm:order-first max-sm:basis-full max-sm:truncate"
						aria-live="polite"
					>
						{{
							loading
								? ""
								: missing.length && editable
								? `Required: ${missing.map((field) => field.label).join(", ")}`
								: changed
								? "Unsaved changes"
								: ""
						}}
					</span>
					<Button label="Close" :disabled="busy" @click="close" />
					<Button
						v-if="step < steps.length - 1"
						icon-right="lucide-arrow-right"
						label="Next"
						@click="step++"
					/>
					<Button
						v-if="editable"
						variant="solid"
						:label="isNew ? 'Create' : 'Save'"
						:loading="busy || loading"
						:disabled="!ready || (!isNew && !changed)"
						@click="save"
					/>
				</template>
			</div>
		</template>
	</Dialog>
</template>
