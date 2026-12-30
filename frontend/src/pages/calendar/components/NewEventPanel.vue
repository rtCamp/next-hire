<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Button, Checkbox, Spinner, toast } from "frappe-ui";
import UserAvatar from "../../../components/UserAvatar.vue";
import LinkCombobox from "../../../components/LinkCombobox.vue";
import ConnectGoogleNote from "./ConnectGoogleNote.vue";
import MeetingField from "./MeetingField.vue";
import SlotPicker from "./SlotPicker.vue";
import TruncatedText from "./TruncatedText.vue";
import { LinkDocType } from "../../../constants";
import { longDate, timeRange } from "../../../data/format";
import { needsMeetAccess, useGoogle } from "../../../data/integrations";
import { showError } from "../../../data/notify";
import { openSettings } from "../../../data/settingsDialog";
import { personOf, type Person } from "../../../data/people";
import { typeColor } from "../../../data/typeColors";
import { busyColors, busyHues } from "../../../data/avatarTheme";
import { PASSED_TEXT, clock, hasPassed } from "../utils/slots";
import {
	getMatchScores,
	meetingProblem,
	scheduleInterview,
	useCalendarCall,
	CANDIDATE_EMAIL_SETTING,
	type SchedulingSetup,
	type MeetingType,
	type ScheduleOptions,
} from "../utils/api";

const slot = defineModel<{ day: string; start: number | null; duration: number }>("slot", {
	required: true,
});
const applicant = defineModel<string | null>("applicant", { required: true });
const props = defineProps<{
	interviewType?: string | null;
}>();
const emit = defineEmits<{ close: []; scheduled: [interview: string, date: string] }>();

const options = useCalendarCall<ScheduleOptions>(
	"get_schedule_options",
	() => ({ applicant: applicant.value }),
	() => Boolean(applicant.value)
);

const day = computed({
	get: () => slot.value.day,
	set: (value: string) => (slot.value = { ...slot.value, day: value }),
});
const start = computed({
	get: () => slot.value.start,
	set: (value: number | null) => (slot.value = { ...slot.value, start: value }),
});
const duration = computed({
	get: () => slot.value.duration,
	set: (value: number) => (slot.value = { ...slot.value, duration: value }),
});

// Each candidate's resume match in the picker, as the board shows it ("84%").
const matches = ref<Record<string, number | null>>({});
async function loadMatches(values: string[]) {
	const missing = values.filter((value) => !(value in matches.value));
	if (!missing.length) return;
	try {
		const scores = await getMatchScores(missing);
		matches.value = { ...matches.value, ...scores };
	} catch (error) {
		showError(error, "Could not load the match scores");
	}
}
function matchOf(value: string): string | undefined {
	const score = matches.value[value];
	return score == null ? undefined : `${Math.round(score)}%`;
}

// The user's own Google Calendar, whichever candidate is picked. Until it loads, no
// "Connect" note shows.
const google = useGoogle();
// Invites need a calendar that pushes interviews to Google.
const canInvite = computed(() =>
	Boolean(google.data?.calendar?.connected && google.data.calendar.push)
);

const stage = ref<string | null>(null);
// The interviewers, shared with the page, which shows when they are busy on the grid.
const panel = defineModel<Person[]>("panel", { default: () => [] });

// Whose busy times the Day and Week grid shows, each interviewer in their own color
// (`busyHues`, the page uses the same), the candidate in gray. The page holds the
// hidden ones (`v-model:busy-hidden`), not the URL.
const CANDIDATE_KEY = "candidate";
const busyHidden = defineModel<string[]>("busyHidden", { default: () => [] });
function busyShown(key: string): boolean {
	return !busyHidden.value.includes(key);
}
function toggleBusy(key: string) {
	busyHidden.value = busyShown(key)
		? [...busyHidden.value, key]
		: busyHidden.value.filter((item) => item !== key);
}
const hues = computed(() => busyHues(panel.value.map((person) => person.full_name)));
/** The swatch of a person's busy times: their hue, or gray for the candidate (-1). */
function swatch(index: number) {
	const { stripe, edge } = busyColors(index < 0 ? "gray" : hues.value[index] ?? "gray");
	return {
		borderLeft: `2px solid ${edge}`,
		backgroundImage: `repeating-linear-gradient(135deg, ${stripe} 0 2px, transparent 2px 5px)`,
	};
}
const meetingType = ref<MeetingType | null>(null);
const meetingDetail = ref("");
const sendInvites = ref(false);
// The candidate is not on the panel's invite: they get the time and how to join by email.
const emailCandidate = ref(true);
// Off by default: HR picks the time here, and a stage email may carry its own booking
// or meeting link.
const sendEmails = ref(false);

