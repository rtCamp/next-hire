<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Button, Checkbox, Dialog, Select, Textarea, TextInput } from "frappe-ui";
import LinkCombobox from "../../../components/LinkCombobox.vue";
import MeetingField from "./MeetingField.vue";
import PanelTimeline from "./PanelTimeline.vue";
import SlotPicker from "./SlotPicker.vue";
import { longDate, siteToday, timeRange, weekdayDate } from "../../../data/format";
import { showError } from "../../../data/notify";
import { personOf, type Person } from "../../../data/people";
import { eventState, minutes } from "../utils/dates";
import { clock, hasPassed, workingDays } from "../utils/slots";
import {
	meetingProblem,
	rescheduleInterview,
	useCalendarCall,
	CANDIDATE_EMAIL_SETTING,
	type CalendarEvent,
	type SchedulingSetup,
	type MeetingType,
} from "../utils/api";
import DialogBody from "../../../components/DialogBody.vue";

const props = defineProps<{ event: CalendarEvent }>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ rescheduled: [date: string, notify: boolean, moved: boolean] }>();

const REASONS = [
	"Interviewer unavailable",
	"Candidate asked to move it",
	"Panel is changing",
	"Clashes with another interview",
	"Other",
];

const day = ref(props.event.date);
const start = ref<number | null>(null);
const duration = ref(60);
const panel = ref<Person[]>([]);
const reason = ref(REASONS[0]);
const otherReason = ref("");
const meetingType = ref<MeetingType | null>(null);
const meetingDetail = ref("");
const notify = ref(true);
const note = ref("");
/** Who is busy at the picked time, by name (from the time picker). */
const clash = ref<string[]>([]);
/** The start of an interview under way, which may stay so its end or panel can change. */
const ownStart = computed(() =>
	eventState(props.event) === "now" && props.event.from_time
		? { day: props.event.date, start: minutes(props.event.from_time) }
		: null
);
const passed = computed(
	() =>
		start.value != null &&
		!(ownStart.value?.day === day.value && ownStart.value.start === start.value) &&
		hasPassed(day.value, start.value)
);

// Each opening starts from the interview as it is now.
watch(
	open,
	(isOpen) => {
		if (!isOpen) return;
		const event = props.event;
		// A past interview moves to a day from today on.
		const firstDay = workingDays(siteToday(), 1)[0];
		day.value = event.date < firstDay ? firstDay : event.date;
		start.value = ownStart.value?.start ?? null;
		duration.value =
			event.from_time && event.to_time
				? Math.max(minutes(event.to_time) - minutes(event.from_time), 15)
				: 60;
		panel.value = event.panel.map(({ user, full_name, image }) => ({
			user,
			full_name,
			image,
		}));
		reason.value = REASONS[0];
		otherReason.value = "";
		meetingType.value = event.meeting_type;
		// The pasted link; an older Google Meet interview has its link as `meeting_link`.
		meetingDetail.value = event.location ?? event.meeting_link ?? "";
		notify.value = true;
		note.value = "";
	},
	{ immediate: true }
);

/** What the meeting type still needs (a link, a number, an address). */
// A booked interview keeps the meeting frappe_appointment made: only its time moves.
const problem = computed(() =>
	props.event.booked
		? null
		: meetingProblem(meetingType.value, meetingDetail.value, autoTypes.value)
);
// The meetings Next Hire makes when no link is pasted (only on an interview whose
// invites went to Google), and whether the candidate gets an email.
const setup = useCalendarCall<SchedulingSetup>(
	"get_scheduling_setup",
	undefined,
	() => open.value
);
const autoTypes = computed<MeetingType[]>(() => {
	if (!props.event.invited || !setup.data) return [];
	return [
		...(setup.data.google_meet ? (["google_meet"] as const) : []),
		...(setup.data.zoom ? (["zoom"] as const) : []),
	];
});

