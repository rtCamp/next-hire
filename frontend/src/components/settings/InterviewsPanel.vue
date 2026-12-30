<script setup lang="ts">
import { computed } from "vue";
import { Select, SettingsRow, Switch, TextInput, TimePicker } from "frappe-ui";
import LinkCombobox from "../LinkCombobox.vue";
import SettingsField from "./SettingsField.vue";
import SettingsFooter from "./SettingsFooter.vue";
import SettingsPage from "./SettingsPage.vue";
import SettingsSection from "./SettingsSection.vue";
import { EMAIL_TEMPLATE } from "../../constants";
import { setInterviewNotes } from "../../data/boot";
import type { Settings } from "../../data/settings";
import { useSettingsForm } from "./settingsForm";

const props = defineProps<{ settings: Settings }>();
const emit = defineEmits<{ saved: [] }>();

type Reminders = {
	interview_enabled: boolean;
	interview_template: string | null;
	remind_before: string | null;
	feedback_enabled: boolean;
	feedback_template: string | null;
};

const DEFAULT_REMIND_BEFORE = "00:15:00";

const DEFAULT_DAY_START = "09:00";
const DEFAULT_DAY_END = "19:00";
const SLOT_INTERVALS = ["15", "30", "60"].map((value) => ({
	label: `${value} minutes`,
	value,
}));

function hhmm(value: string | null | undefined, fallback: string): string {
	if (!value) return fallback;
	const [hours, minutes = "00"] = value.split(":");
	return `${hours.padStart(2, "0")}:${minutes.padStart(2, "0")}`;
}

function minutesOf(value: string): number {
	const [hours, minutes] = value.split(":").map(Number);
	return hours * 60 + minutes;
}

function pickerTime(value: string | null): string {
	return (value ?? DEFAULT_REMIND_BEFORE).slice(0, 5);
}

function remindersOf(data: Settings): Reminders {
	const reminders = data.reminders;
	return {
		interview_enabled: Boolean(reminders?.interview_enabled),
		interview_template: reminders?.interview_template ?? null,
		remind_before: reminders?.remind_before ?? DEFAULT_REMIND_BEFORE,
		feedback_enabled: Boolean(reminders?.feedback_enabled),
		feedback_template: reminders?.feedback_template ?? null,
	};
}

const { form, changed, saving, error, reset, save } = useSettingsForm(
	() => props.settings,
	(data) => ({
		settings: {
			interview_day_start: hhmm(data.settings.interview_day_start, DEFAULT_DAY_START),
			interview_day_end: hhmm(data.settings.interview_day_end, DEFAULT_DAY_END),
			slot_interval: data.settings.slot_interval || "30",
			candidate_interview_template: data.settings.candidate_interview_template,
			booking_link_template: data.settings.booking_link_template,
			feedback_alerts: data.settings.feedback_alerts,
			interview_transcripts: data.settings.interview_transcripts,
			interview_notes_keep_days: data.settings.interview_notes_keep_days ?? 90,
		},
		reminders: remindersOf(data),
	}),
	() => {
		setInterviewNotes(Boolean(form.value.settings.interview_transcripts));
		emit("saved");
	}
);

const canWriteReminders = computed(() => Boolean(props.settings.reminders?.can_write));
const editable = computed(() => props.settings.can_write || canWriteReminders.value);

const hoursValid = computed(
	() =>
		minutesOf(form.value.settings.interview_day_end) -
			minutesOf(form.value.settings.interview_day_start) >=
		Number(form.value.settings.slot_interval || 30)
);

const ready = computed(() => {
	const reminders = form.value.reminders;
	return (
		hoursValid.value &&
		(!reminders.interview_enabled || Boolean(reminders.interview_template)) &&
		(!reminders.feedback_enabled || Boolean(reminders.feedback_template))
	);
});

function saveInterviews() {
	const { settings, reminders } = form.value;
	save({
		settings: props.settings.can_write
			? {
					...settings,
					feedback_alerts: settings.feedback_alerts ? 1 : 0,
					interview_transcripts: settings.interview_transcripts ? 1 : 0,
					interview_notes_keep_days: Math.max(
						0,
						Number(settings.interview_notes_keep_days) || 0
					),
					interview_day_start: `${settings.interview_day_start}:00`,
					interview_day_end: `${settings.interview_day_end}:00`,
			  }
			: undefined,
		reminders:
			canWriteReminders.value &&
			JSON.stringify(reminders) !== JSON.stringify(remindersOf(props.settings))
				? reminders
				: undefined,
	});
}
</script>

