<script setup lang="ts">
import { computed, watch } from "vue";
import {
	Button,
	Select,
	SettingsContent,
	SettingsDialog,
	SettingsNavGroup,
	SettingsNavItem,
	SettingsPanel,
	SettingsSidebar,
	Spinner,
} from "frappe-ui";
import PageMessage from "../PageMessage.vue";
import GeneralPanel from "./GeneralPanel.vue";
import JobsPanel from "./JobsPanel.vue";
import InterviewsPanel from "./InterviewsPanel.vue";
import OffersPanel from "./OffersPanel.vue";
import StagesPanel from "./StagesPanel.vue";
import FunnelPanel from "./FunnelPanel.vue";
import IntegrationsPanel from "./IntegrationsPanel.vue";
import ScoringPanel from "./ScoringPanel.vue";
import ProfilePanel from "./ProfilePanel.vue";
import { DocType } from "../../constants";
import { canRead } from "../../data/boot";
import { useSettings } from "../../data/settings";
import { settingsTab } from "../../data/settingsDialog";

const open = defineModel<boolean>("open", { required: true });

// The open panel is shared, so a page can open Settings at one (`openSettings`).
const tab = settingsTab;

const workspace = canRead(DocType.NEXT_HIRE_SETTINGS);
const WORKSPACE_TABS = ["general", "jobs", "interviews", "offers", "stages", "funnel", "scoring"];
const onWorkspaceTab = computed(() => WORKSPACE_TABS.includes(tab.value));

const settings = useSettings(() => workspace);
watch(
	open,
	(isOpen, wasOpen) => {
		if (!isOpen) return;
		if (!workspace && onWorkspaceTab.value) tab.value = "profile";
		if (workspace && wasOpen === false) settings.reload();
	},
	{ immediate: true }
);
const phoneTabs = computed(() => {
	const shown: Record<string, unknown> = {
		general: workspace,
		jobs: workspace,
		interviews: workspace,
		offers: workspace,
		stages: settings.data?.stages,
		funnel: settings.data?.funnel,
		scoring: workspace,
	};
	return [
		{ label: "Profile", value: "profile", icon: "lucide-user" },
		{ label: "General", value: "general", icon: "lucide-settings-2" },
		{ label: "Jobs", value: "jobs", icon: "lucide-briefcase" },
		{ label: "Interviews", value: "interviews", icon: "lucide-calendar" },
		{ label: "Offers", value: "offers", icon: "lucide-file-signature" },
		{ label: "Hiring stages", value: "stages", icon: "lucide-list" },
		{ label: "Recruitment funnel", value: "funnel", icon: "lucide-filter" },
		{ label: "Match scoring", value: "scoring", icon: "lucide-sparkles" },
		{ label: "Integrations", value: "integrations", icon: "lucide-plug" },
	].filter((option) => !(option.value in shown) || Boolean(shown[option.value]));
});
</script>

