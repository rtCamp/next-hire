<script setup lang="ts">
import { computed, ref } from "vue";
import { Badge, Button, call, Dropdown, TabButtons, toast } from "frappe-ui";
import UserAvatar from "../../../components/UserAvatar.vue";
import StatusBadge from "../../../components/StatusBadge.vue";
import ConfirmSend from "../../../components/ConfirmSend.vue";
import EmptyState from "../../../components/state/EmptyState.vue";
import AvatarRow from "./AvatarRow.vue";
import EmailReadDialog from "./EmailReadDialog.vue";
import FeedbackCard from "./FeedbackCard.vue";
import ReminderLine from "./ReminderLine.vue";
import { DocType, INTERVIEW_UNDECIDED, InterviewStatus } from "../../../constants";
import { boot } from "../../../data/boot";
import { refreshAll } from "../../../data/call";
import { showError } from "../../../data/notify";
import { summaryTone, verdictOf, verdictSummary } from "../utils/evaluation";
import { useFeedbackReminders } from "../utils/reminders";
import { CANDIDATE_REPLY_BADGES, interviewRoute, scheduleRoute } from "../../../data/interviews";
import { daysAgo, parseDate, shortDate, timeRange } from "../../../data/format";
import { notesRoute } from "../../../data/interviewNotes";
import { useQueryState } from "../../../data/query";
import type { Interview, Interviews } from "../utils/api";

const props = defineProps<{
	name: string;
	candidateName: string;
	interviews: Interviews | null;
	loading: boolean;
	canSchedule: boolean;
}>();
const emit = defineEmits<{ evaluate: [interview: string] }>();

const rows = computed(() => props.interviews?.interviews ?? []);
// Oldest first, as a schedule reads. Interviews without a date go last.
const schedule = computed(() =>
	[...rows.value].sort((a, b) =>
		`${a.date ?? "9999"} ${a.from_time ?? ""}`.localeCompare(
			`${b.date ?? "9999"} ${b.from_time ?? ""}`
		)
	)
);

// "Every round at a glance" filter: all rounds, panel rounds (more than one
// interviewer), or rounds that need attention (ended with feedback missing).
const ROUND_FILTERS = ["all", "panel", "attention"] as const;
const roundFilter = useQueryState<typeof ROUND_FILTERS[number]>("rounds", "all", ROUND_FILTERS);
function needsAttention(interview: Interview) {
	return (
		interview.ended &&
		INTERVIEW_UNDECIDED.includes(interview.status) &&
		pendingOf(interview).length > 0
	);
}
const filtered = computed(() =>
	schedule.value.filter((interview) =>
		roundFilter.value === "panel"
			? interview.panel.length > 1
			: roundFilter.value === "attention"
			? needsAttention(interview)
			: true
	)
);
const roundOptions = computed(() => [
	{ value: "all", label: `All rounds · ${schedule.value.length}` },
	{
		value: "panel",
		label: `Panel rounds · ${schedule.value.filter((row) => row.panel.length > 1).length}`,
	},
	{
		value: "attention",
		label: `Needs attention · ${schedule.value.filter(needsAttention).length}`,
	},
]);

const selectedName = useQueryState("interview");
const selected = computed<Interview | null>(
	() => rows.value.find((row) => row.name === selectedName.value) ?? rows.value[0] ?? null
);

function pendingOf(interview: Interview) {
	if (interview.status === InterviewStatus.CANCELLED) return [];
	return interview.panel.filter((member) => !member.submitted);
}
function summary(interview: Interview) {
	const verdicts = interview.feedback.map(verdictOf);
	return {
		text: verdictSummary(verdicts, interview.ended ? pendingOf(interview).length : 0),
		tone: summaryTone(verdicts),
	};
}
const TONE_TEXT = {
	green: "text-ink-green-7",
	red: "text-ink-red-6",
	amber: "text-ink-amber-8",
	gray: "text-ink-gray-5",
} as const;

// Expand all / Collapse all on the open interview's feedback.
const allOpen = ref(false);

const {
	canRemind,
	remindOpen,
	remindRow,
	readOpen,
	reading,
	remindersOf,
	remindedToday,
	askRemind,
	remind,
	readReminder,
} = useFeedbackReminders(() => props.interviews);

