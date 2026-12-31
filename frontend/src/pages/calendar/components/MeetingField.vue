<script setup lang="ts">
import { computed } from "vue";
import { Select, TextInput } from "frappe-ui";
import CopyButton from "../../../components/CopyButton.vue";
import MeetingLogo from "./MeetingLogo.vue";
import { MEETING_TYPES, type MeetingType } from "../utils/api";

/**
 * Where the interview happens: a meeting type and its link. For a type in `auto`, the
 * link may be left empty and Next Hire makes the meeting (Google Meet with the invite,
 * Zoom through frappe_appointment); else HR pastes it.
 */
const props = withDefaults(defineProps<{ row?: boolean; auto?: MeetingType[] }>(), {
	row: false,
	auto: () => [],
});
const type = defineModel<MeetingType | null>("type", { required: true });
const detail = defineModel<string>("detail", { required: true });

const NONE = "__none__";
const options = [
	{ label: "Not set", value: NONE },
	...MEETING_TYPES.map((item) => ({ label: item.label, value: item.value })),
];
const selected = computed({
	get: () => type.value ?? NONE,
	set: (value: string) => (type.value = value === NONE ? null : (value as MeetingType)),
});
const current = computed(() => MEETING_TYPES.find((item) => item.value === type.value));
const made = computed(() => Boolean(type.value && props.auto.includes(type.value)));
const placeholder = computed(() =>
	made.value ? "Leave empty to create one" : current.value?.placeholder
);
const hint = computed(() => {
	if (!made.value || detail.value.trim()) return "The link goes in the invite";
	return type.value === "zoom"
		? "Frappe Appointment creates the Zoom meeting"
		: "Google creates the Meet link with the invite";
});

const NO_MEETING_TEXT =
	"No meeting type: the invite has no link, so this is an in-person or in-office interview. Pick a meeting type for a video interview.";
</script>

<template>
	<div
		v-if="row"
		class="grid grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] gap-3 max-sm:grid-cols-1"
	>
		<div class="flex flex-col gap-1.5">
			<span class="text-sm text-ink-gray-7">Meeting type</span>
			<Select v-model="selected" :options="options" aria-label="Meeting type">
				<template #item-prefix="{ item }">
					<MeetingLogo :type="String(item.value)" />
				</template>
			</Select>
		</div>
		<div v-if="current" class="flex min-w-0 flex-col gap-1.5">
			<span class="text-sm text-ink-gray-7">Meeting link</span>
			<span class="flex gap-1.5">
				<TextInput
					v-model="detail"
					:placeholder="placeholder"
					class="min-w-0 flex-1"
					aria-label="Meeting link"
				>
					<template #prefix>
						<MeetingLogo :type="type" />
					</template>
				</TextInput>
				<CopyButton v-if="detail" :text="detail" aria-label="Copy link" />
			</span>
			<span class="text-xs text-ink-gray-5">{{ hint }}</span>
		</div>
		<p v-else class="flex items-start gap-1.5 self-end text-xs text-ink-amber-8">
			<span class="lucide-triangle-alert mt-px size-3.5 shrink-0" aria-hidden="true" />
			{{ NO_MEETING_TEXT }}
		</p>
	</div>

	<div v-else class="flex flex-col gap-1.5">
		<span class="text-sm text-ink-gray-6">Meeting type</span>
		<Select v-model="selected" :options="options" aria-label="Meeting type">
			<template #item-prefix="{ item }">
				<MeetingLogo :type="String(item.value)" />
			</template>
		</Select>
		<TextInput
			v-if="current"
			v-model="detail"
			:placeholder="placeholder"
			aria-label="Meeting link"
		/>
		<span v-if="current" class="text-sm text-ink-gray-5">{{ hint }}</span>
		<p v-else class="flex items-start gap-1.5 text-xs text-ink-amber-8">
			<span class="lucide-triangle-alert mt-px size-3.5 shrink-0" aria-hidden="true" />
			{{ NO_MEETING_TEXT }}
		</p>
	</div>
</template>
