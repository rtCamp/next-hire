<script setup lang="ts">
import { ref, watch } from "vue";
import { Button, Dialog, Textarea } from "frappe-ui";
import { offerAction } from "../utils/api";

const props = defineProps<{ offer: string; to: string | null }>();
const open = defineModel<boolean>("open", { required: true });

const note = ref("");
const missing = ref(false);
const saving = ref(false);
watch(open, (value) => {
	if (value) {
		note.value = "";
		missing.value = false;
	}
});

async function send() {
	if (!note.value.trim()) {
		missing.value = true;
		return;
	}
	saving.value = true;
	try {
		if (
			await offerAction(
				"send_back",
				{ name: props.offer, note: note.value },
				"Offer sent back"
			)
		)
			open.value = false;
	} finally {
		saving.value = false;
	}
}
</script>

<template>
	<Dialog
		v-model:open="open"
		:title="to ? `Send back to ${to}` : 'Send back'"
		size="md"
		:dismissible="!saving"
	>
		<Textarea
			v-model="note"
			label="Note"
			:rows="3"
			placeholder="Say what to change"
			:error="missing ? 'Say what to change' : undefined"
			@update:model-value="missing = false"
		/>
		<p class="mt-3 text-p-sm text-ink-gray-5">
			The offer goes back for changes. Asking again starts the approval from the first step.
		</p>
		<template #actions>
			<div class="flex justify-end gap-2">
				<Button label="Cancel" :disabled="saving" @click="open = false" />
				<Button variant="solid" label="Send back" :loading="saving" @click="send" />
			</div>
		</template>
	</Dialog>
</template>
