<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { Tooltip } from "frappe-ui";
import { parseDate, siteToday, timeRange } from "../../../data/format";
import { typeColor } from "../../../data/typeColors";
import { minutes, nowMinutes, placeEvents } from "../utils/dates";
import { clock, useScheduleHours } from "../utils/slots";
import type { CalendarEvent } from "../utils/api";

/** A busy time while scheduling: whose (`key`, `who`), when, what (`titles`) and its colors. */
export type Band = {
	key: string;
	who: string;
	titles: string[];
	day: string;
	start: number;
	end: number;
	stripe: string;
	edge: string;
};
type PlacedBand = Band & { lane: number; lanes: number };

const props = withDefaults(
	defineProps<{
		/** The days shown, one column each: one day, or the week. */
		days: string[];
		events: CalendarEvent[];
		selected: string | null;
		/** The time Schedule interview is picking, drawn as a ghost block. */
		draft?: { day: string; start: number | null; duration: number } | null;
		/** Dragging on an empty part of a day picks a time to schedule. */
		canDrag?: boolean;
		/**
		 * While scheduling: when the picked panel and the candidate are busy, drawn as
		 * striped bands behind the interviews. `start` and `end` are minutes of the day.
		 */
		busy?: Band[];
	}>(),
	{ draft: null, canDrag: false, busy: () => [] }
);
const emit = defineEmits<{
	select: [name: string];
	openDay: [iso: string];
	pickTime: [slot: { day: string; start: number; end: number }];
}>();

const HOUR_PX = 48;
// Shorter than this, an event shows its title only.
const LONG_EVENT_MINUTES = 45;

const today = siteToday();
const now = ref(nowMinutes());
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => (timer = setInterval(() => (now.value = nowMinutes()), 60_000)));
onBeforeUnmount(() => clearInterval(timer));

const byDay = computed(() => {
	const map = new Map<string, CalendarEvent[]>(props.days.map((day) => [day, []]));
	for (const event of props.events) map.get(event.date)?.push(event);
	return map;
});

const scheduleHours = useScheduleHours();
const hours = computed(() => {
	let first = Math.floor(scheduleHours.value.start / 60);
	let last = Math.ceil(scheduleHours.value.end / 60);
	for (const event of props.events) {
		if (!event.from_time) continue;
		first = Math.min(first, Math.floor(minutes(event.from_time) / 60));
		const end = event.to_time ? minutes(event.to_time) : minutes(event.from_time) + 60;
		last = Math.max(last, Math.ceil(end / 60));
	}
	return Array.from({ length: Math.min(last, 24) - first }, (_, index) => first + index);
});
const gridStart = computed(() => hours.value[0] * 60);
const gridHeight = computed(() => hours.value.length * HOUR_PX);

const columns = computed(() =>
	props.days.map((day) => {
		const events = byDay.value.get(day) ?? [];
		return {
			day,
			date: parseDate(day),
			count: events.length,
			allDay: events.filter((event) => !event.from_time),
			placed: placeEvents(events),
		};
	})
);
/** Saturday and Sunday columns are shaded, as on the board (not in Day view). */
function isWeekend(date: Date): boolean {
	return date.getDay() === 0 || date.getDay() === 6;
}

const hasAllDay = computed(() => columns.value.some((column) => column.allDay.length));

function hourLabel(hour: number): string {
	const date = new Date();
	date.setHours(hour, 0, 0, 0);
	return date.toLocaleTimeString(undefined, { hour: "numeric" });
}

function top(value: number): string {
	return `${((value - gridStart.value) / 60) * HOUR_PX}px`;
}

const showNow = computed(
	() => now.value >= gridStart.value && now.value <= gridStart.value + hours.value.length * 60
);
// The board's 56px hour column.
const gridColumns = computed(() => `3.5rem repeat(${props.days.length}, minmax(0, 1fr))`);

