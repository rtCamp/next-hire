<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { RouteLocationRaw } from "vue-router";
import { Badge, Button, Dropdown, Tooltip, call, toast } from "frappe-ui";
import UserAvatar from "../../../components/UserAvatar.vue";
import { DocType, INTERVIEW_UNDECIDED } from "../../../constants";
import { boot, canRead, canWrite } from "../../../data/boot";
import { copyText } from "../../../data/clipboard";
import { candidateRoute, evaluateRoute } from "../../../data/candidates";
import { longDate, shortDate, siteToday, timeLabel, timeRange } from "../../../data/format";
import { showError } from "../../../data/notify";
import { typeColor } from "../../../data/typeColors";
import { eventState, minutesSince } from "../utils/dates";
import ConfirmSend from "../../../components/ConfirmSend.vue";
import EmailDialog from "../../../components/EmailDialog.vue";
import CancelInterviewDialog from "./CancelInterviewDialog.vue";
import RescheduleDialog from "./RescheduleDialog.vue";
import MeetingLogo from "./MeetingLogo.vue";
import TruncatedText from "./TruncatedText.vue";
import {
	refreshReplies,
	remindPanel,
	respondToInvite,
	type CalendarEvent,
	type PanelMember,
} from "../utils/api";
import { CANDIDATE_REPLY_BADGES } from "../../../data/interviews";

const props = defineProps<{
	event: CalendarEvent;
	/** HRMS emails a daily feedback reminder (HR Settings). */
	feedbackReminder: boolean;
}>();
const emit = defineEmits<{
	close: [];
	changed: [];
	/** Rescheduled to `date`; `before` is the interview as it was, for Undo. */
	moved: [date: string, before: CalendarEvent, notify: boolean, timeMoved: boolean];
	cancelled: [before: CalendarEvent, emailed: boolean];
}>();

const canChange = computed(
	() => canWrite(DocType.INTERVIEW) && INTERVIEW_UNDECIDED.includes(props.event.status)
);
const rescheduleOpen = ref(false);
const cancelOpen = ref(false);
const emailOpen = ref(false);

// Remind and Nudge email people, so they ask first (`ConfirmSend`).
const confirmOpen = ref(false);
const confirmAsk = ref<{
	title: string;
	message: string;
	send: () => Promise<boolean>;
} | null>(null);
function ask(request: NonNullable<typeof confirmAsk.value>) {
	confirmAsk.value = request;
	confirmOpen.value = true;
}

// The panel without the user: nobody reminds themselves.
const othersOnPanel = computed(() =>
	props.event.panel.filter((person) => person.user !== boot.user)
);
function askRemind() {
	const names = othersOnPanel.value.map((person) => person.full_name).join(", ");
	ask({
		title: "Remind the panel?",
		message: `This emails the interview reminder to ${names}. Anyone reminded about it in the last 24 hours is left out.`,
		send: remind,
	});
}
async function remind(): Promise<boolean> {
	try {
		const { reminded } = await remindPanel(props.event.name);
		toast.success(`Reminder sent to ${reminded} ${reminded === 1 ? "panelist" : "panelists"}`);
		return true;
	} catch (error) {
		showError(error, "Could not remind the panel");
		return false;
	}
}

const state = computed(() => eventState(props.event));
const canOpenCandidate = canRead(DocType.JOB_APPLICANT);

const candidateLink = computed(() => candidateRoute(props.event.job_applicant));
/** The candidate's Evaluation tab, where feedback is given and read. */
const feedbackLink = computed(() => ({ ...candidateLink.value, query: { tab: "evaluation" } }));

const onPanel = computed(() => props.event.panel.find((person) => person.user === boot.user));

// Who accepted comes from Google: read it again when an interview with an invite opens.
// A change reloads the Calendar, which brings the new replies into this panel.
const inGoogle = computed(() => props.event.invited || props.event.booked);
watch(
	() => props.event.name,
	async (name) => {
		if (!inGoogle.value) return;
		try {
			if ((await refreshReplies(name)).changed) emit("changed");
		} catch (error) {
			showError(error, "Could not check who accepted the invite");
		}
	},
	{ immediate: true }
);

