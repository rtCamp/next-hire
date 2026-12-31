<script setup lang="ts">
import { computed, ref, watch } from "vue";
import {
	Badge,
	Breadcrumbs,
	Button,
	PageHeader,
	Popover,
	Spinner,
	TabButtons,
	toast,
} from "frappe-ui";
import DebouncedInput from "../../components/DebouncedInput.vue";
import PhoneToolbar from "../../components/PhoneToolbar.vue";
import RefreshButton from "../../components/RefreshButton.vue";
import EmptyState from "../../components/state/EmptyState.vue";
import AgendaView from "./components/AgendaView.vue";
import SchedulingLinksDialog from "./components/SchedulingLinksDialog.vue";
import CalendarSidebar from "./components/CalendarSidebar.vue";
import EventPanel from "./components/EventPanel.vue";
import GoogleSyncStatus from "./components/GoogleSyncStatus.vue";
import NewEventPanel from "./components/NewEventPanel.vue";
import MonthView from "./components/MonthView.vue";
import WeekView, { type Band } from "./components/WeekView.vue";
import { ON_LEAVE } from "./utils/slots";
import { busyColors, busyHues } from "../../data/avatarTheme";
import WhoMenu, { type Who } from "./components/WhoMenu.vue";
import { useQueryJson, useQueryState } from "../../data/query";
import { boot, canWrite } from "../../data/boot";
import { DocType } from "../../constants";
import { longDate, parseDate, plural, siteToday, timeLabel } from "../../data/format";
import { showError } from "../../data/notify";
import { isNarrow, isPhone } from "../../data/screen";
import type { Person } from "../../data/people";
import {
	restoreInterview,
	undoReschedule,
	useCalendarCall,
	type Action,
	type Actions,
	type Busy,
	type CalendarEvent,
	type Events,
	type Tracker,
	type TrackerGroup,
	type TrackerRow,
} from "./utils/api";
import {
	AGENDA_DAYS,
	VIEWS,
	daysBetween,
	isIsoDay,
	minutes,
	step,
	viewRange,
	type CalendarView,
} from "./utils/dates";

const today = siteToday();

const viewParam = useQueryState<CalendarView | "">("view", "", VIEWS);
const defaultView = computed<CalendarView>(() => (isPhone.value ? "day" : "week"));
const view = computed({
	get: () => viewParam.value || defaultView.value,
	// A phone writes its view, so a link shows the same view on any screen.
	set: (value: CalendarView) =>
		(viewParam.value = !isPhone.value && value === "week" ? "" : value),
});
const dateParam = useQueryState("date");
const day = computed({
	get: () => (isIsoDay(dateParam.value) ? dateParam.value : today),
	set: (value: string) => (dateParam.value = value === today ? "" : value),
});
const weekends = useQueryState<"" | "1">("weekends", "", ["", "1"]);
const who = useQueryState<Who>("who", "all", ["all", "mine"]);
const people = useQueryJson<string[]>("people", []);
const hidden = useQueryJson<string[]>("hide", []);
const search = useQueryState("q");
const selected = useQueryState("event");
// Schedule interview: the panel is open (`new=1`), for the candidate in `applicant`.
const scheduling = useQueryState<"" | "1">("new", "", ["", "1"]);
const scheduleFor = useQueryState("applicant");
const scheduleType = ref<string | null>(null);
const scheduleApplicant = computed({
	get: () => scheduleFor.value || null,
	set: (value: string | null) => (scheduleFor.value = value ?? ""),
});
const canSchedule = canWrite(DocType.INTERVIEW) && canWrite(DocType.JOB_APPLICANT);
const TRACKER_GROUPS: TrackerGroup[] = ["needs_time", "waiting", "declined", "confirmed"];
const linksGroup = useQueryState<TrackerGroup | "">("links", "", ["", ...TRACKER_GROUPS]);
const linksOpen = computed({
	get: () => Boolean(linksGroup.value),
	set: (value: boolean) => (linksGroup.value = value ? linksGroup.value || "needs_time" : ""),
});
const trackerGroup = computed({
	get: () => linksGroup.value || "needs_time",
	set: (value: TrackerGroup) => (linksGroup.value = value),
});
const tracker = useCalendarCall<Tracker>("get_tracker", undefined, () => linksOpen.value);

