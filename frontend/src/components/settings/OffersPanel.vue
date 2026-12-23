<script setup lang="ts">
import { Button, Select, SettingsRow, Switch, TextInput } from "frappe-ui";
import LinkCombobox from "../LinkCombobox.vue";
import SettingsField from "./SettingsField.vue";
import SettingsFooter from "./SettingsFooter.vue";
import SettingsPage from "./SettingsPage.vue";
import SettingsSection from "./SettingsSection.vue";
import {
	ApproverType,
	DocType,
	EMAIL_TEMPLATE,
	HR_MANAGER_ROLE,
	LinkDocType,
} from "../../constants";
import type { OfferApprover, Settings } from "../../data/settings";
import { useSettingsForm, wholeNumber } from "./settingsForm";

const props = defineProps<{ settings: Settings }>();
const emit = defineEmits<{ saved: [] }>();

const { form, changed, saving, error, reset, save } = useSettingsForm(
	() => props.settings,
	({ settings }) => ({
		offer_expiry_days: settings.offer_expiry_days,
		offer_reminder_template: settings.offer_reminder_template,
		offer_letter_print_format: settings.offer_letter_print_format,
		offer_approval: settings.offer_approval,
		offer_approval_reminder_days: settings.offer_approval_reminder_days,
		offer_approvers: settings.offer_approvers.map((row) => ({ ...row })),
	}),
	() => emit("saved")
);

const LETTER_FILTERS = JSON.stringify({ doc_type: DocType.JOB_OFFER, disabled: 0 });
const APPROVER_TYPES = [
	{ label: "The job's hiring managers", value: ApproverType.HIRING_MANAGERS },
	{ label: "Anyone with a role", value: ApproverType.ROLE },
	{ label: "One person", value: ApproverType.USER },
];

const STARTER_CHAIN: OfferApprover[] = [
	{
		step_name: "Hiring manager",
		approver_type: ApproverType.HIRING_MANAGERS,
		role: null,
		user: null,
	},
	{
		step_name: HR_MANAGER_ROLE,
		approver_type: ApproverType.ROLE,
		role: HR_MANAGER_ROLE,
		user: null,
	},
];

function setApproval(on: boolean) {
	form.value.offer_approval = on ? 1 : 0;
	if (on && !form.value.offer_approvers.length)
		form.value.offer_approvers = STARTER_CHAIN.map((row) => ({ ...row }));
}
function addStep() {
	form.value.offer_approvers.push({
		step_name: "",
		approver_type: ApproverType.ROLE,
		role: null,
		user: null,
	});
}
function removeStep(index: number) {
	form.value.offer_approvers.splice(index, 1);
}
function moveStep(index: number, by: number) {
	const rows = form.value.offer_approvers;
	const to = index + by;
	if (to < 0 || to >= rows.length) return;
	[rows[index], rows[to]] = [rows[to], rows[index]];
}
</script>