// The candidate's options have arrived: not the last candidate's, still on screen
// while the new answer loads.
const optionsReady = computed(
	() => Boolean(options.data) && options.data?.applicant.name === applicant.value
);
// Start from the stage of the interview picked in Scheduling links, else the candidate's
// default stage, and its panel, once per candidate. A fresh answer for the same
// candidate keeps what HR already changed.
watch(
	[() => (optionsReady.value ? options.data!.applicant.name : null), () => props.interviewType],
	([name]) => {
		const data = options.data;
		if (!name || !data) return;
		const tracked = props.interviewType
			? data.stages.find((row) => row.interview_type === props.interviewType)
			: undefined;
		stage.value = tracked?.stage ?? data.default_stage;
		sendEmails.value = false;
		panel.value = data.stages.find((row) => row.stage === stage.value)?.panel ?? [];
	}
);
// With Google, invites go out by default.
watch(
	() => (google.data ? canInvite.value : undefined),
	(connected) => {
		if (connected !== undefined) sendInvites.value = connected;
	},
	{ immediate: true }
);
function pickStage(value: string) {
	stage.value = value;
	panel.value = options.data?.stages.find((row) => row.stage === value)?.panel ?? panel.value;
}

const current = computed(() => options.data?.stages.find((row) => row.stage === stage.value));
const moves = computed(
	() => Boolean(stage.value) && stage.value !== options.data?.applicant.stage
);

// What the candidate hears about this interview: the stage email, the invite, both
// (two times and links if the stage email has its own), or nothing.
const stageEmail = computed(
	() => moves.value && sendEmails.value && Boolean(current.value?.candidate_email)
);
const invites = computed(() => canInvite.value && sendInvites.value);
// The meetings Next Hire makes when no link is pasted, and whether Next Hire Settings
// has the candidate's interview email (without it, the candidate gets none).
const setup = useCalendarCall<SchedulingSetup>("get_scheduling_setup");
const canEmailCandidate = computed(() => Boolean(setup.data?.candidate_email));
const emailsCandidate = computed(() => canEmailCandidate.value && emailCandidate.value);
const notice = computed(() => {
	if (!options.data || !stage.value || !setup.data) return null;
	if (stageEmail.value && emailsCandidate.value)
		return "The candidate gets two emails: the stage email and the interview time. If the stage email has a booking or meeting link, they get a second time or link.";
	if (stageEmail.value)
		return "Only the stage email goes to the candidate, without this time. If the stage email has a booking link, the candidate may book a different time.";
	if (canEmailCandidate.value && !emailCandidate.value)
		return "The candidate gets no email about this interview.";
	return null;
});