<template>
	<SettingsDialog v-model:open="open" v-model:tab="tab" :unmount-on-hide="false">
		<div class="shrink-0 border-b border-outline-gray-1 bg-surface-sidebar p-2 sm:hidden">
			<Select
				:model-value="tab"
				:options="phoneTabs"
				aria-label="Settings page"
				@update:model-value="(value) => value && (tab = String(value))"
			/>
		</div>
		<SettingsSidebar class="max-sm:hidden">
			<span class="block px-2 pb-1 pt-1 text-lg-medium text-ink-gray-9" aria-hidden="true">
				Settings
			</span>
			<SettingsNavGroup label="Account">
				<SettingsNavItem value="profile">
					<template #prefix>
						<span class="lucide-user size-4 text-ink-gray-6" aria-hidden="true" />
					</template>
					Profile
				</SettingsNavItem>
			</SettingsNavGroup>
			<SettingsNavGroup label="Workspace">
				<SettingsNavItem v-if="workspace" value="general">
					<template #prefix>
						<span
							class="lucide-settings-2 size-4 text-ink-gray-6"
							aria-hidden="true"
						/>
					</template>
					General
				</SettingsNavItem>
				<SettingsNavItem v-if="workspace" value="jobs">
					<template #prefix>
						<span class="lucide-briefcase size-4 text-ink-gray-6" aria-hidden="true" />
					</template>
					Jobs
				</SettingsNavItem>
				<SettingsNavItem v-if="workspace" value="interviews">
					<template #prefix>
						<span class="lucide-calendar size-4 text-ink-gray-6" aria-hidden="true" />
					</template>
					Interviews
				</SettingsNavItem>
				<SettingsNavItem v-if="workspace" value="offers">
					<template #prefix>
						<span
							class="lucide-file-signature size-4 text-ink-gray-6"
							aria-hidden="true"
						/>
					</template>
					Offers
				</SettingsNavItem>
				<SettingsNavItem v-if="settings.data?.stages" value="stages">
					<template #prefix>
						<span class="lucide-list size-4 text-ink-gray-6" aria-hidden="true" />
					</template>
					Hiring stages
					<template #suffix>
						<span class="text-xs tabular-nums text-ink-gray-5">{{
							settings.data.stages.total
						}}</span>
					</template>
				</SettingsNavItem>
				<SettingsNavItem v-if="settings.data?.funnel" value="funnel">
					<template #prefix>
						<span class="lucide-filter size-4 text-ink-gray-6" aria-hidden="true" />
					</template>
					Recruitment funnel
				</SettingsNavItem>
				<SettingsNavItem v-if="workspace" value="scoring">
					<template #prefix>
						<span class="lucide-sparkles size-4 text-ink-gray-6" aria-hidden="true" />
					</template>
					Match scoring
				</SettingsNavItem>
				<SettingsNavItem value="integrations">
					<template #prefix>
						<span class="lucide-plug size-4 text-ink-gray-6" aria-hidden="true" />
					</template>
					Integrations
				</SettingsNavItem>
			</SettingsNavGroup>
		</SettingsSidebar>

		<SettingsContent>
			<div
				v-if="workspace && onWorkspaceTab && settings.pending"
				class="flex flex-1 items-center justify-center"
			>
				<Spinner class="size-5 text-ink-gray-5" aria-label="Loading the settings" />
			</div>
			<PageMessage
				v-else-if="workspace && onWorkspaceTab && !settings.data"
				icon="lucide-settings"
				title="Could not load the settings"
				:description="settings.error?.message ?? 'Try again.'"
			>
				<Button label="Try again" @click="settings.reload()" />
			</PageMessage>
			<template v-else-if="settings.data">
				<SettingsPanel value="general">
					<GeneralPanel :settings="settings.data" @saved="settings.reload()" />
				</SettingsPanel>
				<SettingsPanel value="jobs">
					<JobsPanel :settings="settings.data" @saved="settings.reload()" />
				</SettingsPanel>
				<SettingsPanel value="interviews">
					<InterviewsPanel :settings="settings.data" @saved="settings.reload()" />
				</SettingsPanel>
				<SettingsPanel value="offers">
					<OffersPanel :settings="settings.data" @saved="settings.reload()" />
				</SettingsPanel>
				<SettingsPanel v-if="settings.data.stages" value="stages">
					<StagesPanel :stages="settings.data.stages" @changed="settings.reload()" />
				</SettingsPanel>
				<SettingsPanel v-if="settings.data.funnel" value="funnel">
					<FunnelPanel :funnel="settings.data.funnel" @changed="settings.reload()" />
				</SettingsPanel>
			</template>
			<SettingsPanel v-if="workspace" value="scoring">
				<ScoringPanel />
			</SettingsPanel>
			<SettingsPanel value="integrations">
				<IntegrationsPanel />
			</SettingsPanel>
			<SettingsPanel value="profile">
				<ProfilePanel />
			</SettingsPanel>
		</SettingsContent>
	</SettingsDialog>
</template>
