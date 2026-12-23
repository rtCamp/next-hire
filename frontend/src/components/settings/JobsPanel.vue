<script setup lang="ts">
import { computed } from "vue";
import { Select, TextInput } from "frappe-ui";
import LinkCombobox from "../LinkCombobox.vue";
import SettingsField from "./SettingsField.vue";
import SettingsFooter from "./SettingsFooter.vue";
import SettingsPage from "./SettingsPage.vue";
import SettingsSection from "./SettingsSection.vue";
import {
	DocType,
	INTERVIEW_PIPELINE_TEMPLATE,
	INTERVIEW_STAGE,
	LinkDocType,
} from "../../constants";
import type { Settings } from "../../data/settings";
import { textOrNull, useSettingsForm } from "./settingsForm";

const props = defineProps<{ settings: Settings }>();
const emit = defineEmits<{ saved: [] }>();

const { form, changed, saving, error, reset, save } = useSettingsForm(
	() => props.settings,
	({ settings }) => ({
		hiring_manager_role: settings.hiring_manager_role,
		default_pipeline_template: settings.default_pipeline_template,
		assignment_stage: settings.assignment_stage,
		assignment_status: settings.assignment_status,
		assignment_missed_reason: settings.assignment_missed_reason,
		careers_site_url: settings.careers_site_url,
		careers_job_path: settings.careers_job_path,
		referral_parameter: settings.referral_parameter,
	}),
	() => emit("saved")
);

const KEEP_STATUS = "__keep__";
const statusOptions = computed(() => [
	{ label: "Keep the status", value: KEEP_STATUS },
	...props.settings.applicant_statuses.map((status) => ({ label: status, value: status })),
]);

function saveJobs() {
	const values = form.value;
	save({
		settings: {
			...values,
			assignment_status: values.assignment_stage ? values.assignment_status : null,
			assignment_missed_reason: values.assignment_stage
				? values.assignment_missed_reason
				: null,
		},
	});
}
</script>

<template>
	<SettingsPage
		title="Jobs"
		description="How a new job starts, its assignment and its careers page."
	>
		<SettingsSection>
			<div class="grid grid-cols-1 gap-x-4 sm:grid-cols-2 gap-y-3">
				<SettingsField
					label="Hiring manager role"
					description="The Hiring Manager picker on a job lists only users with this role. Empty lists every desk user."
				>
					<LinkCombobox
						v-model="form.hiring_manager_role"
						:doctype="LinkDocType.ROLE"
						placeholder="Every desk user"
						:disabled="!settings.can_write"
					/>
				</SettingsField>
				<SettingsField
					label="Default pipeline template"
					description="A new job starts with the stages of this template. HR can pick another template, or change the stages, on the job."
				>
					<LinkCombobox
						v-model="form.default_pipeline_template"
						:doctype="INTERVIEW_PIPELINE_TEMPLATE"
						placeholder="No template"
						:disabled="!settings.can_write"
					/>
				</SettingsField>
			</div>
		</SettingsSection>

		<SettingsSection
			title="Assignments"
			description="A job with an assignment has Days to Complete on its Assignment tab."
		>
			<div class="grid grid-cols-1 gap-x-4 sm:grid-cols-2 gap-y-3">
				<SettingsField
					label="Assignment stage"
					description="A candidate who enters this stage starts the job's assignment and gets a deadline: that day plus the job's Days to Complete."
				>
					<LinkCombobox
						v-model="form.assignment_stage"
						:doctype="INTERVIEW_STAGE"
						placeholder="No assignment stage"
						:disabled="!settings.can_write"
					/>
				</SettingsField>
				<SettingsField
					v-if="form.assignment_stage"
					label="Status on entering it"
					description="The candidate's status while they work on the assignment, for example Waiting For Response."
				>
					<Select
						:model-value="form.assignment_status || KEEP_STATUS"
						:options="statusOptions"
						:disabled="!settings.can_write"
						@update:model-value="
							(value) =>
								(form.assignment_status =
									!value || value === KEEP_STATUS ? null : String(value))
						"
					/>
				</SettingsField>
				<SettingsField
					v-if="form.assignment_stage"
					label="Reject missed deadlines with"
					description="Every day at 4 AM, a candidate still in the assignment stage after their deadline, who sent no assignment links, is rejected with this reason and gets its email, else the default reason's. Empty uses the default rejection reason, with neither, nobody is rejected."
				>
					<LinkCombobox
						v-model="form.assignment_missed_reason"
						:doctype="DocType.REJECTION_REASON"
						:placeholder="
							settings.settings.default_rejection_reason || 'Do not reject'
						"
						:disabled="!settings.can_write"
					/>
				</SettingsField>
			</div>
		</SettingsSection>

		<SettingsSection
			title="Careers site"
			description="With a careers site, a job page links to its post there and makes referral links."
		>
			<div class="grid grid-cols-1 gap-x-4 sm:grid-cols-2 gap-y-3">
				<SettingsField
					label="Careers site URL"
					description="Where candidates see your jobs. Empty hides the careers links."
					class="sm:col-span-2"
				>
					<TextInput
						:model-value="form.careers_site_url ?? ''"
						type="url"
						placeholder="https://careers.example.com"
						:disabled="!settings.can_write"
						@update:model-value="
							(text: string) => (form.careers_site_url = textOrNull(text))
						"
					/>
				</SettingsField>
				<template v-if="form.careers_site_url">
					<SettingsField
						label="Job page path"
						description="Where a job's post is on the site. {name} is the job's ID, {route} its route."
					>
						<TextInput
							:model-value="form.careers_job_path ?? ''"
							placeholder="/job/{name}/"
							:disabled="!settings.can_write"
							@update:model-value="
								(text: string) => (form.careers_job_path = textOrNull(text))
							"
						/>
					</SettingsField>
					<SettingsField
						label="Referral parameter"
						description="A referral link adds this to the job's address, with the referring employee's ID. The careers site saves it as the applicant's Employee Referral."
					>
						<TextInput
							:model-value="form.referral_parameter ?? ''"
							placeholder="ref"
							:disabled="!settings.can_write"
							@update:model-value="
								(text: string) => (form.referral_parameter = textOrNull(text))
							"
						/>
					</SettingsField>
				</template>
			</div>
		</SettingsSection>
	</SettingsPage>
	<SettingsFooter
		:editable="settings.can_write"
		:changed="changed"
		:saving="saving"
		:error="error"
		@cancel="reset"
		@save="saveJobs"
	/>
</template>
