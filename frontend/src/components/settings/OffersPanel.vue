<script setup lang="ts">
import { TextInput } from "frappe-ui";
import LinkCombobox from "../LinkCombobox.vue";
import SettingsField from "./SettingsField.vue";
import SettingsFooter from "./SettingsFooter.vue";
import SettingsPage from "./SettingsPage.vue";
import SettingsSection from "./SettingsSection.vue";
import { EMAIL_TEMPLATE } from "../../constants";
import type { Settings } from "../../data/settings";
import { useSettingsForm, wholeNumber } from "./settingsForm";

const props = defineProps<{ settings: Settings }>();
const emit = defineEmits<{ saved: [] }>();

const { form, changed, saving, error, reset, save } = useSettingsForm(
	() => props.settings,
	({ settings }) => ({
		offer_expiry_days: settings.offer_expiry_days,
		offer_reminder_template: settings.offer_reminder_template,
	}),
	() => emit("saved")
);
</script>

<template>
	<SettingsPage title="Offers" description="How long a job offer stays valid, and its reminder.">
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
			</div>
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
