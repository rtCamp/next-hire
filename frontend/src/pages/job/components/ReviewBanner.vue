<script setup lang="ts">
import { ref } from "vue";
import { Button, call, toast } from "frappe-ui";
import { showError } from "../../../data/notify";
import type { Job } from "../utils/api";

const props = defineProps<{ job: Job; canEdit?: boolean }>();
const emit = defineEmits<{ changed: []; close: [] }>();

const busy = ref(false);
async function confirm() {
	busy.value = true;
	try {
		await call("next_hire.api.jobs.confirm_job_needed", { name: props.job.name });
		toast.success("Confirmed as still needed");
		emit("changed");
	} catch (error) {
		showError(error, "Could not confirm the job");
	} finally {
		busy.value = false;
	}
}
</script>

<template>
	<section
		v-if="job.approval"
		class="flex flex-wrap items-start justify-between gap-3 rounded-4 border border-outline-amber-2 bg-surface-amber-1 px-4 py-3"
		aria-label="Still needed"
	>
		<div class="flex min-w-0 items-start gap-2.5">
			<span
				class="lucide-calendar-clock mt-0.5 size-4 shrink-0 text-ink-gray-7"
				aria-hidden="true"
			/>
			<div class="flex min-w-0 flex-col gap-1">
				<p class="text-base font-medium text-ink-gray-9">Is this job still needed?</p>
				<p class="text-p-sm text-ink-gray-6">
					It has been open for a while. Confirm it is still needed, or close it. It stays
					open until someone closes it.
				</p>
			</div>
		</div>
		<div v-if="job.approval.is_approver" class="flex flex-wrap items-center gap-2">
			<Button v-if="canEdit" label="Close job" :disabled="busy" @click="emit('close')" />
			<Button variant="solid" label="Still needed" :loading="busy" @click="confirm" />
		</div>
	</section>
</template>