// The user's own reply, kept in Frappe and sent to Google through their calendar.
const canAccept = computed(
	() =>
		Boolean(onPanel.value && !onPanel.value.accepted) &&
		state.value !== "past" &&
		inGoogle.value
);
const accepting = ref(false);
async function accept() {
	accepting.value = true;
	try {
		const { google } = await respondToInvite(props.event.name, "Yes");
		toast.success(
			google
				? "Accepted, also in your Google Calendar"
				: "Accepted in Next Hire. Connect Google Calendar in Settings to tell Google too"
		);
		emit("changed");
	} catch (error) {
		showError(error, "Could not accept the invite");
	} finally {
		accepting.value = false;
	}
}

const candidateReply = computed(() =>
	props.event.candidate_reply ? CANDIDATE_REPLY_BADGES[props.event.candidate_reply] : null
);

type Action = { label: string; icon: string; href?: string; route?: RouteLocationRaw };

const onTheDay = computed(() => props.event.date === siteToday());
const feedbackDue = computed(() => Boolean(onPanel.value && !onPanel.value.submitted));
const feedbackAction = computed<Action | null>(() => {
	if (!canOpenCandidate) return null;
	return {
		label: feedbackDue.value ? "Submit feedback" : "View feedback",
		icon: "lucide-message-square-text",
		// Feedback the user owes opens the Evaluate modal on the candidate's page.
		route: feedbackDue.value
			? evaluateRoute(props.event.job_applicant, props.event.name)
			: feedbackLink.value,
	};
});

const primary = computed<Action | null>(() => {
	if (state.value === "past") return feedbackAction.value;
	if (props.event.meeting_link) {
		return { label: "Join meeting", icon: "lucide-video", href: props.event.meeting_link };
	}
	return onTheDay.value && feedbackDue.value ? feedbackAction.value : null;
});
const earlyFeedback = computed(() =>
	state.value !== "past" && onTheDay.value && props.event.meeting_link && feedbackDue.value
		? feedbackAction.value
		: null
);

const panelSummary = computed(() => {
	const panel = props.event.panel;
	if (!panel.length) return "No panel yet";
	if (state.value === "past") {
		return `${panel.filter((person) => person.submitted).length} of ${
			panel.length
		} feedback in`;
	}
	return `${panel.filter((person) => person.accepted).length} of ${panel.length} accepted`;
});

/** Hours since the interview ended, on the site's clock. */
const ended = computed(() => {
	const end = props.event.to_time ?? props.event.from_time ?? "23:59";
	return { hours: Math.max(0, minutesSince(props.event.date, end) / 60) };
});
/** Feedback still missing two days after the interview. */
const OVERDUE_HOURS = 48;
const overdue = computed(() => state.value === "past" && ended.value.hours >= OVERDUE_HOURS);
const endedText = computed(() =>
	props.event.to_time ? timeLabel(props.event.to_time) : longDate(props.event.date)
);

function personStatus(person: PanelMember): {
	label: string;
	theme: "green" | "red" | "gray" | "amber";
} {
	if (state.value === "past") {
		if (person.submitted) return { label: "Submitted", theme: "green" };
		return overdue.value
			? { label: "Overdue", theme: "red" }
			: { label: "Feedback due", theme: "amber" };
	}
	return person.accepted
		? { label: "Accepted", theme: "green" }
		: { label: "Pending", theme: "gray" };
}

/** The line under a panelist who still owes feedback: the last reminder, or the next. */
function reminderLine(person: PanelMember): string | null {
	if (state.value !== "past" || person.submitted) return null;
	if (person.reminded) return "Reminded today";
	if (props.feedbackReminder) return "HRMS emails a reminder every day";
	if (props.event.date === siteToday()) return `Due since ${endedText.value}`;
	const day = shortDate(props.event.date);
	return props.event.to_time ? `Due since ${day}, ${endedText.value}` : `Due since ${day}`;
}

const feedbackIn = computed(() => props.event.panel.filter((person) => person.submitted).length);
const waiting = computed(() => props.event.panel.length - feedbackIn.value);