// No Under Review: Next Hire reminds the panel of Pending interviews that ended, and an
// Under Review one would fall to HRMS's daily reminder instead (`next_hire/utils/feedback.py`).
const STATUS_CHOICES = [
	InterviewStatus.PENDING,
	InterviewStatus.CLEARED,
	InterviewStatus.REJECTED,
];
const settingStatus = ref<string | null>(null);
function statusOptions(interview: Interview) {
	return STATUS_CHOICES.map((status) => ({
		label: status,
		icon: status === interview.status ? "lucide-check" : undefined,
		disabled: status === interview.status,
		onClick: () => setStatus(interview, status),
	}));
}
async function setStatus(interview: Interview, status: string) {
	settingStatus.value = interview.name;
	try {
		await call("frappe.client.set_value", {
			doctype: DocType.INTERVIEW,
			name: interview.name,
			fieldname: "status",
			value: status,
		});
		toast.success(`${interview.title || "Interview"} marked ${status}`);
		refreshAll();
	} catch (error) {
		showError(error, "Could not change the interview status");
	} finally {
		settingStatus.value = null;
	}
}

const scheduleTo = computed(() => scheduleRoute(props.name));
// Where a row opens. The Calendar lists only dated interviews that are not cancelled:
// an undated one opens Schedule interview (for users who can schedule), a cancelled
// one has nowhere to open.
function rowRoute(interview: Interview) {
	if (interview.status === InterviewStatus.CANCELLED) return null;
	if (!interview.date) return props.canSchedule ? scheduleTo.value : null;
	return interviewRoute(interview.name, interview.date);
}

function tile(interview: Interview) {
	if (!interview.date) return null;
	const date = parseDate(interview.date);
	return {
		month: date.toLocaleDateString(undefined, { month: "short" }).toUpperCase(),
		day: String(date.getDate()).padStart(2, "0"),
		past: daysAgo(interview.date) > 0,
	};
}

function when(interview: Interview): string {
	if (!interview.date) return "No date set";
	const weekday = parseDate(interview.date).toLocaleDateString(undefined, { weekday: "short" });
	const days = -daysAgo(interview.date);
	const relative = days === 0 ? "Today" : days === 1 ? "Tomorrow" : "";
	return [weekday, timeRange(interview.from_time, interview.to_time), relative]
		.filter(Boolean)
		.join(" · ");
}

function progress(interview: Interview): string {
	const done = interview.panel.filter((member) => member.submitted).length;
	if (!interview.panel.length) return `${interview.feedback.length} feedback`;
	return `${done} of ${interview.panel.length} feedback in`;
}

const pending = computed(() => (selected.value ? pendingOf(selected.value) : []));
const evaluatedSelected = computed(() =>
	Boolean(selected.value?.panel.some((member) => member.user === boot.user && member.submitted))
);
</script>