const schedulePanel = ref<Person[]>([]);
const busyHidden = ref<string[]>([]);
const CANDIDATE_KEY = "candidate";

const range = computed(() => viewRange(view.value, day.value));
const events = useCalendarCall<Events>("get_events", () => ({
	from_date: range.value.from,
	to_date: range.value.to,
}));
const actions = useCalendarCall<Actions>("get_actions");

const loaded = computed(() => events.data?.events ?? []);

const weekDays = computed(() => {
	if (view.value === "day") return [day.value];
	const days = daysBetween(range.value.from, range.value.to);
	return weekends.value ? days : days.slice(0, 5);
});

const showsBusy = computed(
	() =>
		Boolean(scheduling.value) &&
		(view.value === "day" || view.value === "week") &&
		(schedulePanel.value.length > 0 || Boolean(scheduleFor.value))
);
const busy = useCalendarCall<Busy>(
	"get_busy",
	() => ({
		users: JSON.stringify(schedulePanel.value.map((person) => person.user)),
		from_date: weekDays.value[0],
		to_date: weekDays.value[weekDays.value.length - 1],
		applicant: scheduleFor.value || undefined,
	}),
	() => showsBusy.value
);
const DAY_END = 24 * 60;
// Each person's busy times in their own color (`busyHues`: the avatar's, unless an
// earlier interviewer has it), the candidate's in gray. Who is shown is picked in the
// Schedule interview panel.
const busyBands = computed<Band[]>(() => {
	const data = busy.data;
	if (!showsBusy.value || !data) return [];
	const visible = (key: string) => !busyHidden.value.includes(key);
	const hues = busyHues(schedulePanel.value.map((person) => person.full_name));
	const bands: Band[] = [];
	// A block that is one of the person's own interviews on the grid (the interview, or
	// its calendar Event) adds nothing: the interview shows there already. Interviews
	// the filters hide still count, so their time still shows as busy.
	const onGrid = (block: { date: string; from: string; to: string }, user: string | null) => {
		const start = minutes(block.from);
		const end = minutes(block.to);
		return shown.value.some(
			(event) =>
				event.date === block.date &&
				event.from_time &&
				event.to_time &&
				minutes(event.from_time) <= start &&
				minutes(event.to_time) >= end &&
				(user
					? event.panel.some((person) => person.user === user)
					: event.job_applicant === scheduleFor.value)
		);
	};
	schedulePanel.value.forEach((person, index) => {
		if (!visible(person.user)) return;
		const colors = busyColors(hues[index]);
		const band = (day: string, start: number, end: number, title: string) =>
			bands.push({
				key: person.user,
				who: person.full_name,
				titles: [title],
				day,
				start,
				end,
				...colors,
			});
		for (const block of data.busy[person.user] ?? [])
			if (!onGrid(block, person.user))
				band(block.date, minutes(block.from), minutes(block.to), block.title || "Busy");
		for (const date of data.away[person.user] ?? []) band(date, 0, DAY_END, ON_LEAVE);
	});
	if (scheduleFor.value && visible(CANDIDATE_KEY))
		for (const block of data.candidate.filter((item) => !onGrid(item, null)))
			bands.push({
				key: CANDIDATE_KEY,
				who: "Candidate",
				titles: [block.title || "Interview"],
				day: block.date,
				start: minutes(block.from),
				end: minutes(block.to),
				...busyColors("gray"),
			});
	return bands;
});

const inView = computed(() => {
	if (view.value !== "day" && view.value !== "week") return loaded.value;
	const days = new Set(weekDays.value);
	return loaded.value.filter((event) => days.has(event.date));
});

function onPanel(event: CalendarEvent, users: string[]): boolean {
	return event.panel.some((person) => users.includes(person.user));
}

