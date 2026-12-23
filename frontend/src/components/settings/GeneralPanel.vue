<script setup lang="ts">
import { computed } from "vue";
import { MultiSelect, Select, TextInput } from "frappe-ui";
import LinkCombobox from "../LinkCombobox.vue";
import SettingsField from "./SettingsField.vue";
import SettingsFooter from "./SettingsFooter.vue";
import SettingsPage from "./SettingsPage.vue";
import SettingsSection from "./SettingsSection.vue";
import { DocType, JobApplicantStatus, LinkDocType, StageEmailMode } from "../../constants";
import type { Settings } from "../../data/settings";
import { useSettingsForm, wholeNumber } from "./settingsForm";

const props = defineProps<{ settings: Settings }>();
const emit = defineEmits<{ saved: [] }>();

const OUTGOING_ACCOUNTS = JSON.stringify([["enable_outgoing", "=", 1]]);

const { form, changed, saving, error, reset, save } = useSettingsForm(
	() => props.settings,
	({ settings }) => ({
		fresh_days: settings.fresh_days,
		stage_email_mode: settings.stage_email_mode,
		closed_statuses: settings.closed_statuses,
		email_account: settings.email_account,
		default_rejection_reason: settings.default_rejection_reason,
	}),
	() => emit("saved")
);

const ALWAYS_CLOSED: string[] = [JobApplicantStatus.ACCEPTED, JobApplicantStatus.REJECTED];
const closedOptions = computed(() =>
	props.settings.applicant_statuses.map((status) => ({
		label: status,
		value: status,
		disabled: ALWAYS_CLOSED.includes(status),
	}))
);
const closedStatuses = computed({
	get: () =>
		[...new Set([...ALWAYS_CLOSED, ...(form.value.closed_statuses ?? "").split("\n")])].filter(
			Boolean
		),
	set: (statuses: (string | number)[]) =>
		(form.value.closed_statuses =
			[...new Set(statuses.map(String))]
				.filter((status) => !ALWAYS_CLOSED.includes(status))
				.join("\n") || null),
});

function saveGeneral() {
	const values = form.value;
	save({
		settings: {
			...values,
			fresh_days: values.fresh_days ?? 0,
			stage_email_mode: values.stage_email_mode || StageEmailMode.ASK,
		},
	});
}
</script>

<template>
	<SettingsPage title="General" description="How Next Hire counts candidates and sends email.">
		<SettingsSection title="Candidates">
			<div class="grid grid-cols-1 gap-x-4 sm:grid-cols-2 gap-y-3">
				<SettingsField
					label="New for (working days)"
					description="Applicants from the last this many working days, Monday to Friday, show as New. 1 means the last 24 hours, and Friday's applicants stay new until Monday. 0 turns New off."
				>
					<TextInput
						:model-value="form.fresh_days ?? ''"
						type="number"
						min="0"
						:disabled="!settings.can_write"
						@update:model-value="
							(text: string) => (form.fresh_days = wholeNumber(text))
						"
					/>
				</SettingsField>
				<SettingsField
					label="Stage emails"
					description="When a candidate moves to a stage with email templates. With Ask before sending, the person who moves the candidate chooses. The job's first stage always sends, because a candidate who applies on the website enters it with nobody to ask."
				>
					<Select
						:model-value="form.stage_email_mode || StageEmailMode.ASK"
						:options="Object.values(StageEmailMode)"
						:disabled="!settings.can_write"
						@update:model-value="
							(value) => (form.stage_email_mode = value ? String(value) : null)
						"
					/>
				</SettingsField>
				<SettingsField
					label="Closed statuses"
					description="The statuses that end a candidate's process. A candidate with one of them is left out of the active counts and lists, the overdue reminders and match scoring."
					class="sm:col-span-2"
				>
					<MultiSelect
						v-model="closedStatuses"
						:options="closedOptions"
						placeholder="Pick statuses"
						:disabled="!settings.can_write"
						class="w-full min-w-0"
					/>
				</SettingsField>
			</div>
		</SettingsSection>

		<SettingsSection title="Email">
			<div class="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
				<SettingsField
					label="Outgoing email account"
					description="Every email Next Hire sends goes out from this account: stage emails, reminders, rejections, offers and emails written on the Candidate page, where it is the From to start with. Empty uses the site's default outgoing account."
				>
					<LinkCombobox
						v-model="form.email_account"
						:doctype="LinkDocType.EMAIL_ACCOUNT"
						:filters="OUTGOING_ACCOUNTS"
						placeholder="The site's default"
						:disabled="!settings.can_write"
					/>
				</SettingsField>
			</div>
		</SettingsSection>

		<SettingsSection title="Rejections">
			<div class="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
				<SettingsField
					label="Default rejection reason"
					description="Reject starts with it, and you can change it there. A candidate rejected without a reason gets it: by an automated job, in Desk or by another app. Its email goes out when a reason has none."
				>
					<LinkCombobox
						v-model="form.default_rejection_reason"
						:doctype="DocType.REJECTION_REASON"
						placeholder="No default"
						:disabled="!settings.can_write"
					/>
				</SettingsField>
			</div>
		</SettingsSection>
	</SettingsPage>
	<SettingsFooter
		:editable="settings.can_write"
		:changed="changed"
		:saving="saving"
		:error="error"
		@cancel="reset"
		@save="saveGeneral"
	/>
</template>
