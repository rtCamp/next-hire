<script setup lang="ts">
import { computed, ref, watch } from "vue";
import {
	Button,
	call,
	Checkbox,
	DatePicker,
	Dialog,
	Select,
	Spinner,
	TimePicker,
	toast,
} from "frappe-ui";
import SettingsField from "../../../components/settings/SettingsField.vue";
import {
	BULK_SCHEDULE,
	forgetCandidateLists,
	GET_BULK_OPTIONS,
	type BulkOptions,
	type BulkResult,
} from "../../../data/candidates";
import { plural, siteNow } from "../../../data/format";
import { showError } from "../../../data/notify";

/**
 * Moves the checked candidates to an interview stage and schedules its Interview, as
 * careers' Desk "Schedule Interview" did. Entering a stage with an Interview Type
 * creates the Interview; this sets its date and times.
 */
const props = defineProps<{ names: string[] }>();
const emit = defineEmits<{ done: [scheduled: number] }>();
const open = defineModel<boolean>("open", { default: false });

const stage = ref<string | null>(null);
const date = ref<string>("");
const from = ref<string>("10:00");
const to = ref<string>("11:00");
const sendEmails = ref(true);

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
	stage.value = null;
	date.value = "";
	now.value = siteNow();
	sendEmails.value = true;
	load();
});

const stageHasEmail = computed(
	() => options.value?.stages.find((row) => row.stage === stage.value)?.has_email ?? false
);

// Only stages that create an Interview can be scheduled.
const stageOptions = computed(() => {
	const data = options.value;
	if (!data) return [];
	return data.stages
		.filter((row) => row.interview_types.length)
		.map((row) => ({
			label: `${row.stage} · ${row.interview_types.join(", ")}${
				row.candidates === data.total ? "" : ` (${row.candidates} of ${data.total})`
			}`,
			value: row.stage,
		}));
});

// The site's clock when the dialog opened: an interview cannot start in the past.
const now = ref(siteNow());
const past = computed(() => {
	if (!date.value) return false;
	if (date.value !== now.value.date) return date.value < now.value.date;
	const [hours, minutes] = from.value.split(":").map(Number);
	return hours * 60 + minutes <= now.value.minutes;
});

const ready = computed(() =>
	Boolean(stage.value && date.value && from.value < to.value && !past.value)
);

const saving = ref(false);
async function schedule() {
	if (!ready.value) return;
	saving.value = true;
	try {
		const result = await call<BulkResult & { scheduled: unknown[] }>(BULK_SCHEDULE, {
			names: props.names,
			stage: stage.value,
			scheduled_on: date.value,
			from_time: `${from.value}:00`,
			to_time: `${to.value}:00`,
			send_emails: sendEmails.value && stageHasEmail.value ? 1 : 0,
		});
		if (result.scheduled.length)
			toast.success(`${plural(result.scheduled.length, "interview")} scheduled`);
		if (result.failed.length)
			showError(
				result.failed.map((row) => `${row.name}: ${row.error}`).join(" "),
				`Could not schedule ${plural(result.failed.length, "candidate")}`
			);
		forgetCandidateLists();
		emit("done", result.scheduled.length);
		open.value = false;
	} catch (error) {
		showError(error, "Could not schedule the interviews");
	} finally {
		saving.value = false;
	}
}
</script>

<template>
	<Dialog v-model:open="open" title="Schedule interviews" size="md" :dismissible="!saving">
		<Dialog.Description class="-mt-2 mb-4 text-p-base text-ink-gray-6">
			Move {{ plural(names.length, "candidate") }} to an interview stage, with the interview
			on one date and time.
		</Dialog.Description>
		<div v-if="loading" class="flex h-32 items-center justify-center">
			<Spinner class="size-5 text-ink-gray-5" aria-label="Loading the stages" />
		</div>
		<div v-else-if="options" class="flex flex-col gap-4">
			<SettingsField
				label="Stage"
				required
				description="Stages of their jobs that have an Interview Type."
			>
				<Select
					v-model="stage"
					:options="stageOptions"
					:placeholder="
						stageOptions.length ? 'Pick a stage' : 'No stage has an interview'
					"
				/>
			</SettingsField>
			<SettingsField label="Date" required>
				<DatePicker v-model="date" :min="now.date" placeholder="Pick a date" />
			</SettingsField>
			<div class="grid grid-cols-2 gap-4">
				<SettingsField
					label="From"
					required
					:description="past ? 'This time has passed.' : undefined"
				>
					<TimePicker v-model="from" :interval="15" />
				</SettingsField>
				<SettingsField
					label="To"
					required
					:description="from >= to ? 'Ends after it starts.' : undefined"
				>
					<TimePicker v-model="to" :interval="15" />
				</SettingsField>
			</div>
			<label class="flex items-start gap-2 text-p-base text-ink-gray-8">
				<Checkbox
					class="mt-0.5"
					:model-value="sendEmails && stageHasEmail"
					:disabled="!stageHasEmail"
					@update:model-value="(checked) => (sendEmails = Boolean(checked))"
				/>
				<span class="flex flex-col">
					<span>Send the stage emails</span>
					<span v-if="stage && !stageHasEmail" class="text-p-sm text-ink-gray-5">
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
					label="Schedule"
					:loading="saving"
					:disabled="!ready"
					@click="schedule"
				/>
			</div>
		</template>
	</Dialog>
</template>
