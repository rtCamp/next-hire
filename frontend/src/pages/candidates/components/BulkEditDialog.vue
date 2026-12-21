<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Button, call, Checkbox, Dialog, Select, Spinner, TabButtons, toast } from "frappe-ui";
import SettingsField from "../../../components/settings/SettingsField.vue";
import {
	BULK_UPDATE,
	forgetCandidateLists,
	GET_BULK_OPTIONS,
	type BulkOptions,
	type BulkResult,
} from "../../../data/candidates";
import { JobApplicantStatus } from "../../../constants";
import { STAGE_EMAILS_SKIPPED } from "../../../data/applicant";
import { plural } from "../../../data/format";
import { showError } from "../../../data/notify";

/**
 * Sets the status or the stage of the checked candidates, like careers' Desk "Edit
 * Status & Stage". Each candidate is saved on its own, so a stage that is not in a
 * candidate's job fails for that candidate only.
 */
const props = defineProps<{ names: string[] }>();
const emit = defineEmits<{ done: [changed: number] }>();
const open = defineModel<boolean>("open", { default: false });

type Field = "status" | "custom_nh_stage";
const field = ref<Field>("custom_nh_stage");
const value = ref<string | null>(null);
const sendEmails = ref(true);
const fieldOptions = [
	{ label: "Stage", value: "custom_nh_stage" },
	{ label: "Status", value: "status" },
];

const options = ref<BulkOptions | null>(null);
const loading = ref(false);
async function load() {
	loading.value = true;
	options.value = null;
	try {
		options.value = await call<BulkOptions>(GET_BULK_OPTIONS, { names: props.names });
	} catch (error) {
		showError(error, "Could not load the stages");
		open.value = false;
	} finally {
		loading.value = false;
	}
}
watch(open, (isOpen) => {
	if (!isOpen) return;
	field.value = "custom_nh_stage";
	value.value = null;
	sendEmails.value = true;
	load();
});
watch(field, () => (value.value = null));
const stageHasEmail = computed(
	() =>
		field.value === "custom_nh_stage" &&
		(options.value?.stages.find((row) => row.stage === value.value)?.has_email ?? false)
);

const valueOptions = computed(() => {
	const data = options.value;
	if (!data) return [];
	if (field.value === "status")
		// Rejecting needs a reason: the Reject action does it.
		return data.statuses
			.filter((status) => status !== JobApplicantStatus.REJECTED)
			.map((status) => ({ label: status, value: status }));
	return data.stages.map((row) => ({
		label:
			row.candidates === data.total
				? row.stage
				: `${row.stage} (${row.candidates} of ${data.total} can move)`,
		value: row.stage,
	}));
});

const saving = ref(false);
async function apply() {
	if (!value.value) return;
	saving.value = true;
	try {
		const result = await call<BulkResult & { changed: string[]; emails_skipped: number }>(
			BULK_UPDATE,
			{
				names: props.names,
				field: field.value,
				value: value.value,
				send_emails: sendEmails.value && stageHasEmail.value ? 1 : 0,
			}
		);
		if (result.changed.length)
			toast.success(`${plural(result.changed.length, "candidate")} updated`);
		if (result.emails_skipped) toast.warning(STAGE_EMAILS_SKIPPED);
		if (result.failed.length)
			showError(
				result.failed.map((row) => `${row.name}: ${row.error}`).join(" "),
				`Could not update ${plural(result.failed.length, "candidate")}`
			);
		forgetCandidateLists();
		emit("done", result.changed.length);
		open.value = false;
	} catch (error) {
		showError(error, "Could not update the candidates");
	} finally {
		saving.value = false;
	}
}
</script>

<template>
	<Dialog v-model:open="open" title="Edit candidates" size="md" :dismissible="!saving">
		<Dialog.Description class="-mt-2 mb-4 text-p-base text-ink-gray-6">
			Set the stage or the status of {{ plural(names.length, "candidate") }}.
		</Dialog.Description>
		<div v-if="loading" class="flex h-32 items-center justify-center">
			<Spinner class="size-5 text-ink-gray-5" aria-label="Loading the stages" />
		</div>
		<div v-else-if="options" class="flex flex-col gap-4">
			<SettingsField label="Field" group>
				<TabButtons v-model="field" :options="fieldOptions" aria-label="Field" />
			</SettingsField>
			<SettingsField :label="field === 'status' ? 'Status' : 'Stage'" required>
				<Select
					v-model="value"
					:options="valueOptions"
					:placeholder="
						field === 'status'
							? 'Pick a status'
							: valueOptions.length
							? 'Pick a stage'
							: 'Their jobs have no stages'
					"
				/>
			</SettingsField>
			<label
				v-if="field === 'custom_nh_stage'"
				class="flex items-start gap-2 text-p-base text-ink-gray-8"
			>
				<Checkbox
					class="mt-0.5"
					:model-value="sendEmails && stageHasEmail"
					:disabled="!stageHasEmail"
					@update:model-value="(checked) => (sendEmails = Boolean(checked))"
				/>
				<span class="flex flex-col">
					<span>Send the stage emails</span>
					<span v-if="value && !stageHasEmail" class="text-p-sm text-ink-gray-5">
						This stage sends no emails. Set them on the job's Stages.
					</span>
				</span>
			</label>
		</div>
		<template #actions>
			<div class="flex justify-end gap-2">
				<Button label="Cancel" :disabled="saving" @click="open = false" />
				<Button
					variant="solid"
					label="Apply"
					:loading="saving"
					:disabled="!value"
					@click="apply"
				/>
			</div>
		</template>
	</Dialog>
</template>
