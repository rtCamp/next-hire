<script setup lang="ts">
import { ref, watch } from "vue";
import { Alert, Button, call, Dialog, Textarea, toast } from "frappe-ui";
import { refreshAll } from "../../../data/call";
import { errorMessage } from "../../../data/notify";

const props = defineProps<{ offer: string }>();
const emit = defineEmits<{ done: [emailed: boolean] }>();
const open = defineModel<boolean>("open", { required: true });

const reason = ref("");
const error = ref<string | null>(null);
const saving = ref(false);
watch(open, (value) => {
	if (!value) return;
	reason.value = "";
	error.value = null;
});

async function withdraw() {
	saving.value = true;
	error.value = null;
	try {
		const result = await call<{ emailed: boolean }>("next_hire.api.offers.withdraw_offer", {
			name: props.offer,
			reason: reason.value.trim() || undefined,
		});
		toast.success("Offer withdrawn");
		refreshAll();
		open.value = false;
		emit("done", result.emailed);
	} catch (failure) {
		error.value = errorMessage(failure) || "Could not withdraw the offer";
	} finally {
		saving.value = false;
	}
}
</script>

<template>
	<Dialog v-model:open="open" title="Withdraw this offer?" size="md" :dismissible="!saving">
		<div class="flex flex-col gap-3">
			<p class="text-p-base text-ink-gray-7">
				The offer is cancelled and cannot be sent or accepted. If the candidate already has
				it, you can email them next.
			</p>
			<Textarea
				v-model="reason"
				label="Reason"
				:rows="3"
				placeholder="Optional, kept on the offer"
			/>
			<Alert
				v-if="error"
				theme="red"
				:description="error"
				dismissible
				@dismiss="error = null"
			/>
		</div>
		<template #actions>
			<div class="flex justify-end gap-2">
				<Button label="Keep it" :disabled="saving" @click="open = false" />
				<Button
					variant="solid"
					theme="red"
					label="Withdraw"
					:loading="saving"
					@click="withdraw"
				/>
			</div>
		</template>
	</Dialog>
</template>