<template>
	<SettingsPage
		title="Offers"
		description="How long a job offer stays valid, its reminder, and who approves it."
	>
		<SettingsSection>
			<div class="grid grid-cols-1 gap-x-4 sm:grid-cols-2 gap-y-3">
				<SettingsField
					label="Offer expiry (days)"
					description="Days an offer stays valid after its offer date. Leave empty for offers that do not expire."
				>
					<TextInput
						:model-value="form.offer_expiry_days ?? ''"
						type="number"
						min="0"
						:disabled="!settings.can_write"
						@update:model-value="
							(text: string) => (form.offer_expiry_days = wholeNumber(text))
						"
					/>
				</SettingsField>
				<SettingsField
					label="Offer reminder template"
					description="With a template, Offers in flight shows Nudge, which emails it to the candidate. It is rendered with the Job Offer."
				>
					<LinkCombobox
						v-model="form.offer_reminder_template"
						:doctype="EMAIL_TEMPLATE"
						:disabled="!settings.can_write"
					/>
				</SettingsField>
				<SettingsField
					label="Offer letter template"
					description="The print format a new offer's letter uses. Empty uses Job Offer Classic."
				>
					<LinkCombobox
						v-model="form.offer_letter_print_format"
						:doctype="LinkDocType.PRINT_FORMAT"
						:filters="LETTER_FILTERS"
						placeholder="Job Offer Classic"
						:disabled="!settings.can_write"
					/>
				</SettingsField>
			</div>
		</SettingsSection>

		<SettingsSection title="Approval">
			<SettingsRow
				title="Approve job offers"
				description="An offer is sent for approval and is submitted only after every step below has approved it. A change to its pay, designation, department or joining date asks again from the first step."
			>
				<Switch
					:model-value="Boolean(form.offer_approval)"
					:disabled="!settings.can_write"
					@update:model-value="setApproval"
				/>
			</SettingsRow>
			<template v-if="form.offer_approval">
				<div class="flex flex-col gap-2">
					<div class="flex flex-col gap-0.5">
						<span class="text-base font-medium text-ink-gray-8">Approval chain</span>
						<span class="text-p-sm text-ink-gray-5">
							Steps go in order. Each step passes when one of its approvers approves.
							Nobody approves an offer they made or asked for, nor two steps of it.
						</span>
					</div>
					<div class="flex flex-col rounded-4 border border-outline-gray-1">
						<div
							v-for="(row, index) in form.offer_approvers"
							:key="index"
							class="grid grid-cols-[1.5rem_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2 border-b border-outline-gray-1 px-3 py-2 last:border-b-0 max-sm:grid-cols-[1.5rem_minmax(0,1fr)_auto]"
						>
							<span class="text-sm tabular-nums text-ink-gray-5">{{
								index + 1
							}}</span>
							<TextInput
								v-model="row.step_name"
								placeholder="Step name"
								aria-label="Step name"
								:disabled="!settings.can_write"
							/>
							<Select
								v-model="row.approver_type"
								:options="APPROVER_TYPES"
								aria-label="Approved by"
								class="max-sm:col-start-2"
								:disabled="!settings.can_write"
							/>
							<LinkCombobox
								v-if="row.approver_type === ApproverType.ROLE"
								v-model="row.role"
								:doctype="LinkDocType.ROLE"
								placeholder="Role"
								class="max-sm:col-start-2"
								:disabled="!settings.can_write"
							/>
							<LinkCombobox
								v-else-if="row.approver_type === ApproverType.USER"
								v-model="row.user"
								:doctype="LinkDocType.USER"
								placeholder="Person"
								class="max-sm:col-start-2"
								:disabled="!settings.can_write"
							/>
							<span v-else class="text-sm text-ink-gray-5 max-sm:col-start-2">
								Set on each job
							</span>
							<div
								v-if="settings.can_write"
								class="flex items-center gap-0.5 max-sm:col-start-3 max-sm:row-start-1"
							>
								<Button
									variant="ghost"
									icon="lucide-arrow-up"
									aria-label="Move up"
									:disabled="index === 0"
									@click="moveStep(index, -1)"
								/>
								<Button
									variant="ghost"
									icon="lucide-arrow-down"
									aria-label="Move down"
									:disabled="index === form.offer_approvers.length - 1"
									@click="moveStep(index, 1)"
								/>
								<Button
									variant="ghost"
									icon="lucide-x"
									aria-label="Remove step"
									@click="removeStep(index)"
								/>
							</div>
						</div>
						<p
							v-if="!form.offer_approvers.length"
							class="px-3 py-2.5 text-sm text-ink-gray-5"
						>
							No steps yet. Add at least one.
						</p>
					</div>
					<div v-if="settings.can_write">
						<Button
							variant="ghost"
							icon-left="lucide-plus"
							label="Add step"
							@click="addStep"
						/>
					</div>
				</div>
				<div class="grid grid-cols-1 gap-x-4 sm:grid-cols-2 gap-y-3">
					<SettingsField
						label="Remind approvers after (working days)"
						description="A step still waiting after this many working days reminds its approvers in the app and by email, then each working day. 0 sends no reminders."
					>
						<TextInput
							:model-value="form.offer_approval_reminder_days ?? ''"
							type="number"
							min="0"
							:disabled="!settings.can_write"
							@update:model-value="
								(text: string) =>
									(form.offer_approval_reminder_days = wholeNumber(text))
							"
						/>
					</SettingsField>
				</div>
			</template>
		</SettingsSection>
	</SettingsPage>
	<SettingsFooter
		:editable="settings.can_write"
		:changed="changed"
		:saving="saving"
		:error="error"
		@cancel="reset"
		@save="save({ settings: form })"
	/>
</template>
