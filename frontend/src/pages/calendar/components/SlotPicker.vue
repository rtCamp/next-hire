<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Button, Dropdown, Select, Spinner, toast } from "frappe-ui";
import { boot } from "../../../data/boot";
import {
	isoDate,
	longDate,
	parseDate,
	siteToday,
	timeRange,
	weekdayDate,
} from "../../../data/format";
import { useCalendarCall, type Busy } from "../utils/api";
import {
	DURATIONS,
	STRIP_DAYS,
	PASSED_TEXT,
	clock,
	freeCount,
	hasPassed,
	slotsFor,
	useScheduleHours,
	workingDays,
	type Slot,
} from "../utils/slots";

const props = withDefaults(
	defineProps<{
		/** The panel's user IDs. */
		users: string[];
		/** Their names, for "Harish is busy". */
		names: Record<string, string>;
		applicant?: string | null;
		applicantName?: string | null;
		/** The interview being moved, left out of everyone's busy times. */
		exclude?: string | null;
		variant?: "panel" | "modal";
		/** The moved interview's own start, which may have passed when it is under way. */
		ownStart?: { day: string; start: number } | null;
	}>(),
	{ applicant: null, applicantName: null, exclude: null, variant: "panel", ownStart: null }
);
const day = defineModel<string>("day", { required: true });
/** Minutes from midnight, or null before a time is picked. */
const start = defineModel<number | null>("start", { required: true });
const duration = defineModel<number>("duration", { required: true });
/** Who is busy at the picked time, by name, for the Reschedule summary. */
const clash = defineModel<string[]>("clash", { default: () => [] });

const stripDays = computed(() => (props.variant === "modal" ? STRIP_DAYS + 1 : STRIP_DAYS));

const today = siteToday();
const firstDay = ref(workingDays(day.value < today ? today : day.value, 1)[0]);
const strip = computed(() => workingDays(firstDay.value, stripDays.value));
watch(day, (value) => {
	if (!strip.value.includes(value)) firstDay.value = workingDays(value, 1)[0];
});

function move(step: 1 | -1) {
	if (step === 1) {
		firstDay.value = workingDays(strip.value[strip.value.length - 1], 2)[1];
		return;
	}
	// Back one page, never before today.
	let first = firstDay.value;
	for (let count = 0; count < stripDays.value; count++) {
		const date = parseDate(first);
		do date.setDate(date.getDate() - 1);
		while (date.getDay() === 0 || date.getDay() === 6);
		if (isoDate(date) < today) break;
		first = isoDate(date);
	}
	firstDay.value = first;
}
const canGoBack = computed(() => firstDay.value > workingDays(today, 1)[0]);

const hours = useScheduleHours();
const busy = useCalendarCall<Busy>(
	"get_busy",
	() => ({
		users: JSON.stringify(props.users),
		// The strip holds working days only: a weekend day picked on the calendar is
		// added, so its times show who is busy too.
		from_date: day.value < strip.value[0] ? day.value : strip.value[0],
		to_date:
			day.value > strip.value[strip.value.length - 1]
				? day.value
				: strip.value[strip.value.length - 1],
		applicant: props.applicant ?? undefined,
		exclude: props.exclude ?? undefined,
	}),
	() => props.users.length > 0 || Boolean(props.applicant)
);

const days = computed(() =>
	strip.value.map((iso) => ({
		iso,
		date: parseDate(iso),
		free: freeCount(iso, duration.value, props.users, busy.data, hours.value),
	}))
);

const showAll = ref(false);
const slots = computed(() =>
	slotsFor(day.value, duration.value, props.users, busy.data, hours.value)
);
const shown = computed(() =>
	showAll.value ? slots.value : slots.value.filter((slot) => !slot.busy.length)
);

function busyNames(slot: Slot): string[] {
	return slot.busy.map((user) =>
		user === "candidate" ? props.applicantName || "Candidate" : props.names[user] ?? user
	);
}
function busyText(slot: Slot): string {
	if (!slot.busy.length) return "Everyone free";
	const who = busyNames(slot);
	return `${who.join(", ")} ${who.length > 1 ? "are" : "is"} busy`;
}
watch(
	() => slots.value.find((slot) => slot.start === start.value),
	(slot) => (clash.value = slot ? busyNames(slot) : []),
	{ immediate: true }
);

const rangeText = computed(() => {
	const first = parseDate(strip.value[0]);
	const last = parseDate(strip.value[strip.value.length - 1]);
	const short = { month: "short", day: "numeric" } as const;
	return `${first.toLocaleDateString(undefined, short)} – ${last.toLocaleDateString(
		undefined,
		short
	)}`;
});
/** The site's time zone, as the times are in it ("IST"). */
const zone = (() => {
	try {
		return (
			new Intl.DateTimeFormat(undefined, { timeZone: boot.timeZone, timeZoneName: "short" })
				.formatToParts(new Date())
				.find((part) => part.type === "timeZoneName")?.value ?? ""
		);
	} catch {
		return "";
	}
})();