const scoped = computed(() => {
	const text = search.value.toLowerCase();
	return inView.value.filter((event) => {
		if (people.value.length && !onPanel(event, people.value)) return false;
		if (!people.value.length && who.value === "mine" && !onPanel(event, [boot.user ?? ""]))
			return false;
		if (!text) return true;
		return [
			event.applicant_name,
			event.job_title,
			event.round,
			event.interview_type,
			event.stage,
		]
			.filter(Boolean)
			.some((value) => (value as string).toLowerCase().includes(text));
	});
});
const shown = computed(() =>
	scoped.value.filter((event) => !hidden.value.includes(event.round ?? ""))
);

const types = computed(() => {
	const counts = new Map<string, number>();
	for (const event of scoped.value) {
		const type = event.round ?? "";
		counts.set(type, (counts.get(type) ?? 0) + 1);
	}
	return [...counts]
		.map(([type, count]) => ({ type, count }))
		.filter((item) => item.type)
		.sort((a, b) => b.count - a.count || a.type.localeCompare(b.type));
});

const whoOptions = computed(() => {
	const counts = new Map<string, Person & { count: number }>();
	for (const event of inView.value) {
		for (const person of event.panel) {
			const entry = counts.get(person.user) ?? { ...person, count: 0 };
			entry.count++;
			counts.set(person.user, entry);
		}
	}
	return [...counts.values()].sort(
		(a, b) => b.count - a.count || a.full_name.localeCompare(b.full_name)
	);
});
const whoCounts = computed(() => ({
	all: inView.value.length,
	mine: inView.value.filter((event) => onPanel(event, [boot.user ?? ""])).length,
}));

const selectedEvent = computed(
	() => loaded.value.find((event) => event.name === selected.value) ?? null
);

const title = computed(() => {
	const from = parseDate(range.value.from);
	const to = parseDate(range.value.to);
	if (view.value === "day") return from.toLocaleDateString(undefined, { dateStyle: "full" });
	if (view.value === "month") {
		return parseDate(day.value).toLocaleDateString(undefined, {
			month: "long",
			year: "numeric",
		});
	}
	const short = { month: "short", day: "numeric" } as const;
	const last = view.value === "week" && !weekends.value ? parseDate(weekDays.value[4]) : to;
	return `${from.toLocaleDateString(undefined, short)} – ${last.toLocaleDateString(undefined, {
		...short,
		year: "numeric",
	})}`;
});
const subtitle = computed(() => plural(shown.value.length, "interview"));

const viewTabs = [
	{ label: "Day", value: "day" },
	{ label: "Week", value: "week" },
	{ label: "Month", value: "month" },
	{ label: "Agenda", value: "agenda" },
];

const filtersOpen = ref(false);

const toolbarActive = computed(
	() =>
		Boolean(people.value.length || hidden.value.length || weekends.value) ||
		who.value === "mine"
);

function openDay(iso: string) {
	day.value = iso;
	view.value = "day";
}

function viewTracked(row: TrackerRow) {
	linksOpen.value = false;
	if (row.date) day.value = row.date;
	selected.value = row.name;
	if (view.value === "month" || view.value === "agenda") view.value = defaultView.value;
}
function scheduleTracked(row: TrackerRow) {
	linksOpen.value = false;
	openSchedule();
	scheduleFor.value = row.job_applicant;
	scheduleType.value = row.interview_type;
}

function openAction(action: Action) {
	day.value = action.date;
	selected.value = action.name;
	filtersOpen.value = false;
	if (view.value === "month" || view.value === "agenda") view.value = defaultView.value;
}

const draft = ref<{ day: string; start: number | null; duration: number }>({
	day: day.value < today ? today : day.value,
	start: null,
	duration: 60,
});

