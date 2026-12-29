<script setup lang="ts">
import { computed, ref } from "vue";
import { Badge, Button } from "frappe-ui";
import UserAvatar from "../../../components/UserAvatar.vue";
import EmailBody from "../../../components/EmailBody.vue";
import FadedScroll from "./FadedScroll.vue";
import { parseDate, shortDate, timeLabel } from "../../../data/format";
import type { Email } from "../utils/api";

const props = defineProps<{
	email: Email;
	sender: string;
	senderImage?: string;
}>();
const emit = defineEmits<{ reply: [all: boolean] }>();

const REMINDER_LABELS = {
	feedback: "Feedback reminder",
	interview: "Interview reminder",
} as const;

function when(value: string): string {
	const date = parseDate(value);
	return `${shortDate(value)} · ${timeLabel(date.toTimeString().slice(0, 5))}`;
}
const open = ref(true);
const snippet = computed(() => (props.email.text ?? "").replace(/\s+/g, " "));
</script>

<template>
	<div class="flex flex-col gap-2 rounded-4 border border-outline-gray-1 px-4 py-3">
		<button
			v-if="!open"
			type="button"
			class="-mx-2 -my-1 flex min-w-0 items-center gap-2.5 rounded-3 px-2 py-1 text-left hover:bg-surface-gray-1 focus-visible:ring-2 focus-visible:ring-outline-gray-3"
			:aria-label="`Open the email from ${sender}: ${email.subject || snippet}`"
			:aria-expanded="false"
			@click="open = true"
		>
			<UserAvatar
				:label="sender"
				:seed="email.sender_email"
				:image="senderImage"
				size="sm"
			/>
			<span class="w-28 shrink-0 truncate text-base font-medium text-ink-gray-9">{{
				sender
			}}</span>
			<span class="min-w-0 flex-1 truncate text-base text-ink-gray-6">
				<span v-if="email.subject" class="text-ink-gray-8">{{ email.subject }}</span>
				<template v-if="email.subject && snippet"> · </template>{{ snippet }}
			</span>
			<span class="shrink-0 text-xs tabular-nums text-ink-gray-5">{{
				shortDate(email.on)
			}}</span>
		</button>

		<template v-else>
			<div class="flex items-start gap-2.5">
				<UserAvatar
					:label="sender"
					:seed="email.sender_email"
					:image="senderImage"
					size="lg"
				/>
				<div class="flex min-w-0 flex-1 flex-col gap-0.5">
					<span class="flex flex-wrap items-center gap-x-2 gap-y-1">
						<span class="truncate font-medium text-ink-gray-9">{{ sender }}</span>
						<Badge
							size="sm"
							:theme="email.sent ? 'gray' : 'blue'"
							:label="email.sent ? 'Sent' : 'Received'"
						/>
						<Badge
							v-if="email.reminder"
							size="sm"
							theme="amber"
							:label="REMINDER_LABELS[email.reminder]"
						/>
						<span class="ms-auto text-xs tabular-nums text-ink-gray-5">{{
							when(email.on)
						}}</span>
					</span>
					<span class="truncate text-xs text-ink-gray-5">
						To {{ email.recipients || "—"
						}}<template v-if="email.cc"> · Cc {{ email.cc }}</template>
					</span>
				</div>
				<Button
					variant="ghost"
					size="sm"
					icon="lucide-chevron-up"
					tooltip="Fold"
					:aria-label="`Fold the email from ${sender}`"
					:aria-expanded="true"
					@click="open = false"
				/>
			</div>
			<span v-if="email.subject" class="text-base font-medium text-ink-gray-8">{{
				email.subject
			}}</span>

			<!-- The email as sent, scrolling on its own past 20rem. -->
			<FadedScroll class="max-h-80">
				<EmailBody :html="email.html" />
			</FadedScroll>

			<!-- A reminder went to the panel about an interview: nothing to answer here. -->
			<div v-if="!email.reminder" class="flex justify-end gap-1">
				<Button
					size="sm"
					icon-left="lucide-reply"
					label="Reply"
					@click="emit('reply', false)"
				/>
				<Button
					size="sm"
					icon-left="lucide-reply-all"
					label="Reply all"
					@click="emit('reply', true)"
				/>
			</div>
		</template>
	</div>
</template>