// Next Hire makes the meeting only on an interview whose invites go to Google.
const autoTypes = computed<MeetingType[]>(() => {
	if (!invites.value || !setup.data) return [];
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
function remove(user: string) {
	panel.value = panel.value.filter((person) => person.user !== user);
}
const users = computed(() => panel.value.map((person) => person.user));
const names = computed(() =>
	Object.fromEntries(panel.value.map((person) => [person.user, person.full_name]))
);

const when = computed(() =>
	start.value == null
		? "Pick a time"
		: `${longDate(day.value)} · ${timeRange(
				clock(start.value),
				clock(start.value + duration.value)
		  )}`
);

const missing = computed(() => {
	if (!applicant.value) return "Pick a candidate";
	if (!optionsReady.value) return "Loading the candidate…";
	if (!options.data?.stages.length) return "This candidate's job has no interview stage";
	if (!stage.value) return "Pick an interview";
	if (start.value == null) return "Pick a time";
	if (hasPassed(day.value, start.value)) return PASSED_TEXT;
	if (!panel.value.length) return "Add an interviewer";
	return meetingProblem(meetingType.value, meetingDetail.value, autoTypes.value);
});

const saving = ref(false);
async function save() {
	if (missing.value || start.value == null || !applicant.value || !stage.value) return;
	saving.value = true;
	try {
		const result = await scheduleInterview({
			applicant: applicant.value,
			stage: stage.value,
			scheduled_on: day.value,
			from_time: clock(start.value),
			to_time: clock(start.value + duration.value),
			interviewers: users.value,
			meeting_type: meetingType.value,
			location: meetingDetail.value || null,
			send_invites: sendInvites.value,
			// The server sends nothing without a template, also while the setup loads.
			email_candidate: emailCandidate.value,
			...(moves.value ? { send_emails: sendEmails.value } : {}),
		});
		toast.success(`Interview scheduled · ${when.value}`);
		emit("scheduled", result.interview, result.date);
	} catch (error) {
		showError(error, "Could not schedule the interview");
	} finally {
		saving.value = false;
	}
}
</script>

<template>
	<aside
		class="flex w-96 shrink-0 flex-col border-s border-outline-gray-2 bg-surface-base max-lg:absolute max-lg:inset-0 max-lg:z-30 max-lg:w-auto max-lg:border-s-0"
		aria-label="Schedule interview"
	>
		<div class="flex items-center justify-between border-b border-outline-gray-1 px-4 py-3">
			<h2 class="text-lg font-semibold text-ink-gray-9">Schedule interview</h2>
			<Button variant="ghost" icon="lucide-x" aria-label="Close" @click="emit('close')" />
		</div>

		<div class="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4">
			<div class="flex flex-col gap-1.5">
				<span class="text-sm text-ink-gray-6">Candidate</span>
				<LinkCombobox
					v-model="applicant"
					:doctype="LinkDocType.JOB_APPLICANT"
					:item-suffix="matchOf"
					:value-label="options.data?.applicant.applicant_name"
					placeholder="Pick a candidate"
					required
					@loaded="loadMatches"
				/>
				<span v-if="options.data" class="flex items-center gap-2 text-sm text-ink-gray-5">
					<span class="min-w-0 flex-1 truncate">{{
						[options.data.applicant.stage, options.data.applicant.job_title]
							.filter(Boolean)
							.join(" · ")
					}}</span>
					<span
						class="size-3 shrink-0 rounded-1"
						:style="swatch(-1)"
						aria-hidden="true"
					/>
					<Button
						variant="ghost"
						size="sm"
						:icon="busyShown(CANDIDATE_KEY) ? 'lucide-eye' : 'lucide-eye-off'"
						:aria-label="`${
							busyShown(CANDIDATE_KEY) ? 'Hide' : 'Show'
						} the candidate's busy times on the calendar`"
						:title="
							busyShown(CANDIDATE_KEY)
								? 'Busy times shown on the calendar (gray). Click to hide.'
								: 'Busy times hidden. Click to show them on the calendar.'
						"
						@click="toggleBusy(CANDIDATE_KEY)"
					/>
				</span>
			</div>

			<div v-if="applicant" class="flex flex-col gap-1.5">
				<span class="flex items-center gap-2 text-sm text-ink-gray-6">
					Interview
					<Spinner v-if="options.fetching" class="size-3.5" aria-label="Loading" />
				</span>
				<div v-if="options.data?.stages.length" class="flex flex-wrap gap-1.5">
					<Button
						v-for="row in options.data.stages"
						:key="row.stage"
						:variant="row.stage === stage ? 'solid' : 'subtle'"
						:aria-pressed="row.stage === stage"
						:title="row.interview_type"
						@click="pickStage(row.stage)"
					>
						<template #prefix>
							<span class="size-2 rounded-full" :class="typeColor(row.stage).bar" />
						</template>
						{{ row.stage }}
					</Button>
				</div>
				<span v-else-if="options.data" class="text-sm text-ink-gray-5">
					No stage of this candidate's job has an Interview Type. Set one in the job's
					Stages tab.
				</span>
				<span v-if="current" class="text-sm text-ink-gray-5">
					{{ current.interview_type
					}}{{
						current.scheduled_on ? ` · now on ${longDate(current.scheduled_on)}` : ""
					}}
				</span>
				<template v-if="moves && options.data">
					<span class="text-sm text-ink-gray-5">
						This moves {{ options.data.applicant.applicant_name }} to {{ stage }}.
					</span>
					<Checkbox
						v-model="sendEmails"
						:label="`Also send the ${stage} stage emails`"
					/>
				</template>
			</div>

			<div class="flex flex-col">
				<SlotPicker
					v-model:day="day"
					v-model:start="start"
					v-model:duration="duration"
					:users="users"
					:names="names"
					:applicant="applicant"
					:applicant-name="options.data?.applicant.applicant_name"
					:exclude="current?.interview"
				/>
			</div>

			<div class="flex flex-col gap-1.5">
				<span class="text-sm text-ink-gray-6">Interviewers</span>
				<span v-if="panel.length" class="text-xs text-ink-gray-5">
					Their busy times show on the Day and Week calendar, striped in each one's
					color. The eye hides or shows a person's.
				</span>
				<div
					v-for="(person, index) in panel"
					:key="person.user"
					class="flex items-center gap-2.5 rounded-4 px-1 py-1"
				>
					<UserAvatar
						:label="person.full_name"
						:image="person.image ?? undefined"
						size="md"
					/>
					<span class="flex min-w-0 flex-1 flex-col">
						<TruncatedText
							class="text-base text-ink-gray-8"
							:text="person.full_name"
						/>
						<TruncatedText
							v-if="person.designation"
							class="text-sm text-ink-gray-5"
							:text="person.designation"
						/>
					</span>
					<span
						class="size-3 shrink-0 rounded-1"
						:style="swatch(index)"
						aria-hidden="true"
					/>
					<Button
						variant="ghost"
						:icon="busyShown(person.user) ? 'lucide-eye' : 'lucide-eye-off'"
						:aria-label="`${
							busyShown(person.user) ? 'Hide' : 'Show'
						} the busy times of ${person.full_name}`"
						:title="
							busyShown(person.user)
								? 'Busy times shown on the calendar. Click to hide.'
								: 'Busy times hidden. Click to show them on the calendar.'
						"
						@click="toggleBusy(person.user)"
					/>
					<Button
						variant="ghost"
						icon="lucide-x"
						:aria-label="`Remove ${person.full_name}`"
						@click="remove(person.user)"
					/>
				</div>
				<LinkCombobox
					v-model="addUser"
					doctype="User"
					placeholder="Add interviewer"
					hiring-first
				/>
			</div>

			<MeetingField
				v-model:type="meetingType"
				v-model:detail="meetingDetail"
				:auto="autoTypes"
			/>

			<Checkbox
				v-model="sendInvites"
				:disabled="!canInvite"
				:label="
					canInvite
						? `Send calendar invites to the panel (${panel.length})`
						: 'Send calendar invites to the panel'
				"
			/>
			<Checkbox
				v-if="canEmailCandidate"
				v-model="emailCandidate"
				label="Email the candidate the time and how to join"
			/>
			<p v-else-if="setup.data" class="text-xs text-ink-gray-5">
				The candidate gets no email: set a Candidate interview email in
				{{ CANDIDATE_EMAIL_SETTING }}.
			</p>
			<ConnectGoogleNote v-if="google.data && !canInvite" />
			<span
				v-else-if="meetingType === 'google_meet' && needsMeetAccess(google.data)"
				class="flex items-center justify-between gap-2 text-xs text-ink-gray-5"
			>
				Reauthorize Google Calendar to save this interview's transcript.
				<Button
					size="sm"
					label="Open settings"
					class="shrink-0"
					@click="openSettings('integrations')"
				/>
			</span>
			<p v-if="notice" class="flex items-start gap-1.5 text-xs text-ink-amber-8">
				<span class="lucide-triangle-alert mt-px size-3.5 shrink-0" aria-hidden="true" />
				{{ notice }}
			</p>
		</div>

		<div
			class="flex items-center justify-between gap-2 border-t border-outline-gray-1 px-4 py-3"
		>
			<span class="min-w-0 truncate text-sm text-ink-gray-5">{{ missing ?? "" }}</span>
			<span class="flex shrink-0 gap-2">
				<Button label="Cancel" @click="emit('close')" />
				<Button
					variant="solid"
					label="Schedule"
					:disabled="Boolean(missing)"
					:loading="saving"
					@click="save"
				/>
			</span>
		</div>
	</aside>
</template>