const addUser = ref<string | null>(null);
watch(addUser, async (user) => {
	if (!user) return;
	addUser.value = null;
	if (panel.value.some((person) => person.user === user)) return;
	panel.value = [...panel.value, await personOf(user)];
});
const users = computed(() => panel.value.map((person) => person.user));
const names = computed(() =>
	Object.fromEntries(panel.value.map((person) => [person.user, person.full_name]))
);

const current = computed(
	() =>
		`${longDate(props.event.date)}${
			props.event.from_time
				? ` · ${timeRange(props.event.from_time, props.event.to_time)}`
				: ""
		}`
);
const summary = computed(() => {
	if (start.value == null) return "Pick a time";
	const when = `New time: ${weekdayDate(day.value)} · ${timeRange(
		clock(start.value),
		clock(start.value + duration.value)
	)}`;
	if (problem.value) return problem.value;
	return [
		moved.value ? when : "",
		clash.value.length ? `${clash.value.join(", ")} will have a clash` : "",
	]
		.filter(Boolean)
		.join(" · ");
});
const saveLabel = computed(() => {
	if (clash.value.length) return "Reschedule anyway";
	const verb = moved.value ? "Reschedule" : "Save";
	return notify.value && !nothingToSend.value ? `${verb} and notify` : verb;
});
const firstName = computed(() => props.event.applicant_name.split(" ")[0]);
// What reschedule_interview sends: a new time or link to the candidate and the panel it
// keeps, and the interview to members added.
const moved = computed(
	() =>
		start.value != null &&
		(day.value !== props.event.date ||
			!props.event.from_time ||
			start.value !== minutes(props.event.from_time) ||
			start.value + duration.value !== minutes(props.event.to_time ?? props.event.from_time))
);
const linkChanged = computed(
	() =>
		meetingType.value !== props.event.meeting_type ||
		meetingDetail.value.trim() !== (props.event.location ?? props.event.meeting_link ?? "")
);
const change = computed(() =>
	moved.value ? "new time" : linkChanged.value ? "new meeting link" : null
);
const kept = computed(
	() =>
		panel.value.filter((person) => props.event.panel.some((row) => row.user === person.user))
			.length
);
const added = computed(() => panel.value.length - kept.value);
const nothingToSend = computed(() => !change.value && !added.value);
const notifyLabel = computed(() =>
	moved.value
		? "Email the new time to everyone"
		: linkChanged.value
		? "Email the new link to everyone"
		: "Email the interview to members added"
);
const notifyText = computed(() => {
	if (start.value == null) return "Pick a new time, or change the panel or link";
	const parts: string[] = [];
	const invite = props.event.invited ? "an updated invite" : "an email";
	if (change.value && kept.value)
		parts.push(
			kept.value === 1
				? `1 panelist gets ${invite}`
				: `${kept.value} panelists get ${invite}`
		);
	if (added.value)
		parts.push(
			`${added.value} added ${added.value === 1 ? "gets" : "get"} ${
				props.event.invited ? "an invite" : "the interview by email"
			}`
		);
	if (!change.value)
		return parts.length
			? parts.join("; ")
			: "The time and link stay the same: nothing to send";
	const candidate =
		setup.data && !setup.data.candidate_email
			? `${props.event.applicant_name} gets no email: set a Candidate interview email in ${CANDIDATE_EMAIL_SETTING}`
			: `${props.event.applicant_name} gets an email with the ${change.value}`;
	return [candidate, ...parts].join("; ");
});
const reasonText = computed(() =>
	reason.value === "Other" ? otherReason.value.trim() : reason.value
);
const reasonOptions = REASONS.map((label) => ({ label, value: label }));

const saving = ref(false);
async function save() {
	if (start.value == null || !panel.value.length || !reasonText.value) return;
	saving.value = true;
	try {
		const result = await rescheduleInterview({
			interview: props.event.name,
			scheduled_on: day.value,
			from_time: clock(start.value),
			to_time: clock(start.value + duration.value),
			interviewers: users.value,
			reason: reasonText.value,
			note: note.value.trim() || null,
			notify: notify.value,
			meeting_type: meetingType.value,
			location: meetingDetail.value || null,
		});
		// The Calendar shows the toast, with Undo: this dialog closes now.
		open.value = false;
		emit("rescheduled", result.date, notify.value, result.moved);
	} catch (error) {
		showError(error, "Could not reschedule the interview");
	} finally {
		saving.value = false;
	}
}
</script>

