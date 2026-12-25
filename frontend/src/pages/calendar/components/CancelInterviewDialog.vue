<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Button, Checkbox, Dialog, Textarea } from "frappe-ui";
import { showError } from "../../../data/notify";
import {
	CANDIDATE_EMAIL_SETTING,
	cancelInterview,
	useCalendarCall,
	type CalendarEvent,
	type SchedulingSetup,
} from "../utils/api";
import DialogBody from "../../../components/DialogBody.vue";

const props = defineProps<{ event: CalendarEvent }>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ cancelled: [emailed: boolean] }>();

const reason = ref("");

const emailCandidate = ref(true);
// Without a Candidate Interview Email in Next Hire Settings the candidate gets none.
const setup = useCalendarCall<SchedulingSetup>(
	"get_scheduling_setup",
	undefined,
	() => open.value
);
const canEmailCandidate = computed(() => Boolean(setup.data?.candidate_email));
watch(open, (isOpen) => {
	if (!isOpen) return;
	reason.value = "";
	emailCandidate.value = true;
});

const saving = ref(false);
async function save() {
	if (!reason.value.trim()) return;
	saving.value = true;
	try {
		// The server sends nothing without a template, also while the setup loads.
		await cancelInterview(props.event.name, reason.value.trim(), emailCandidate.value);
		// The Calendar shows the toast, with Undo: this dialog closes now.
		open.value = false;
		emit("cancelled", emailCandidate.value);
	} catch (error) {
		showError(error, "Could not cancel the interview");
	} finally {
		saving.value = false;
	}
}
</script>

<template>
	<Dialog v-model:open="open" title="Cancel interview" :dismissible="!saving">
		<Dialog.Description class="-mt-2 mb-3 text-p-base text-ink-gray-6">
			{{ event.applicant_name }} · {{ event.round }}. The panel gets a cancellation.
		</Dialog.Description>
		<DialogBody>
			<Textarea
				v-model="reason"
				:rows="3"
				placeholder="Why it is cancelled"
				aria-label="Reason"
			/>
			<Checkbox
				v-if="canEmailCandidate"
				v-model="emailCandidate"
				class="mt-3"
				label="Email the candidate that it is cancelled (without the reason)"
			/>
			<p v-else-if="setup.data" class="mt-3 text-sm text-ink-gray-5">
				The candidate gets no email: set a Candidate interview email in
				{{ CANDIDATE_EMAIL_SETTING }}.
			</p>
		</DialogBody>

		<template #actions>
			<div class="flex justify-end gap-2">
				<Button label="Keep it" :disabled="saving" @click="open = false" />
				<Button
					variant="solid"
					theme="red"
					label="Cancel interview"
					:disabled="!reason.trim()"
					:loading="saving"
					@click="save"
				/>
			</div>
		</template>
	</Dialog>
</template>
