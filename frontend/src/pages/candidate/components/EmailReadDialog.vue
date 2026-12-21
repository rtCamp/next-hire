<script setup lang="ts">
import { Dialog, Spinner } from "frappe-ui";
import { relativeTime } from "../../../data/format";
import EmailBody from "../../../components/activity/EmailBody.vue";
import { useCandidateCall, type FullEmail } from "../utils/api";

const props = defineProps<{ name: string; communication: string | null }>();
const open = defineModel<boolean>("open", { default: false });

const email = useCandidateCall<FullEmail>(
	"get_email",
	() => ({ name: props.name, communication: props.communication }),
	() => open.value && Boolean(props.communication)
);
</script>

<template>
	<Dialog v-model:open="open" :title="email.data?.subject || 'Email'" size="2xl">
		<div v-if="email.pending" class="flex h-24 items-center justify-center">
			<Spinner class="size-4 text-ink-gray-5" aria-label="Loading the email" />
		</div>
		<p v-else-if="email.error" class="text-p-sm text-ink-red-4">
			{{ email.error.message }}
		</p>
		<div v-else-if="email.data" class="flex flex-col gap-3">
			<span class="text-xs text-ink-gray-5">
				From {{ email.data.sender }} &lt;{{ email.data.sender_email }}&gt;
				<template v-if="email.data.recipients"> · To {{ email.data.recipients }}</template>
				· {{ relativeTime(email.data.on) }}
			</span>
			<div class="max-h-[60vh] overflow-y-auto rounded-3 bg-surface-gray-1 p-3">
				<EmailBody :html="email.data.message" />
			</div>
		</div>
	</Dialog>
</template>
