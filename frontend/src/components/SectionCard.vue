<script setup lang="ts">
import InfoTip from "./InfoTip.vue";
import { ChartCard } from "frappe-ui/charts";

defineProps<{
	title: string;
	/** Short help text, shown in a tooltip next to the title. */
	info?: string;
	/** A line under the title, for example what the numbers cover. */
	subtitle?: string;
	scroll?: boolean;
}>();

defineSlots<{
	badge?: () => unknown;
	actions?: () => unknown;
	default: () => unknown;
}>();
</script>

<template>
	<ChartCard
		class="flex flex-col gap-3"
		:style="{ '--nh-card-bg': 'var(--surface-elevation-2)' }"
	>
		<header class="flex min-h-7 flex-wrap items-center justify-between gap-2">
			<div class="flex flex-col gap-1">
				<h2 class="flex items-center gap-1.5 text-md font-semibold text-ink-gray-9">
					{{ title }}
					<InfoTip v-if="info" :text="info" />
					<slot name="badge" />
				</h2>
				<p v-if="subtitle" class="text-xs text-ink-gray-5">{{ subtitle }}</p>
			</div>
			<div v-if="$slots.actions" class="flex items-center gap-2">
				<slot name="actions" />
			</div>
		</header>
		<div
			class="flex min-h-0 flex-1 flex-col text-base"
			:class="scroll ? 'overflow-y-auto' : ''"
		>
			<slot />
		</div>
	</ChartCard>
</template>