const durationOptions = DURATIONS.map((minutes) => ({
	label: `${minutes} min`,
	value: String(minutes),
}));
// Panel members whose Google Calendar is not connected: their own Google meetings are
// unknown, so a time can look free when it is not. Named under the times, and in a
// toast when one is added to the panel.
const unconnected = computed(() =>
	props.users.filter((user) => busy.data?.calendars?.[user] === false)
);
watch(unconnected, (now, before) => {
	const added = now.filter((user) => !before.includes(user));
	if (!added.length) return;
	const who = added.map((user) => props.names[user] ?? user).join(", ");
	toast.info(
		`${who} ${
			added.length > 1 ? "have" : "has"
		} not connected Google Calendar, so only their interviews and leave count as busy.`
	);
});
const unconnectedText = computed(() => {
	const names = unconnected.value.map((user) => props.names[user] ?? user);
	if (!names.length) return "";
	const who =
		names.length > 2
			? `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`
			: names.join(" and ");
	return `${who} ${
		names.length > 1 ? "have" : "has"
	} not connected Google Calendar: only their interviews and leave count as busy.`;
});

const durationMenu = computed(() =>
	DURATIONS.map((minutes) => ({
		label: `${minutes} min`,
		icon: minutes === duration.value ? "lucide-check" : undefined,
		onClick: () => (duration.value = minutes),
	}))
);
const passed = computed(
	() =>
		start.value != null &&
		!(props.ownStart?.day === day.value && props.ownStart.start === start.value) &&
		hasPassed(day.value, start.value)
);
/** The picked day and time, as the New event board shows it above the strip. */
const whenText = computed(() =>
	start.value == null
		? `${longDate(day.value)} · pick a time`
		: `${longDate(day.value)} · ${timeRange(
				clock(start.value),
				clock(start.value + duration.value)
		  )}`
);
const durationText = computed({
	get: () => String(duration.value),
	set: (value: string) => (duration.value = Number(value)),
});
</script>