watch(
	() => draft.value.day,
	(value) => {
		if (scheduling.value && !weekDays.value.includes(value)) day.value = value;
	}
);
function openSchedule(slot?: { day: string; start: number; end: number }) {
	draft.value = slot
		? { day: slot.day, start: slot.start, duration: Math.max(slot.end - slot.start, 15) }
		: { day: day.value < today ? today : day.value, start: null, duration: 60 };
	selected.value = "";
	scheduleType.value = null;
	scheduling.value = "1";
}
function closeSchedule() {
	scheduling.value = "";
	scheduleFor.value = "";
	busyHidden.value = [];
}
// One side panel at a time, and the last click wins: picking an interview (on the
// grid, the agenda or Needs your action) closes Schedule interview.
watch(selected, (name) => {
	if (name && scheduling.value) closeSchedule();
});
function scheduled(interview: string, date: string) {
	closeSchedule();
	day.value = date;
	if (view.value === "month" || view.value === "agenda") view.value = defaultView.value;
	selected.value = interview;
	refresh();
}
function moved(date: string, before: CalendarEvent, notify: boolean, timeMoved: boolean) {
	day.value = date;
	refresh();
	toast.success(timeMoved ? "Interview rescheduled" : "Interview updated", {
		description: timeMoved
			? `${before.applicant_name} · was ${longDate(before.date)}${
					before.from_time ? ` at ${timeLabel(before.from_time)}` : ""
			  }`
			: before.applicant_name,
		action: {
			label: "Undo",
			onClick: () => undo(() => undoReschedule(before, notify), before),
		},
	});
}
function cancelled(before: CalendarEvent, emailed: boolean) {
	selected.value = "";
	refresh();
	toast.success("Interview cancelled", {
		description: `${before.applicant_name} · ${before.round ?? "Interview"}`,
		// A booked interview's meeting is gone with it (frappe_appointment deletes its
		// Zoom meeting): the candidate books again instead of an Undo.
		action: before.booked
			? undefined
			: {
					label: "Undo",
					onClick: () => undo(() => restoreInterview(before, emailed), before),
			  },
	});
}

async function undo(run: () => Promise<unknown>, before: CalendarEvent) {
	try {
		await run();
		day.value = before.date;
		selected.value = before.name;
		await refresh();
		toast.success("Undone");
	} catch (error) {
		showError(error, "Could not undo");
	}
}

function refresh() {
	return Promise.all([events.reload(), actions.reload(), tracker.reload()]);
}
</script>