<template>
	<!-- The canvas "Calendar · Reschedule modal" board: one column, 672px wide. -->
	<Dialog v-model:open="open" title="Reschedule interview" size="2xl" :dismissible="!saving">
		<Dialog.Description class="-mt-2 mb-1 text-p-base text-ink-gray-6">
			{{ [event.applicant_name, event.round].filter(Boolean).join(" · ") }} · currently
			<span class="line-through">{{ current }}</span>
		</Dialog.Description>
		<DialogBody>
			<div class="flex flex-col gap-5 py-2">
				<SlotPicker
					v-model:day="day"
					v-model:start="start"
					v-model:duration="duration"
					v-model:clash="clash"
					variant="modal"
					:users="users"
					:names="names"
					:applicant="event.job_applicant"
					:applicant-name="event.applicant_name"
					:exclude="event.name"
					:own-start="ownStart"
				/>

				<PanelTimeline
					:day="day"
					:start="start"
					:duration="duration"
					:panel="panel"
					:exclude="event.name"
					@remove="(user) => (panel = panel.filter((person) => person.user !== user))"
				>
					<template #add>
						<div class="w-48">
							<LinkCombobox
								v-model="addUser"
								doctype="User"
								placeholder="Add interviewer"
								hiring-first
							/>
						</div>
					</template>
				</PanelTimeline>

				<div class="flex flex-col gap-1.5">
					<span class="text-sm text-ink-gray-7">Reason</span>
					<Select v-model="reason" :options="reasonOptions" aria-label="Reason" />
				</div>
				<div v-if="reason === 'Other'" class="-mt-1.5 flex flex-col gap-1.5">
					<span class="text-sm text-ink-gray-7">Tell us more</span>
					<TextInput
						v-model="otherReason"
						placeholder="e.g. Panel moved to a client visit"
						aria-label="Tell us more"
					/>
				</div>

				<p v-if="event.booked" class="text-p-sm text-ink-gray-6">
					{{ firstName }} booked this time through Frappe Appointment, which moves the
					meeting and emails everyone the new time.
				</p>
				<MeetingField
					v-else
					v-model:type="meetingType"
					v-model:detail="meetingDetail"
					:auto="autoTypes"
					row
				/>

				<p
					v-if="!event.booked && (start == null || nothingToSend)"
					class="text-p-sm text-ink-gray-6"
				>
					{{ notifyText }}
				</p>
				<div v-else-if="!event.booked" class="flex flex-col gap-2.5">
					<Checkbox v-model="notify" :label="notifyLabel">
						<template #description>{{ notifyText }}</template>
					</Checkbox>
					<div v-if="notify" class="ps-6">
						<Textarea
							v-model="note"
							:rows="2"
							:placeholder="`Add a note for ${firstName} (optional), e.g. Sorry for the change, the panel had a conflict`"
							aria-label="Note"
						/>
					</div>
				</div>
			</div>
		</DialogBody>

		<template #actions>
			<div class="flex items-center justify-between gap-2 max-sm:flex-wrap">
				<span
					class="min-w-0 truncate text-sm max-sm:basis-full max-sm:whitespace-normal"
					:class="clash.length || problem ? 'text-ink-amber-8' : 'text-ink-gray-6'"
					>{{ summary }}</span
				>
				<span class="ms-auto flex shrink-0 gap-2">
					<Button label="Cancel" :disabled="saving" @click="open = false" />
					<Button
						variant="solid"
						:label="saveLabel"
						:disabled="
							start == null ||
							passed ||
							!panel.length ||
							!reasonText ||
							Boolean(problem)
						"
						:loading="saving"
						@click="save"
					/>
				</span>
			</div>
		</template>
	</Dialog>
</template>