<template>
	<div v-if="variant === 'modal'" class="flex flex-col gap-5">
		<div class="flex flex-col gap-2">
			<div class="flex items-center justify-between gap-2 max-sm:flex-wrap">
				<span class="flex items-center gap-1.5 whitespace-nowrap text-sm">
					<span class="text-ink-gray-7">Pick a day</span>
					<span class="text-ink-gray-5">· {{ rangeText }}</span>
					<Spinner
						v-if="busy.fetching"
						class="size-3.5 text-ink-gray-5"
						aria-label="Loading free times"
					/>
				</span>
				<span class="flex items-center gap-2">
					<span class="text-sm text-ink-gray-5">Duration</span>
					<Select
						v-model="durationText"
						:options="durationOptions"
						size="sm"
						class="w-24"
						aria-label="Duration"
					/>
					<span class="flex">
						<Button
							variant="ghost"
							icon="lucide-chevron-left"
							aria-label="Earlier days"
							:disabled="!canGoBack"
							@click="move(-1)"
						/>
						<Button
							variant="ghost"
							icon="lucide-chevron-right"
							aria-label="Later days"
							@click="move(1)"
						/>
					</span>
				</span>
			</div>
			<div class="grid grid-cols-6 gap-1.5 max-sm:grid-cols-3">
				<button
					v-for="item in days"
					:key="item.iso"
					type="button"
					class="flex flex-col items-center gap-0.5 rounded-4 px-1.5 py-2"
					:class="
						item.iso === day
							? 'bg-surface-gray-10 text-ink-base dark:text-ink-gray-1'
							: 'bg-surface-gray-1 text-ink-gray-8 ring-1 ring-inset ring-outline-gray-1 hover:bg-surface-gray-2'
					"
					:aria-pressed="item.iso === day"
					@click="day = item.iso"
				>
					<span class="text-xs opacity-75">{{
						item.date.toLocaleDateString(undefined, { weekday: "short" })
					}}</span>
					<span class="text-lg font-medium tabular-nums">{{ item.date.getDate() }}</span>
					<span
						class="text-xs"
						:class="
							!item.free
								? 'text-ink-red-7'
								: item.iso === day
								? ''
								: 'text-ink-green-7'
						"
						>{{ item.free ? `${item.free} free` : "Busy" }}</span
					>
				</button>
			</div>
		</div>

		<div class="flex flex-col gap-2">
			<div class="flex items-center justify-between gap-2 max-sm:flex-wrap">
				<span class="text-sm text-ink-gray-7">{{
					showAll
						? `All start times · ${duration} min`
						: "Suggested times when the panel is free"
				}}</span>
				<span class="flex items-center gap-2.5">
					<span v-if="zone" class="text-sm text-ink-gray-5">{{ zone }}</span>
					<Button
						variant="ghost"
						size="sm"
						:label="showAll ? 'Show suggestions' : 'Show all times'"
						@click="showAll = !showAll"
					/>
				</span>
			</div>
			<div
				class="grid gap-1.5"
				:class="
					showAll ? 'grid-cols-6 max-sm:grid-cols-4' : 'grid-cols-3 max-sm:grid-cols-2'
				"
			>
				<button
					v-for="slot in shown"
					:key="slot.start"
					type="button"
					class="flex items-center gap-2 rounded-4 text-left"
					:class="[
						showAll ? 'justify-center px-1 py-1.5' : 'px-2.5 py-2',
						slot.start === start
							? 'bg-surface-blue-1 text-ink-gray-9 ring-[1.5px] ring-inset ring-[color:var(--ink-blue-7)]'
							: slot.busy.length
							? 'bg-surface-gray-1 text-ink-gray-5 ring-1 ring-inset ring-outline-gray-1'
							: 'bg-surface-base text-ink-gray-8 ring-1 ring-inset ring-outline-gray-2 hover:bg-surface-gray-1',
					]"
					:title="busyText(slot)"
					:aria-pressed="slot.start === start"
					@click="start = slot.start"
				>
					<span
						v-if="!showAll"
						class="size-3.5 shrink-0 rounded-full"
						:class="
							slot.start === start
								? 'border-4 border-[color:var(--ink-blue-7)] bg-surface-base'
								: 'border border-outline-gray-4'
						"
						aria-hidden="true"
					/>
					<span class="flex min-w-0 flex-col gap-px">
						<span
							class="whitespace-nowrap text-base font-medium tabular-nums max-sm:whitespace-normal"
							>{{
								showAll
									? timeRange(clock(slot.start), null)
									: timeRange(clock(slot.start), clock(slot.end))
							}}</span
						>
						<span
							v-if="!showAll"
							class="truncate text-xs"
							:class="slot.busy.length ? 'text-ink-amber-8' : 'text-ink-green-7'"
							>{{ busyText(slot) }}</span
						>
					</span>
				</button>
			</div>
			<p
				v-if="!shown.length && !busy.pending"
				class="rounded-4 bg-surface-gray-1 p-3 text-sm text-ink-gray-6"
			>
				No time works for the whole panel on this day. Try another day, a shorter duration,
				or remove a panelist.
			</p>
			<p v-if="unconnectedText" class="flex items-start gap-1.5 text-xs text-ink-amber-8">
				<span class="lucide-triangle-alert mt-px size-3.5 shrink-0" aria-hidden="true" />
				{{ unconnectedText }}
			</p>
		</div>
	</div>

	<!-- The New event board: "Date and time" with the length, the picked time, a day strip, times. -->
	<div v-else class="flex flex-col gap-2.5">
		<div class="flex items-center justify-between">
			<span class="flex items-center gap-2 text-sm text-ink-gray-7">
				Date and time
				<Spinner
					v-if="busy.fetching"
					class="size-3.5 text-ink-gray-5"
					aria-label="Loading free times"
				/>
			</span>
			<Dropdown :options="durationMenu" align="end">
				<Button
					variant="ghost"
					size="sm"
					class="-me-1.5"
					:aria-label="`Length, ${duration} min`"
				>
					<template #prefix>
						<span class="lucide-clock size-3.5 text-ink-gray-5" aria-hidden="true" />
					</template>
					{{ duration }} min
					<template #suffix>
						<span
							class="lucide-chevron-down size-3.5 text-ink-gray-5"
							aria-hidden="true"
						/>
					</template>
				</Button>
			</Dropdown>
		</div>

		<div class="flex flex-col gap-0.5 rounded-3 bg-surface-gray-1 px-2.5 py-2">
			<span class="text-base font-medium text-ink-gray-9">{{ whenText }}</span>
			<span v-if="passed" class="flex items-center gap-1 text-xs text-ink-red-7">
				<span class="lucide-circle-alert size-3 shrink-0" aria-hidden="true" />
				{{ PASSED_TEXT }}
			</span>
			<span
				v-else-if="start != null"
				class="flex items-center gap-1 text-xs"
				:class="clash.length ? 'text-ink-amber-8' : 'text-ink-green-7'"
			>
				<span
					:class="clash.length ? 'lucide-clock' : 'lucide-check'"
					class="size-3 shrink-0"
					aria-hidden="true"
				/>
				{{
					clash.length
						? `${clash.join(", ")} ${
								clash.length > 1 ? "are" : "is"
						  } busy at this time`
						: "Everyone is free at this time"
				}}
			</span>
		</div>

		<div class="relative">
			<div class="grid grid-cols-5 gap-1">
				<button
					v-for="item in days"
					:key="item.iso"
					type="button"
					class="flex flex-col items-center rounded-3 py-1.5"
					:class="
						item.iso === day
							? 'bg-surface-gray-10 text-ink-base dark:text-ink-gray-1'
							: 'bg-surface-gray-1 text-ink-gray-8 ring-1 ring-inset ring-outline-gray-1 hover:bg-surface-gray-2'
					"
					:aria-pressed="item.iso === day"
					@click="day = item.iso"
				>
					<span class="text-2xs font-medium opacity-75">{{
						item.iso === today
							? "Today"
							: item.date.toLocaleDateString(undefined, { weekday: "short" })
					}}</span>
					<span class="text-base font-medium tabular-nums">{{
						item.date.getDate()
					}}</span>
					<span
						class="text-2xs font-medium"
						:class="
							item.iso === day
								? 'opacity-80'
								: item.free
								? 'text-ink-green-7'
								: 'text-ink-red-7'
						"
						>{{ item.free ? `${item.free} free` : "Busy" }}</span
					>
				</button>
			</div>
			<!-- The board's arrows: small round buttons on the strip's edges. Back hides at today. -->
			<button
				v-if="canGoBack"
				type="button"
				class="absolute -left-2.5 top-1/2 z-10 flex size-6 -translate-y-1/2 items-center justify-center rounded-full bg-surface-elevation-2 text-ink-gray-7 shadow-sm ring-1 ring-outline-gray-2 hover:bg-surface-gray-2"
				aria-label="Earlier days"
				@click="move(-1)"
			>
				<span class="lucide-chevron-left size-3.5" aria-hidden="true" />
			</button>
			<button
				type="button"
				class="absolute -right-2.5 top-1/2 z-10 flex size-6 -translate-y-1/2 items-center justify-center rounded-full bg-surface-elevation-2 text-ink-gray-7 shadow-sm ring-1 ring-outline-gray-2 hover:bg-surface-gray-2"
				aria-label="Later days"
				@click="move(1)"
			>
				<span class="lucide-chevron-right size-3.5" aria-hidden="true" />
			</button>
		</div>

		<div class="mt-0.5 flex items-center justify-between">
			<span class="text-xs text-ink-gray-5">{{
				showAll ? "All start times" : `Free times on ${weekdayDate(day)}`
			}}</span>
			<button
				type="button"
				class="text-xs text-ink-gray-7 underline underline-offset-2"
				@click="showAll = !showAll"
			>
				{{ showAll ? "Free only" : "All times" }}
			</button>
		</div>
		<div class="grid gap-1.5" :class="showAll ? 'grid-cols-3' : 'grid-cols-2'">
			<button
				v-for="slot in shown"
				:key="slot.start"
				type="button"
				class="h-7 whitespace-nowrap rounded-3 px-1.5 text-sm tabular-nums"
				:class="
					slot.start === start
						? 'bg-surface-blue-2 text-ink-blue-7 ring-[1.5px] ring-inset ring-[color:var(--ink-blue-7)]'
						: slot.busy.length
						? 'bg-surface-gray-1 text-ink-gray-6 line-through ring-1 ring-inset ring-outline-gray-1'
						: 'bg-surface-base text-ink-gray-8 ring-1 ring-inset ring-outline-gray-2 hover:bg-surface-gray-1'
				"
				:title="busyText(slot)"
				:aria-pressed="slot.start === start"
				@click="start = slot.start"
			>
				{{
					showAll
						? timeRange(clock(slot.start), null)
						: timeRange(clock(slot.start), clock(slot.end))
				}}
			</button>
		</div>
		<p
			v-if="!shown.length && !busy.pending"
			class="rounded-3 bg-surface-gray-1 px-2.5 py-2 text-sm text-ink-gray-6"
		>
			No free time left for this panel. Try another day or show all times.
		</p>
		<p v-if="unconnectedText" class="flex items-start gap-1.5 text-xs text-ink-amber-8">
			<span class="lucide-triangle-alert mt-px size-3.5 shrink-0" aria-hidden="true" />
			{{ unconnectedText }}
		</p>
		<span class="text-xs text-ink-gray-5">
			Times update as you change interviewers or the candidate. You can also drag on the
			calendar.
		</span>
	</div>
</template>