<template>
	<PageHeader>
		<Breadcrumbs :items="[{ label: 'Calendar', route: { name: 'Calendar' } }]" />
		<span class="ms-auto flex shrink-0 items-center gap-2">
			<GoogleSyncStatus :compact="isNarrow" @synced="refresh" />
			<Button
				:icon="isNarrow ? 'lucide-link' : undefined"
				:icon-left="isNarrow ? undefined : 'lucide-link'"
				:label="isNarrow ? undefined : 'Scheduling links'"
				aria-label="Scheduling links"
				@click="linksOpen = true"
			/>
			<Button
				v-if="canSchedule && isPhone"
				variant="solid"
				icon="lucide-calendar-plus"
				aria-label="Schedule interview"
				:aria-pressed="Boolean(scheduling)"
				@click="scheduling ? closeSchedule() : openSchedule()"
			/>
			<Button
				v-else-if="canSchedule"
				variant="solid"
				icon-left="lucide-calendar-plus"
				label="Schedule interview"
				:aria-pressed="Boolean(scheduling)"
				@click="scheduling ? closeSchedule() : openSchedule()"
			/>
		</span>
	</PageHeader>

	<div
		class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-outline-gray-2 px-5 py-3"
	>
		<div class="flex min-w-0 items-center gap-2 max-sm:flex-wrap">
			<Button label="Today" :disabled="day === today" @click="day = today" />
			<Button
				variant="ghost"
				icon="lucide-chevron-left"
				aria-label="Previous"
				@click="day = step(view, day, -1)"
			/>
			<Button
				variant="ghost"
				icon="lucide-chevron-right"
				aria-label="Next"
				@click="day = step(view, day, 1)"
			/>
			<h1
				class="truncate text-xl font-semibold text-ink-gray-9 max-sm:order-first max-sm:w-full"
			>
				{{ title }}
			</h1>
			<span class="shrink-0 text-base text-ink-gray-6">{{ subtitle }}</span>
			<Spinner v-if="events.fetching" class="size-4 text-ink-gray-5" aria-label="Loading" />
		</div>
		<div class="flex flex-wrap items-center justify-end gap-2 max-sm:w-full">
			<PhoneToolbar :active="toolbarActive">
				<template #start>
					<RefreshButton :refresh="refresh" />
					<Popover v-if="isNarrow" v-model:open="filtersOpen" align="end">
						<template #trigger>
							<Button icon-left="lucide-list-filter" label="Filters">
								<template v-if="actions.data?.rows.length" #suffix>
									<Badge
										theme="red"
										:label="String(actions.data.rows.length)"
										:title="`${actions.data.rows.length} need your action`"
									/>
								</template>
							</Button>
						</template>
						<template #default>
							<CalendarSidebar
								v-model:day="day"
								v-model:hidden="hidden"
								floating
								:types="types"
								:actions="actions.data?.rows ?? null"
								:actions-loading="actions.pending"
								@update:day="filtersOpen = false"
								@open-action="openAction"
							/>
						</template>
					</Popover>
				</template>
				<DebouncedInput
					v-model="search"
					icon
					placeholder="Search interviews"
					aria-label="Search interviews"
					class="w-52"
				/>
				<template #more>
					<Button
						v-if="view === 'week'"
						:label="weekends ? 'Hide weekends' : 'Show weekends'"
						@click="weekends = weekends ? '' : '1'"
					/>
					<WhoMenu
						v-model:who="who"
						v-model:people="people"
						:options="whoOptions"
						:counts="whoCounts"
					/>
					<TabButtons v-model="view" :options="viewTabs" />
				</template>
			</PhoneToolbar>
		</div>
	</div>

	<div class="relative flex min-h-0 flex-1">
		<CalendarSidebar
			v-if="!isNarrow"
			v-model:day="day"
			v-model:hidden="hidden"
			:types="types"
			:actions="actions.data?.rows ?? null"
			:actions-loading="actions.pending"
			@open-action="openAction"
		/>

		<section class="relative flex min-w-0 flex-1 flex-col" aria-label="Calendar">
			<p
				v-if="events.data?.truncated"
				class="shrink-0 border-b border-outline-gray-1 bg-surface-amber-1 px-4 py-1.5 text-sm text-ink-amber-8"
			>
				This range has more interviews than the calendar can show. Pick a shorter view.
			</p>
			<div
				class="flex min-h-0 flex-1 flex-col transition-opacity"
				:class="events.pending || events.refreshing ? 'opacity-50' : ''"
				:aria-busy="events.fetching"
			>
				<WeekView
					v-if="view === 'day' || view === 'week'"
					:days="weekDays"
					:events="shown"
					:selected="selected || null"
					:draft="scheduling && draft.start != null ? draft : null"
					:can-drag="canSchedule"
					:busy="busyBands"
					@select="selected = $event"
					@open-day="openDay"
					@pick-time="openSchedule"
				/>
				<MonthView
					v-else-if="view === 'month'"
					:from="range.from"
					:to="range.to"
					:month="day"
					:events="shown"
					:selected="selected || null"
					@select="selected = $event"
					@open-day="openDay"
				/>
				<AgendaView
					v-else
					:events="shown"
					:selected="selected || null"
					@select="selected = $event"
				/>
			</div>
			<EmptyState
				v-if="events.error && !events.data"
				title="Could not load the calendar"
				:description="events.error.message"
			/>
			<EmptyState
				v-else-if="view === 'agenda' && events.data && !shown.length"
				title="No interviews"
				:description="`Nothing is scheduled in the ${AGENDA_DAYS} days from this date.`"
			/>
		</section>

		<NewEventPanel
			v-if="scheduling && canSchedule"
			v-model:applicant="scheduleApplicant"
			:interview-type="scheduleType"
			v-model:slot="draft"
			v-model:panel="schedulePanel"
			v-model:busy-hidden="busyHidden"
			@close="closeSchedule"
			@scheduled="scheduled"
		/>
		<EventPanel
			v-else-if="selectedEvent"
			:key="selectedEvent.name"
			:event="selectedEvent"
			:feedback-reminder="Boolean(events.data?.feedback_reminder)"
			@close="selected = ''"
			@changed="refresh"
			@moved="moved"
			@cancelled="cancelled"
		/>
	</div>

	<SchedulingLinksDialog
		v-model:open="linksOpen"
		v-model:group="trackerGroup"
		:tracker="tracker.data"
		:loading="tracker.pending"
		:can-schedule="canSchedule"
		@view-event="viewTracked"
		@schedule="scheduleTracked"
	/>
</template>