/** The board's reminder timeline, after the interview while feedback is missing. */
const reminderSteps = computed(() => {
	if (state.value !== "past" || !waiting.value) return [];
	const hours = ended.value.hours;
	return [
		{
			title: "Interview ended",
			sub: `${longDate(props.event.date)} · ${endedText.value}`,
			done: true,
		},
		{
			title: "Daily email reminder",
			sub: !props.feedbackReminder
				? "Off. HR Settings sends it once turned on in Settings › General"
				: hours >= 24
				? "Sent each day to anyone still missing"
				: "The first one goes out tomorrow",
			done: props.feedbackReminder && hours >= 24,
		},
		{
			title: "Overdue",
			sub:
				hours >= OVERDUE_HOURS
					? "Two days without feedback"
					: "If still missing after 2 days",
			done: hours >= OVERDUE_HOURS,
		},
	];
});

/** The line under the panel, as the board's score line. */
const outlook = computed<{ text: string; alert: boolean } | null>(() => {
	if (!props.event.panel.length) return null;
	if (state.value === "past") {
		return waiting.value
			? { text: `Waiting on ${waiting.value} feedback`, alert: true }
			: { text: "All feedback is in", alert: false };
	}
	if (onTheDay.value) {
		return {
			text: `Feedback is due when the interview ends at ${endedText.value}`,
			alert: false,
		};
	}
	return { text: "Feedback opens on the interview day", alert: false };
});

function askNudge(person: PanelMember) {
	ask({
		title: `Nudge ${person.full_name}?`,
		message: `This emails the feedback reminder to ${person.full_name} about ${props.event.applicant_name}'s interview. They can get one a day at most.`,
		send: () => nudge(person),
	});
}
async function nudge(person: PanelMember): Promise<boolean> {
	try {
		await call("next_hire.api.home.remind_feedback", {
			interview: props.event.name,
			interviewer: person.user,
		});
		toast.success(`Reminder sent to ${person.full_name}`);
		emit("changed");
		return true;
	} catch (error) {
		showError(error, "Could not send the reminder");
		return false;
	}
}

async function copyLink() {
	if (!props.event.meeting_link) return;
	if (await copyText(props.event.meeting_link)) toast.success("Meeting link copied");
	else toast.error("Could not copy the link");
}

const menu = computed(() => [
	...(canChange.value && state.value !== "past" && othersOnPanel.value.length
		? [{ label: "Remind the panel", icon: "lucide-bell", onClick: askRemind }]
		: []),
	...(props.event.email && canOpenCandidate
		? [
				{
					label: `Email ${props.event.applicant_name.split(" ")[0]}`,
					icon: "lucide-mail",
					onClick: () => (emailOpen.value = true),
				},
		  ]
		: []),
	...(canChange.value
		? [
				{
					label: "Cancel interview",
					icon: "lucide-calendar-x",
					theme: "red" as const,
					onClick: () => (cancelOpen.value = true),
				},
		  ]
		: []),
	...(props.event.meeting_link
		? [{ label: "Copy meeting link", icon: "lucide-copy", onClick: copyLink }]
		: []),
	...(canOpenCandidate
		? [
				{
					label: "Open candidate",
					icon: "lucide-user-round",
					route: candidateLink.value,
				},
		  ]
		: []),
]);

