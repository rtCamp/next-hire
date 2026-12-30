<script setup lang="ts">
import { computed } from "vue";
import { Tooltip } from "frappe-ui";
import UserAvatar from "./UserAvatar.vue";

const props = withDefaults(
	defineProps<{
		/**
		 * `accepted` adds a green ring: the person accepted the calendar invite.
		 * `unknown`: an address that is no user or employee, shown gray.
		 */
		people: {
			key: string;
			name: string;
			image?: string | null;
			accepted?: boolean;
			unknown?: boolean;
			note?: string;
		}[];
		/** How many people show before the "+N" bubble. */
		max?: number;
		/** The total, when there are more people than `people` holds. */
		total?: number;
		size?: "sm" | "md";
	}>(),
	{ max: 3, total: undefined, size: "sm" }
);

const shown = computed(() => props.people.slice(0, props.max));
const more = computed(() => (props.total ?? props.people.length) - shown.value.length);
</script>

<template>
	<span class="isolate flex shrink-0">
		<Tooltip
			v-for="(person, index) in shown"
			:key="person.key"
			:text="
				person.note
					? `${person.name} · ${person.note}`
					: person.unknown
					? `${person.name} · Not a user or employee`
					: person.accepted
					? `${person.name} · accepted`
					: person.name
			"
		>
			<span
				class="relative flex shrink-0 cursor-pointer rounded-full transition-transform duration-150 ease-out hover:z-10 hover:-translate-y-0.5 hover:scale-110 motion-reduce:transition-none motion-reduce:hover:transform-none"
				:class="index ? '-ml-2' : ''"
			>
				<UserAvatar
					:label="person.name"
					:image="person.image ?? undefined"
					:theme="person.unknown ? 'gray' : undefined"
					:size="size"
					:class="
						person.accepted
							? 'ring-2 ring-outline-green-5 ring-offset-1 ring-offset-[color:var(--nh-card-bg,var(--surface-base))]'
							: 'ring-2 ring-[var(--nh-card-bg,var(--surface-base))]'
					"
				/>
				<span v-if="person.accepted" class="sr-only">Accepted the invite</span>
			</span>
		</Tooltip>
		<span
			v-if="more > 0"
			class="relative -ml-2 flex items-center justify-center rounded-full bg-surface-gray-3 text-2xs font-semibold text-ink-gray-7 ring-2 ring-[var(--nh-card-bg,var(--surface-base))]"
			:class="size === 'md' ? 'size-6' : 'size-5'"
		>
			+{{ more }}
		</span>
	</span>
</template>