<template>
	<div class="flex flex-col gap-6">
		<section class="flex flex-col gap-3">
			<div class="flex items-center justify-between gap-2">
				<h2 class="text-lg font-medium text-ink-gray-9">Schedule</h2>
				<Button
					v-if="canSchedule"
					icon-left="lucide-calendar-plus"
					label="Schedule interview"
					:route="scheduleTo"
				/>
			</div>

			<div v-if="loading" class="flex flex-col gap-2" aria-busy="true">
				<div
					v-for="i in 2"
					:key="i"
					class="h-16 rounded-4 bg-surface-gray-2 motion-safe:animate-pulse"
				/>
			</div>
			<p v-else-if="interviews && interviews.interviews === null" class="text-ink-gray-5">
				You cannot see this candidate's interviews.
			</p>
			<div v-else-if="!schedule.length" class="relative h-24 rounded-4 bg-surface-gray-1">
				<EmptyState
					title="No interviews yet"
					description="Interviews scheduled for this candidate show here."
				/>
			</div>
			<ul
				v-else
				class="flex flex-col divide-y divide-outline-gray-1 rounded-4 border border-outline-gray-1"
			>
				<li
					v-for="interview in schedule"
					:key="interview.name"
					class="relative flex items-center gap-3 px-3 py-2.5 hover:bg-surface-gray-1"
				>
					<RouterLink
						v-if="rowRoute(interview)"
						:to="rowRoute(interview)!"
						class="absolute inset-0"
						:aria-label="
							interview.date
								? `Open ${interview.title || 'interview'} on the calendar`
								: `Schedule ${interview.title || 'the interview'}`
						"
					/>
					<span
						class="flex h-11 w-10 shrink-0 flex-col items-center justify-center rounded-4 border border-outline-gray-2 bg-surface-base"
						aria-hidden="true"
					>
						<template v-if="tile(interview)">
							<span
								class="text-2xs font-medium"
								:class="
									tile(interview)!.past ? 'text-ink-gray-5' : 'text-ink-red-5'
								"
								>{{ tile(interview)!.month }}</span
							>
							<span
								class="text-xl font-semibold"
								:class="
									tile(interview)!.past ? 'text-ink-gray-6' : 'text-ink-gray-9'
								"
								>{{ tile(interview)!.day }}</span
							>
						</template>
						<span v-else class="lucide-calendar-x size-4 text-ink-gray-4" />
					</span>
					<span class="flex min-w-0 flex-1 flex-col gap-0.5">
						<span class="flex min-w-0 items-baseline gap-1">
							<span class="truncate text-base text-ink-gray-9">{{
								interview.title || "Interview"
							}}</span>
							<span class="shrink-0 text-xs text-ink-gray-5"
								>· {{ progress(interview) }}</span
							>
						</span>
						<span class="text-sm text-ink-gray-6">{{ when(interview) }}</span>
					</span>
					<AvatarRow
						v-if="interview.panel.length"
						:people="interview.panel"
						class="max-w-56 max-sm:hidden"
					/>
					<Badge
						v-if="interview.upcoming && interview.candidate_reply"
						class="max-sm:hidden"
						:theme="CANDIDATE_REPLY_BADGES[interview.candidate_reply].theme"
						:label="`Candidate · ${
							CANDIDATE_REPLY_BADGES[interview.candidate_reply].label
						}`"
					/>
					<div v-if="interview.can_set_status" class="relative z-10 flex">
						<Dropdown :options="statusOptions(interview)" align="end">
							<template #default="{ open }">
								<button
									type="button"
									class="flex cursor-pointer rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-outline-gray-3 disabled:cursor-default disabled:opacity-60"
									:disabled="settingStatus === interview.name"
									:aria-label="`Status: ${interview.status}. Change it`"
								>
									<StatusBadge
										class="pointer-events-none"
										:doctype="DocType.INTERVIEW"
										:status="interview.status"
									>
										<template #suffix>
											<span
												class="size-3"
												:class="
													open
														? 'lucide-chevron-up'
														: 'lucide-chevron-down'
												"
												aria-hidden="true"
											/>
										</template>
									</StatusBadge>
								</button>
							</template>
						</Dropdown>
					</div>
					<StatusBadge v-else :doctype="DocType.INTERVIEW" :status="interview.status" />
				</li>
			</ul>
		</section>

		<section v-if="rows.length" class="flex flex-col gap-3">
			<div class="flex flex-wrap items-center justify-between gap-2">
				<h2 class="text-lg font-medium text-ink-gray-9">Every round at a glance</h2>
				<TabButtons
					v-model="roundFilter"
					:options="roundOptions"
					aria-label="Rounds"
					class="max-sm:max-w-full max-sm:overflow-x-auto"
				/>
			</div>
			<p v-if="!filtered.length" class="text-sm text-ink-gray-5">No round matches.</p>
			<div v-else class="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-2.5">
				<button
					v-for="interview in filtered"
					:key="interview.name"
					type="button"
					class="flex min-h-36 flex-col gap-1.5 rounded-4 border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-outline-gray-3"
					:class="
						selected?.name === interview.name
							? 'border-outline-gray-5 bg-surface-base shadow-sm'
							: 'border-outline-gray-1 hover:border-outline-gray-2'
					"
					:aria-pressed="selected?.name === interview.name"
					@click="selectedName = interview.name"
				>
					<span class="text-xs text-ink-gray-5">
						{{ interview.round ? `Round ${interview.round} · ` : ""
						}}{{ interview.date ? shortDate(interview.date) : "No date" }}
					</span>
					<span class="line-clamp-2 text-base font-medium text-ink-gray-9">{{
						interview.title || "Interview"
					}}</span>
					<span
						v-if="
							interview.interview_type &&
							interview.interview_type !== interview.title
						"
						class="flex min-w-0 items-center gap-1 text-xs text-ink-gray-5"
						:title="`Form: ${interview.interview_type}`"
					>
						<span class="lucide-clipboard-list size-3.5 shrink-0" aria-hidden="true" />
						<span class="truncate">{{ interview.interview_type }}</span>
					</span>
					<AvatarRow v-if="interview.panel.length" :people="interview.panel" />
					<span class="mt-auto flex flex-wrap items-center gap-1.5 text-sm">
						<span
							v-if="summary(interview).text"
							:class="TONE_TEXT[summary(interview).tone]"
							>{{ summary(interview).text }}</span
						>
						<StatusBadge
							v-else
							:doctype="DocType.INTERVIEW"
							:status="interview.status"
						/>
					</span>
				</button>
			</div>
		</section>

		<section v-if="selected" class="flex flex-col gap-3">
			<div class="flex flex-wrap items-center justify-between gap-2">
				<span class="flex min-w-0 flex-col gap-0.5">
					<h3 class="text-base text-ink-gray-6">
						<span class="font-medium text-ink-gray-9">{{
							selected.round
								? `Round ${selected.round} · ${selected.title || "Interview"}`
								: selected.title || "Interview"
						}}</span>
						· {{ selected.date ? shortDate(selected.date) : "No date" }}
						<template v-if="selected.interview_type">
							· {{ selected.interview_type }}</template
						>
					</h3>
					<span class="text-sm text-ink-gray-6">
						<template v-if="selected.rating"
							>Average
							<span class="font-medium text-ink-gray-9">{{ selected.rating }}</span>
							/ 5</template
						>
						<template v-if="selected.rating && summary(selected).text"> · </template>
						<span
							v-if="summary(selected).text"
							:class="TONE_TEXT[summary(selected).tone]"
							>{{ summary(selected).text }}</span
						>
					</span>
				</span>
				<span class="flex items-center gap-2">
					<Button
						v-if="selected.notes"
						icon-left="lucide-notebook-pen"
						label="Interview notes"
						:route="notesRoute(selected.name)"
					/>
					<Button
						v-if="selected.can_evaluate"
						variant="solid"
						icon-left="lucide-clipboard-check"
						:label="evaluatedSelected ? 'Edit evaluation' : 'Evaluate'"
						@click="emit('evaluate', selected.name)"
					/>
					<Button
						v-if="selected.feedback.length"
						:label="allOpen ? 'Collapse all' : 'Expand all'"
						@click="allOpen = !allOpen"
					/>
				</span>
			</div>

			<FeedbackCard
				v-for="feedback in selected.feedback"
				:key="feedback.name"
				:feedback="feedback"
				:open="allOpen"
			/>

			<div
				v-for="member in pending"
				:key="member.user"
				class="flex items-center gap-3 rounded-4 border border-outline-amber-2 bg-surface-amber-1 px-3 py-2.5"
			>
				<UserAvatar
					:label="member.full_name"
					:image="member.image ?? undefined"
					size="md"
				/>
				<span class="flex min-w-0 flex-1 flex-col">
					<span class="truncate text-base text-ink-gray-9">
						{{ member.full_name
						}}<span v-if="member.designation" class="text-sm text-ink-gray-5">
							· {{ member.designation }}</span
						>
					</span>
					<span class="text-sm text-ink-gray-5">{{
						selected.ended && selected.date
							? `Feedback due since ${shortDate(selected.date)}`
							: "Feedback opens after the interview"
					}}</span>
					<ReminderLine
						:reminders="remindersOf(selected, member)"
						@read="readReminder"
					/>
				</span>
				<Badge theme="amber" label="Not submitted" />
				<Button
					v-if="canRemind && selected.ended && member.user !== boot.user"
					:icon-left="remindedToday(selected, member) ? 'lucide-check' : 'lucide-bell'"
					:disabled="remindedToday(selected, member)"
					:aria-label="
						remindedToday(selected, member)
							? `Reminder sent to ${member.full_name}`
							: `Send reminder to ${member.full_name}`
					"
					@click="askRemind(selected, member)"
				>
					{{ remindedToday(selected, member) ? "Reminder sent" : "Send reminder" }}
				</Button>
			</div>

			<p v-if="!selected.feedback.length && !pending.length" class="text-ink-gray-5">
				No feedback yet{{ selected.panel.length ? "" : ", and no panel is set" }}.
			</p>
			<p
				v-else-if="
					selected.panel.some((member) => member.submitted) && !selected.feedback.length
				"
				class="text-sm text-ink-gray-5"
			>
				Feedback was submitted, but you can only see your own.
			</p>
		</section>

		<ConfirmSend
			v-if="remindRow"
			v-model:open="remindOpen"
			:title="`Remind ${remindRow.member.full_name}?`"
			:message="`This emails the feedback reminder to ${remindRow.member.full_name} about ${candidateName}'s interview. They can get one a day at most.`"
			:send="remind"
		/>
		<EmailReadDialog v-model:open="readOpen" :name="name" :communication="reading" />
	</div>
</template>