<template>
	<SettingsPage
		title="Interviews"
		description="When interviews can be booked, and who is reminded."
	>
		<SettingsSection title="Interview scheduling">
			<div class="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
				<SettingsField
					label="Day starts"
					description="The first start time Schedule interview and Reschedule offer."
				>
					<TimePicker
						:model-value="form.settings.interview_day_start"
						:interval="30"
						:disabled="!settings.can_write"
						@update:model-value="
							(value: string) =>
								(form.settings.interview_day_start = value
									? value.slice(0, 5)
									: DEFAULT_DAY_START)
						"
					/>
				</SettingsField>
				<SettingsField
					label="Day ends"
					:description="
						hoursValid
							? 'Interviews end by this time.'
							: 'Day ends must be after Day starts, by at least one gap.'
					"
				>
					<TimePicker
						:model-value="form.settings.interview_day_end"
						:interval="30"
						:disabled="!settings.can_write"
						@update:model-value="
							(value: string) =>
								(form.settings.interview_day_end = value
									? value.slice(0, 5)
									: DEFAULT_DAY_END)
						"
					/>
				</SettingsField>
				<SettingsField
					label="Start times every"
					description="The gap between the start times offered."
				>
					<Select
						v-model="form.settings.slot_interval"
						:options="SLOT_INTERVALS"
						:disabled="!settings.can_write"
					/>
				</SettingsField>
				<SettingsField
					label="Candidate interview email"
					description="Sent to the candidate when an interview is scheduled, moved or cancelled, with a calendar file. Empty sends no email."
				>
					<LinkCombobox
						v-model="form.settings.candidate_interview_template"
						:doctype="EMAIL_TEMPLATE"
						placeholder="No email"
						:disabled="!settings.can_write"
					/>
				</SettingsField>
				<SettingsField
					label="Booking link email"
					description="Sent by Send in Scheduling links, with the candidate's own booking link. Empty turns Send off."
				>
					<LinkCombobox
						v-model="form.settings.booking_link_template"
						:doctype="EMAIL_TEMPLATE"
						placeholder="No email"
						:disabled="!settings.can_write"
					/>
				</SettingsField>
			</div>
		</SettingsSection>

		<SettingsSection title="Interview notes">
			<SettingsRow
				title="Take interview notes"
				description="After an online interview, download its transcript, recording link and meeting notes into Interview Notes, for HR, the panel and the job's hiring managers. Off hides Interview Notes everywhere. Meet organizers must reauthorize Google Calendar once in Settings > Integrations, or their interviews are not fetched."
			>
				<Switch
					:model-value="Boolean(form.settings.interview_transcripts)"
					:disabled="!settings.can_write"
					@update:model-value="
						(on: boolean) => (form.settings.interview_transcripts = on ? 1 : 0)
					"
				/>
			</SettingsRow>
			<div
				v-if="form.settings.interview_transcripts"
				class="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2"
			>
				<SettingsField
					label="Keep interview notes for (days)"
					description="Days after the hiring decision before an interview's notes and comments are deleted. Recordings stay with the meeting provider. 0 keeps them."
				>
					<TextInput
						v-model="form.settings.interview_notes_keep_days"
						type="number"
						min="0"
						:disabled="!settings.can_write"
					/>
				</SettingsField>
			</div>
		</SettingsSection>

		<SettingsSection title="Reminders">
			<SettingsRow
				title="Feedback alerts"
				description="When the last interviewer of the panel submits feedback, the candidate's owner (else the job's hiring managers) gets one email with each recommendation, asking them to mark the interview Cleared or Rejected."
			>
				<Switch
					:model-value="Boolean(form.settings.feedback_alerts)"
					:disabled="!settings.can_write"
					@update:model-value="
						(on: boolean) => (form.settings.feedback_alerts = on ? 1 : 0)
					"
				/>
			</SettingsRow>
			<template v-if="settings.reminders">
				<SettingsRow
					title="Interview reminder"
					description="HRMS emails the template to the candidate and the interview panel before each pending interview."
				>
					<Switch
						v-model="form.reminders.interview_enabled"
						:disabled="!canWriteReminders"
					/>
				</SettingsRow>
				<div
					v-if="form.reminders.interview_enabled"
					class="grid grid-cols-1 gap-x-4 sm:grid-cols-2 gap-y-3"
				>
					<SettingsField
						label="Interview reminder template"
						description="Required. It is rendered with the Interview."
					>
						<LinkCombobox
							v-model="form.reminders.interview_template"
							:doctype="EMAIL_TEMPLATE"
							:disabled="!canWriteReminders"
						/>
					</SettingsField>
					<SettingsField
						label="Remind before (hours:minutes)"
						description="How far ahead HRMS looks for interviews. HRMS compares only the interview date, so the email goes early on the interview day, or the evening before when this reaches past midnight."
					>
						<TimePicker
							:model-value="pickerTime(form.reminders.remind_before)"
							:interval="15"
							:disabled="!canWriteReminders"
							@update:model-value="
								(value: string) =>
									(form.reminders.remind_before = value
										? `${value.slice(0, 5)}:00`
										: null)
							"
						/>
					</SettingsField>
				</div>
				<SettingsRow
					title="Feedback reminder"
					description="Interviewers who have not given feedback get the template an hour after a pending interview ends, then once a day for 5 days, until they submit or the interview is decided. For an interview marked Under Review, HRMS sends it once a day."
				>
					<Switch
						v-model="form.reminders.feedback_enabled"
						:disabled="!canWriteReminders"
					/>
				</SettingsRow>
				<div class="grid grid-cols-1 gap-x-4 sm:grid-cols-2 gap-y-3">
					<SettingsField
						label="Feedback reminder template"
						description="Required for the feedback reminder. Remind (on Home, the candidate and the Calendar) emails it too. It can use the Interview's fields and {{ applicant_name }}, {{ job_title }}, {{ interview_date }}, {{ candidate_url }} and {{ feedback_url }}, which opens the Evaluate form."
					>
						<LinkCombobox
							v-model="form.reminders.feedback_template"
							:doctype="EMAIL_TEMPLATE"
							:disabled="!canWriteReminders"
						/>
					</SettingsField>
				</div>
			</template>
		</SettingsSection>
	</SettingsPage>
	<SettingsFooter
		:editable="editable"
		:changed="changed"
		:ready="ready"
		:saving="saving"
		:error="error"
		@cancel="reset"
		@save="saveInterviews"
	/>
</template>