const where = computed(() => {
	if (props.event.meeting_link) return props.event.meeting_link.replace(/^https?:\/\//, "");
	return props.event.location || "No meeting link";
});
</script>

<template>
	<aside
		class="flex w-96 shrink-0 flex-col overflow-y-auto border-s border-outline-gray-2 bg-surface-base max-lg:absolute max-lg:inset-0 max-lg:z-30 max-lg:w-auto max-lg:border-s-0"
		aria-label="Interview details"
	>
		<div class="flex flex-col gap-3 border-b border-outline-gray-1 p-4">
			<div class="flex items-center justify-between gap-2">
				<span
					class="min-w-0 truncate rounded-2 px-1.5 py-0.5 text-xs"
					:class="typeColor(event.round).tint"
					:title="event.interview_type ?? undefined"
				>
					{{ event.round || "Interview" }}
				</span>
				<span class="flex shrink-0 items-center">
					<Dropdown v-if="menu.length" :options="menu" align="end">
						<Button variant="ghost" icon="lucide-ellipsis" aria-label="More actions" />
					</Dropdown>
					<Button
						variant="ghost"
						icon="lucide-x"
						aria-label="Close"
						@click="emit('close')"
					/>
				</span>
			</div>
			<div class="flex flex-col gap-0.5">
				<h2 class="text-lg font-semibold text-ink-gray-9">{{ event.applicant_name }}</h2>
				<span class="text-sm text-ink-gray-6">{{ event.status }}</span>
			</div>
			<div class="flex flex-col gap-1.5 text-sm text-ink-gray-7">
				<span class="flex items-center gap-2">
					<span
						class="lucide-clock size-4 shrink-0 text-ink-gray-5"
						aria-hidden="true"
					/>
					{{ longDate(event.date)
					}}<template v-if="event.from_time">
						· {{ timeRange(event.from_time, event.to_time) }}</template
					>
				</span>
				<span class="flex min-w-0 items-center gap-2">
					<!-- Google Meet and Zoom show their logo; any other place its icon. -->
					<MeetingLogo
						v-if="
							event.meeting_type === 'google_meet' || event.meeting_type === 'zoom'
						"
						:type="event.meeting_type"
					/>
					<span
						v-else
						class="size-4 shrink-0 text-ink-gray-5"
						:class="event.meeting_link ? 'lucide-video' : 'lucide-map-pin'"
						aria-hidden="true"
					/>
					<TruncatedText :text="where" />
				</span>
				<span v-if="event.job_title" class="flex min-w-0 items-center gap-2">
					<span
						class="lucide-briefcase size-4 shrink-0 text-ink-gray-5"
						aria-hidden="true"
					/>
					<TruncatedText :text="event.job_title" />
				</span>
			</div>
			<div v-if="primary || canChange" class="flex gap-2">
				<template v-if="primary">
					<Button
						v-if="primary.href"
						variant="solid"
						class="flex-1"
						:icon-left="primary.icon"
						:label="primary.label"
						:href="primary.href"
					/>
					<Button
						v-else
						variant="solid"
						class="flex-1"
						:icon-left="primary.icon"
						:label="primary.label"
						:route="primary.route"
					/>
				</template>
				<Button
					v-if="earlyFeedback"
					:icon-left="earlyFeedback.icon"
					label="Feedback"
					:route="earlyFeedback.route"
				/>
				<Button
					v-if="canChange"
					:class="primary ? '' : 'flex-1'"
					icon-left="lucide-calendar-clock"
					label="Reschedule"
					@click="rescheduleOpen = true"
				/>
			</div>
		</div>

		<div
			v-if="canOpenCandidate"
			class="m-3 flex flex-col gap-2.5 rounded-4 border border-outline-gray-2 p-3"
		>
			<RouterLink :to="candidateLink" class="flex items-center gap-2.5 rounded-3">
				<UserAvatar :label="event.applicant_name" size="lg" />
				<span class="flex min-w-0 flex-1 flex-col gap-px">
					<TruncatedText
						class="text-base font-medium text-ink-gray-9"
						:text="event.applicant_name"
					/>
					<TruncatedText
						class="text-sm text-ink-gray-5"
						:text="
							[event.stage, event.job_title].filter(Boolean).join(' · ') ||
							'Open profile'
						"
					/>
				</span>
				<span
					v-if="event.match != null"
					class="flex shrink-0 flex-col items-end"
					:aria-label="`${Math.round(event.match)}% match`"
				>
					<span class="text-base font-medium text-ink-green-7"
						>{{ Math.round(event.match) }}%</span
					>
					<span class="text-xs text-ink-gray-5">match</span>
				</span>
			</RouterLink>
			<div
				v-if="event.stage || event.past_feedback || candidateReply"
				class="flex flex-wrap gap-1.5"
			>
				<Badge v-if="event.stage" theme="gray" :label="event.stage" />
				<Badge
					v-if="candidateReply"
					:theme="candidateReply.theme"
					:label="`Candidate · ${candidateReply.label}`"
				/>
				<RouterLink
					v-if="event.past_feedback"
					:to="feedbackLink"
					class="flex rounded-full hover:opacity-80 focus-visible:ring-2 focus-visible:ring-outline-gray-3"
				>
					<Badge theme="gray" :label="`Past feedback · ${event.past_feedback}`">
						<template #prefix>
							<span class="lucide-paperclip size-3" aria-hidden="true" />
						</template>
					</Badge>
				</RouterLink>
			</div>
		</div>

		<div class="flex flex-col gap-2 p-4">
			<div class="flex items-center justify-between">
				<span class="text-base font-medium text-ink-gray-9">Panel</span>
				<span class="text-sm text-ink-gray-6">{{ panelSummary }}</span>
			</div>
			<div
				v-for="person in event.panel"
				:key="person.user"
				class="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2.5 py-1"
			>
				<UserAvatar
					:label="person.full_name"
					:image="person.image ?? undefined"
					size="md"
				/>
				<div class="flex min-w-0 items-center gap-1.5">
					<span class="flex min-w-0 flex-1 flex-col">
						<TruncatedText
							class="text-base text-ink-gray-8"
							:text="`${person.full_name}${
								person.user === boot.user ? ' (you)' : ''
							}`"
						/>
						<TruncatedText
							v-if="person.designation"
							class="text-sm text-ink-gray-5"
							:text="person.designation"
						/>
					</span>
					<Button
						v-if="person.user === boot.user && canAccept"
						size="sm"
						variant="subtle"
						icon-left="lucide-check"
						label="Accept"
						:loading="accepting"
						@click="accept"
					/>
					<Badge
						v-else
						:label="personStatus(person).label"
						:theme="personStatus(person).theme"
					/>
					<Tooltip
						v-if="
							boot.hrStaff &&
							state === 'past' &&
							!person.submitted &&
							!person.reminded &&
							person.user !== boot.user
						"
						:text="`Nudge ${person.full_name}`"
					>
						<Button
							size="sm"
							variant="ghost"
							icon="lucide-bell"
							:aria-label="`Nudge ${person.full_name}`"
							@click="askNudge(person)"
						/>
					</Tooltip>
				</div>
				<span
					v-if="reminderLine(person)"
					class="col-start-2 text-xs"
					:class="overdue && !person.reminded ? 'text-ink-red-7' : 'text-ink-gray-5'"
					>{{ reminderLine(person) }}</span
				>
			</div>
			<div
				v-if="reminderSteps.length"
				class="mt-1.5 flex flex-col rounded-3 border border-outline-gray-2 px-3 py-2.5"
			>
				<span class="mb-2 text-xs text-ink-gray-5">Feedback reminders</span>
				<div
					v-for="(step, index) in reminderSteps"
					:key="step.title"
					class="grid grid-cols-[14px_minmax(0,1fr)] gap-x-2.5"
				>
					<span class="flex flex-col items-center">
						<span
							class="flex size-3.5 shrink-0 items-center justify-center rounded-full"
							:class="
								step.done
									? 'bg-surface-gray-7 text-white'
									: 'border border-outline-gray-3 bg-surface-base'
							"
							aria-hidden="true"
						>
							<span v-if="step.done" class="lucide-check size-2.5" />
						</span>
						<span
							v-if="index < reminderSteps.length - 1"
							class="min-h-3 w-px flex-1"
							:class="step.done ? 'bg-surface-gray-7' : 'bg-outline-gray-2'"
							aria-hidden="true"
						/>
					</span>
					<span class="flex flex-col gap-px pb-2">
						<span class="text-sm text-ink-gray-8">{{ step.title }}</span>
						<span class="text-xs text-ink-gray-5">{{ step.sub }}</span>
					</span>
				</div>
			</div>
			<span
				v-if="outlook"
				class="mt-1.5 flex items-center gap-2 rounded-3 px-2.5 py-2 text-sm"
				:class="
					outlook.alert
						? 'bg-surface-red-2 text-ink-red-7'
						: 'bg-surface-gray-2 text-ink-gray-7'
				"
			>
				<span class="lucide-file-text size-3.5 shrink-0" aria-hidden="true" />
				{{ outlook.text }}
			</span>
		</div>
		<RescheduleDialog
			v-model:open="rescheduleOpen"
			:event="event"
			@rescheduled="
				(date, notify, timeMoved) => emit('moved', date, event, notify, timeMoved)
			"
		/>
		<CancelInterviewDialog
			v-model:open="cancelOpen"
			:event="event"
			@cancelled="(emailed) => emit('cancelled', event, emailed)"
		/>
		<ConfirmSend
			v-if="confirmAsk"
			v-model:open="confirmOpen"
			:title="confirmAsk.title"
			:message="confirmAsk.message"
			:send="confirmAsk.send"
		/>
		<EmailDialog
			v-if="event.email"
			v-model:open="emailOpen"
			:applicant="event.job_applicant"
			:applicant-name="event.applicant_name"
			:email="event.email"
			:default-subject="`Your interview for ${event.job_title ?? 'the role'}`"
		/>
	</aside>
</template>