// Drag to pick a time: press on an empty part of a day, drag, let go. A click picks an hour.
const SNAP = 15;
const CLICK_MINUTES = 60;
const dragging = ref<{ day: string; anchor: number; current: number } | null>(null);
function minutesAt(event: PointerEvent): number {
	const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
	const offset = ((event.clientY - box.top) / HOUR_PX) * 60;
	return Math.round((gridStart.value + offset) / SNAP) * SNAP;
}
function dragStart(day: string, event: PointerEvent) {
	if (!props.canDrag || event.button !== 0 || event.target !== event.currentTarget) return;
	(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
	const at = minutesAt(event);
	dragging.value = { day, anchor: at, current: at };
}
function dragMove(event: PointerEvent) {
	if (dragging.value) dragging.value = { ...dragging.value, current: minutesAt(event) };
}
function dragEnd() {
	const drag = dragging.value;
	dragging.value = null;
	if (!drag) return;
	const start = Math.min(drag.anchor, drag.current);
	const end = Math.max(drag.anchor, drag.current);
	emit("pickTime", {
		day: drag.day,
		start,
		end: end - start < SNAP ? start + CLICK_MINUTES : end,
	});
}
/**
 * One person's overlapping or touching busy times as one band, sorted by start: an
 * interview and its calendar Event, for example, are the same time twice.
 */
function mergeOwn(bands: Band[]): Band[] {
	const sorted = [...bands].sort(
		(a, b) => a.key.localeCompare(b.key) || a.start - b.start || a.end - b.end
	);
	const merged: Band[] = [];
	for (const band of sorted) {
		const last = merged[merged.length - 1];
		if (last && last.key === band.key && band.start <= last.end) {
			last.end = Math.max(last.end, band.end);
			last.titles = [...new Set([...last.titles, ...band.titles])];
		} else merged.push({ ...band });
	}
	return merged.sort((a, b) => a.start - b.start || a.end - b.end);
}

/**
 * A day's bands, each full width unless it overlaps another person's: overlapping
 * bands share the width in lanes, one per person, as events do.
 */
function busyFor(day: string): PlacedBand[] {
	const bands = mergeOwn(props.busy.filter((band) => band.day === day));
	const placed: PlacedBand[] = [];
	let cluster: PlacedBand[] = [];
	let clusterEnd = -1;
	const close = () => {
		const lanes = Math.max(0, ...cluster.map((band) => band.lane)) + 1;
		for (const band of cluster) band.lanes = lanes;
		placed.push(...cluster);
		cluster = [];
	};
	for (const band of bands) {
		if (cluster.length && band.start >= clusterEnd) close();
		// The first lane free at this start.
		const used = new Set(
			cluster.filter((item) => item.end > band.start).map((item) => item.lane)
		);
		let lane = 0;
		while (used.has(lane)) lane++;
		cluster.push({ ...band, lane, lanes: 1 });
		clusterEnd = Math.max(clusterEnd, band.end);
	}
	if (cluster.length) close();
	return placed;
}
// A striped band in the person's color, as busy times read in calendar apps.
function bandStyle(band: PlacedBand) {
	const color = band.stripe;
	return {
		borderLeft: `2px solid ${band.edge}`,
		// One lane per person shown, so two people busy at once both show.
		left: `${(band.lane / band.lanes) * 100}%`,
		width: `${100 / band.lanes}%`,
		top: top(Math.max(band.start, gridStart.value)),
		height: `${
			((Math.min(band.end, gridStart.value + hours.value.length * 60) -
				Math.max(band.start, gridStart.value)) /
				60) *
			HOUR_PX
		}px`,
		backgroundImage: `repeating-linear-gradient(135deg, ${color} 0 3px, transparent 3px 8px)`,
	};
}

function ghostFor(day: string): { start: number; end: number } | null {
	if (dragging.value?.day === day) {
		const start = Math.min(dragging.value.anchor, dragging.value.current);
		const end = Math.max(dragging.value.anchor, dragging.value.current);
		return { start, end: Math.max(end, start + SNAP) };
	}
	if (props.draft?.day === day && props.draft.start != null) {
		return { start: props.draft.start, end: props.draft.start + props.draft.duration };
	}
	return null;
}
</script>

<template>
	<div class="flex min-h-0 flex-1 flex-col">
		<div
			class="grid shrink-0 border-b border-outline-gray-2"
			:style="{ gridTemplateColumns: gridColumns }"
		>
			<span />
			<button
				v-for="column in columns"
				:key="column.day"
				type="button"
				class="flex min-w-0 items-center gap-1.5 overflow-hidden border-s border-outline-gray-1 px-2 pb-1.5 pt-2 text-left hover:bg-surface-gray-1"
				:class="days.length > 1 ? 'max-sm:flex-col max-sm:gap-0.5 max-sm:px-0.5' : ''"
				:aria-label="`Open ${column.date.toLocaleDateString(undefined, {
					dateStyle: 'full',
				})}`"
				@click="emit('openDay', column.day)"
			>
				<span class="text-sm text-ink-gray-5">{{
					column.date.toLocaleDateString(undefined, { weekday: "short" })
				}}</span>
				<span
					class="inline-flex h-6 min-w-6 items-center justify-center rounded-3 px-1 text-base font-medium tabular-nums"
					:class="
						column.day === today
							? 'bg-surface-red-7 text-ink-base dark:text-ink-red-9'
							: 'text-ink-gray-9'
					"
				>
					{{ column.date.getDate() }}
				</span>
				<span
					v-if="column.count"
					class="ms-auto text-xs tabular-nums text-ink-gray-6"
					:class="days.length > 1 ? 'max-sm:hidden' : ''"
				>
					{{ column.count }}
				</span>
			</button>
		</div>

		<div
			v-if="hasAllDay"
			class="grid shrink-0 border-b border-outline-gray-2"
			:style="{ gridTemplateColumns: gridColumns }"
		>
			<span class="px-2 py-1.5 text-right text-xs text-ink-gray-5">No time</span>
			<div
				v-for="column in columns"
				:key="column.day"
				class="flex min-w-0 flex-col gap-1 border-s border-outline-gray-1 p-1"
			>
				<button
					v-for="event in column.allDay"
					:key="event.name"
					type="button"
					class="truncate rounded-2 px-2 py-0.5 text-left text-sm"
					:class="[
						typeColor(event.round).tint,
						event.name === selected ? 'ring-2 ring-inset ring-outline-gray-5' : '',
					]"
					@click="emit('select', event.name)"
				>
					{{ event.applicant_name }}
				</button>
			</div>
		</div>

		<div class="min-h-0 flex-1 overflow-y-auto">
			<div
				class="relative grid"
				:style="{ gridTemplateColumns: gridColumns, height: `${gridHeight}px` }"
			>
				<div class="relative">
					<span
						v-for="hour in hours.slice(1)"
						:key="hour"
						class="absolute right-2 -translate-y-1/2 text-xs text-ink-gray-5"
						:style="{ top: top(hour * 60) }"
					>
						{{ hourLabel(hour) }}
					</span>
				</div>
				<div
					v-for="column in columns"
					:key="column.day"
					class="relative touch-none border-s border-outline-gray-1"
					:class="[
						isWeekend(column.date) && days.length > 1 ? 'bg-surface-gray-1' : '',
						canDrag ? 'cursor-crosshair' : '',
					]"
					:title="canDrag ? 'Drag to schedule an interview' : undefined"
					@pointerdown="dragStart(column.day, $event)"
					@pointermove="dragMove"
					@pointerup="dragEnd"
					@pointercancel="dragging = null"
				>
					<Tooltip
						v-for="(band, index) in busyFor(column.day)"
						:key="`${band.key}-${index}`"
						:text="`${band.who}: ${band.titles.join(', ')} · ${timeRange(
							clock(band.start),
							clock(band.end)
						)}`"
					>
						<div
							class="absolute cursor-help opacity-80"
							:style="bandStyle(band)"
							title=""
						/>
					</Tooltip>
					<div
						v-if="ghostFor(column.day)"
						class="pointer-events-none absolute inset-x-0.5 z-10 rounded-2 border-2 border-dashed border-outline-gray-5 bg-surface-gray-2 px-2 py-1 text-xs text-ink-gray-7"
						:style="{
							top: top(ghostFor(column.day)!.start),
							height: `${((ghostFor(column.day)!.end - ghostFor(column.day)!.start) / 60) * HOUR_PX - 2}px`,
						}"
						aria-hidden="true"
					>
						New interview
					</div>
					<div
						v-for="hour in hours.slice(1)"
						:key="hour"
						class="absolute inset-x-0 border-t border-outline-gray-1"
						:style="{ top: top(hour * 60) }"
					/>
					<button
						v-for="item in column.placed"
						:key="item.event.name"
						type="button"
						class="absolute flex flex-col overflow-hidden rounded-2 py-1 pl-2.5 pr-1.5 text-left"
						:class="[
							typeColor(item.event.round).tint,
							item.event.name === selected
								? 'z-10 ring-2 ring-inset ring-outline-gray-5'
								: 'hover:z-10',
						]"
						:style="{
							top: top(item.start),
							height: `${Math.max(
								((item.end - item.start) / 60) * HOUR_PX - 2,
								18
							)}px`,
							left: `calc(${(item.column / item.columns) * 100}% + 2px)`,
							width: `calc(${100 / item.columns}% - 4px)`,
						}"
						:title="`${item.event.applicant_name} · ${timeRange(
							item.event.from_time,
							item.event.to_time
						)} · ${item.event.round ?? ''}`"
						@click="emit('select', item.event.name)"
					>
						<span
							class="absolute inset-y-0 left-0 w-[3px]"
							:class="typeColor(item.event.round).bar"
						/>
						<span class="truncate text-sm font-medium">{{
							item.event.applicant_name
						}}</span>
						<span
							v-if="item.end - item.start >= LONG_EVENT_MINUTES"
							class="truncate text-xs opacity-80"
						>
							{{ timeRange(item.event.from_time, item.event.to_time) }}
							<template v-if="item.event.round"> · {{ item.event.round }}</template>
						</span>
					</button>
					<div
						v-if="column.day === today && showNow"
						class="pointer-events-none absolute inset-x-0 z-20 border-t-2 border-outline-red-4"
						:style="{ top: top(now) }"
						aria-hidden="true"
					>
						<span
							class="absolute -left-1 -top-[5px] size-2 rounded-full bg-surface-red-7"
						/>
					</div>
				</div>
			</div>
		</div>
	</div>
</template>
