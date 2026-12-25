<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useQueryState } from "../../../data/query";
import { Alert, Button, call, Spinner, toast } from "frappe-ui";
import SectionCard from "../../../components/SectionCard.vue";
import RecordFormBody from "../../../components/settings/RecordFormBody.vue";
import { DocType } from "../../../constants";
import { refreshAll } from "../../../data/call";
import { errorMessage } from "../../../data/notify";
import { useFormScript } from "../../../data/formScripts";
import {
	fetchFrom,
	isMissingIn,
	SAVE_RECORD,
	useRecordEditor,
	useRecordForm,
} from "../../../data/records";

const props = defineProps<{ name: string }>();

const form = useRecordForm(
	() => DocType.JOB_OFFER,
	() => props.name,
	() => true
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
const emit = defineEmits<{ changed: [changed: boolean] }>();
watch(changed, (value) => emit("changed", value), { immediate: true });
const script = useFormScript(() => DocType.JOB_OFFER, values, {
	fields: () => form.data?.fields ?? [],
});

const cards = computed(() => {
	const result: { label: string; groups: typeof groups.value }[] = [];
	for (const group of groups.value) {
		const label = group.tab ?? "Details";
		const shown = { ...group, label: group.label === group.tab ? null : group.label };
		const last = result.at(-1);
		if (last?.label === label) last.groups.push(shown);
		else result.push({ label, groups: [shown] });
	}
	return result;
});

const section = useQueryState("section");
const shown = computed(
	() => cards.value.find((card) => card.label === section.value) ?? cards.value[0]
);
function missingIn(card: typeof cards.value[number]): number {
	return missing.value.filter((field) =>
		card.groups.some((group) => isMissingIn(group.fields, field))
	).length;
}

async function setField(fieldname: string, value: unknown) {
	values.value[fieldname] = value;
	const fetched = await fetchFrom(form.data?.fields ?? [], fieldname, value, values.value);
	if (values.value[fieldname] === value) Object.assign(values.value, fetched);
}

const saving = ref(false);
const error = ref<string | null>(null);
async function save() {
	saving.value = true;
	error.value = null;
	try {
		await call(SAVE_RECORD, {
			doctype: DocType.JOB_OFFER,
			name: props.name,
			values: toSave(),
		});
		markSaved();
		toast.success("Offer saved");
		await form.reload();
		refreshAll();
	} catch (failure) {
		error.value = errorMessage(failure) || "Could not save the offer";
	} finally {
		saving.value = false;
	}
}
function discard() {
	reset();
	error.value = null;
}
</script>

<template>
	<div class="flex flex-col gap-4">
		<p v-if="changed && missing.length" class="text-sm text-ink-red-7">
			Required: {{ missing.map((field) => field.label).join(", ") }}
		</p>
		<Alert
			v-if="error"
			theme="red"
			title="Could not save"
			:description="error"
			dismissible
			@dismiss="error = null"
		/>

		<div v-if="form.pending" class="flex h-60 items-center justify-center">
			<Spinner class="size-5 text-ink-gray-5" aria-label="Loading the offer's fields" />
		</div>
		<p v-else-if="!form.data" class="py-10 text-center text-p-base text-ink-gray-6">
			{{ form.error?.message ?? "Could not load the offer's fields." }}
		</p>
		<template v-else>
			<p v-if="form.data.docstatus" class="text-sm text-ink-gray-5">
				{{
					form.data.docstatus === 1
						? "This offer is sent: only fields allowed after sending can change. Revise it to change the rest."
						: "A cancelled offer cannot change."
				}}
			</p>
			<div class="grid grid-cols-1 items-start gap-4 lg:grid-cols-[13rem_minmax(0,1fr)]">
				<nav
					aria-label="Sections"
					class="flex gap-1 overflow-x-auto lg:sticky lg:top-14 lg:flex-col lg:overflow-visible"
				>
					<button
						v-for="card in cards"
						:key="card.label"
						type="button"
						class="flex shrink-0 items-center justify-between gap-2 rounded-4 px-2.5 py-1.5 text-left text-sm transition-colors"
						:class="
							shown?.label === card.label
								? 'bg-surface-gray-3 font-medium text-ink-gray-9'
								: 'text-ink-gray-6 hover:bg-surface-gray-2'
						"
						:aria-current="shown?.label === card.label ? 'true' : undefined"
						@click="section = card.label"
					>
						{{ card.label }}
						<span
							v-if="missingIn(card)"
							class="rounded-full bg-surface-red-2 px-1.5 text-xs tabular-nums text-ink-red-7"
							:title="`${missingIn(card)} required field(s) to fill`"
							>{{ missingIn(card) }}</span
						>
					</button>
				</nav>
				<SectionCard v-if="shown" :key="shown.label" :title="shown.label">
					<template v-if="editable" #actions>
						<span v-if="changed" class="text-sm text-ink-gray-5">Unsaved changes</span>
						<Button
							v-if="changed"
							label="Discard"
							:disabled="saving"
							@click="discard"
						/>
						<Button
							variant="solid"
							label="Save"
							:loading="saving"
							:disabled="!changed || !ready"
							@click="save"
						/>
					</template>
					<RecordFormBody
						wide
						:groups="shown.groups"
						:values="values"
						:required="required"
						:locked="locked"
						:script="script"
						@set="setField"
						@edited="markEdited"
					/>
				</SectionCard>
			</div>
		</template>
	</div>
</template>
