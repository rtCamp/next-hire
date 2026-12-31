<script setup lang="ts">
import { computed } from "vue";
import { Button, Tooltip } from "frappe-ui";
import UserAvatar from "../../../components/UserAvatar.vue";
import TruncatedText from "./TruncatedText.vue";
import { timeRange, weekdayDate } from "../../../data/format";
import type { Person } from "../../../data/people";
import { isPhone } from "../../../data/screen";
import { minutes } from "../utils/dates";
import { ON_LEAVE, clock, useScheduleHours } from "../utils/slots";
import { useCalendarCall, type Busy } from "../utils/api";

const props = defineProps<{
	day: string;
	/** Minutes from midnight, or null before a time is picked. */
	start: number | null;
	duration: number;
	panel: Person[];
	exclude: string;
}>();
const emit = defineEmits<{ remove: [user: string] }>();
defineSlots<{ add: () => unknown }>();

const busy = useCalendarCall<Busy>(
	"get_busy",
	() => ({
		users: JSON.stringify(props.panel.map((person) => person.user)),
		from_date: props.day,
		to_date: props.day,
		exclude: props.exclude,
	}),
	() => props.panel.length > 0
);

const hours = useScheduleHours();
const span = computed(() => hours.value.end - hours.value.start);
const ticks = computed(() => {
	const list: number[] = [];
	for (
		let hour = Math.ceil(hours.value.start / 60);
		hour < hours.value.end / 60;
		hour += isPhone.value ? 4 : 2
	)
		list.push(hour);
	return list;
});
function hourLabel(hour: number): string {
	const date = new Date();
	date.setHours(hour, 0, 0, 0);
	return date.toLocaleTimeString(undefined, { hour: "numeric" });
}
function place(from: number, to: number) {
	const left = Math.max(from - hours.value.start, 0) / span.value;
	const right = Math.min(to - hours.value.start, span.value) / span.value;
	return { left: `${left * 100}%`, width: `${Math.max(right - left, 0) * 100}%` };
}

const rows = computed(() =>
	props.panel.map((person) => {
		const away = busy.data?.away[person.user]?.includes(props.day) ?? false;
		const blocks = away
			? [{ from: hours.value.start, to: hours.value.end, title: ON_LEAVE }]
			: (busy.data?.busy[person.user] ?? [])
					.filter((block) => block.date === props.day)
					.map((block) => ({
						from: minutes(block.from),
						to: minutes(block.to),
						title: block.title || "Busy",
					}));
		const clash =
			props.start != null &&
			blocks.some(
				(block) => block.from < props.start! + props.duration && block.to > props.start!
			);
		return { person, away, blocks, clash };
	})
);

const STRIPES =
	"bg-[repeating-linear-gradient(135deg,var(--surface-gray-4)_0_3px,var(--surface-gray-3)_3px_6px)]";
</script>

<template>
	<div class="flex flex-col gap-2 rounded-4 border border-outline-gray-1 px-3.5 py-3">
		<div
			class="grid grid-cols-[170px_minmax(0,1fr)] max-sm:grid-cols-[104px_minmax(0,1fr)] gap-2.5 text-xs text-ink-gray-5"
		>
			<span>{{ weekdayDate(day) }} · panel</span>
			<span class="relative h-3.5">
				<span
					v-for="hour in ticks"
					:key="hour"
					class="absolute -translate-x-1/2 whitespace-nowrap"
					:style="{ left: `${((hour * 60 - hours.start) / span) * 100}%` }"
					>{{ hourLabel(hour) }}</span
				>
			</span>
		</div>
		<div
			v-for="row in rows"
			:key="row.person.user"
			class="grid grid-cols-[170px_minmax(0,1fr)] max-sm:grid-cols-[104px_minmax(0,1fr)] items-center gap-2.5"
		>
			<span class="flex min-w-0 items-center gap-1.5">
				<UserAvatar
					:label="row.person.full_name"
					:image="row.person.image ?? undefined"
					size="xs"
				/>
				<TruncatedText
					class="flex-1 text-sm text-ink-gray-8"
					:text="row.person.full_name"
				/>
				<Button
					variant="ghost"
					size="sm"
					icon="lucide-x"
					:class="panel.length > 1 ? '' : 'invisible'"
					:aria-label="`Remove ${row.person.full_name}`"
					title="Remove from panel"
					@click="emit('remove', row.person.user)"
				/>
			</span>
			<span
				class="relative h-5 rounded-1 bg-surface-gray-1"
				:title="row.away ? 'On leave' : undefined"
			>
				<Tooltip
					v-for="(block, index) in row.blocks"
					:key="index"
					:text="`${block.title} · ${timeRange(clock(block.from), clock(block.to))}`"
				>
					<span
						class="absolute inset-y-[3px] cursor-help rounded-1"
						:class="STRIPES"
						:style="place(block.from, block.to)"
					/>
				</Tooltip>
				<span
					v-if="start != null"
					class="absolute inset-y-0 rounded-1 ring-[1.5px] ring-inset"
					:class="
						row.clash
							? 'bg-surface-red-2/60 ring-[color:var(--ink-red-7)]'
							: 'bg-surface-blue-2/55 ring-[color:var(--ink-blue-7)]'
					"
					:style="place(start, start + duration)"
				/>
			</span>
		</div>
		<div class="flex flex-wrap items-center justify-between gap-2">
			<slot name="add" />
			<span class="flex gap-3.5 text-xs text-ink-gray-5">
				<span class="flex items-center gap-1"
					><span class="h-2 w-3 rounded-1" :class="STRIPES" />Busy</span
				>
				<span class="flex items-center gap-1"
					><span
						class="h-2 w-3 rounded-1 ring-[1.5px] ring-inset ring-[color:var(--ink-blue-7)]"
					/>New time</span
				>
				<span class="flex items-center gap-1"
					><span
						class="h-2 w-3 rounded-1 ring-[1.5px] ring-inset ring-[color:var(--ink-red-7)]"
					/>Clash</span
				>
			</span>
		</div>
	</div>
</template>
