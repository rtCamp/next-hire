<script setup lang="ts">
import { computed } from "vue";
import SectionCard from "../../../components/SectionCard.vue";
import DataState from "../../../components/state/DataState.vue";
import SkeletonBars from "../../../components/skeleton/SkeletonBars.vue";
import { useDashboardCall, type FunnelStage, type Period } from "../utils/api";
import { share } from "../utils/format";

const props = defineProps<{ period: Period }>();

const funnel = useDashboardCall<FunnelStage[]>("get_funnel", () => ({ ...props.period }));

const stages = computed(() => funnel.data ?? []);
const applied = computed(() => stages.value[0]?.count ?? 0);
// The API sends no steps when no Funnel Step exists.
const hasSteps = computed(() => stages.value.length > 0);

const RAMP = [7, 6, 5, 4, 3, 2, 1].map((step) => `var(--chart-sequential-${step})`);
const LAST_COLOR = "var(--chart-categorical-3)";

const rows = computed(() =>
	stages.value.map((stage, index) => {
		const last = index === stages.value.length - 1;
		const rampIndex = Math.round(
			(index / Math.max(stages.value.length - 2, 1)) * (RAMP.length - 1)
		);
		const ratio = applied.value ? stage.count / applied.value : 0;
		return {
			...stage,
			pct: share(stage.count, applied.value),
			// The count sits after the bar, so the bar leaves room for it.
			width: `calc((100% - 2.125rem) * ${ratio.toFixed(3)})`,
			color: last ? LAST_COLOR : RAMP[Math.min(rampIndex, RAMP.length - 1)],
		};
	})
);

const biggestDrop = computed(() => {
	type Drop = { from: string; to: string; ratio: number; percent: string };
	let drop: Drop | null = null;
	stages.value.forEach((stage, index) => {
		const next = stages.value[index + 1];
		if (!next || !stage.count) return;
		const lost = stage.count - next.count;
		const ratio = lost / stage.count;
		if (!drop || ratio > drop.ratio)
			drop = { from: stage.label, to: next.label, ratio, percent: share(lost, stage.count) };
	});
	return drop as Drop | null;
});
</script>

<template>
	<SectionCard
		title="Recruitment funnel"
		info="Candidates who applied in this period and reached each step. The steps are set in Settings > Recruitment funnel."
	>
		<DataState
			:loading="funnel.pending"
			:refreshing="funnel.refreshing"
			:error="funnel.error?.message"
			:empty="!hasSteps || !applied"
			:title="hasSteps ? 'No candidates in the funnel' : 'No funnel steps'"
			:description="
				hasSteps
					? 'How many candidates reach each step will show here.'
					: 'Add the funnel steps in Recruitment funnel. Each step groups one or more interview stages.'
			"
		>
			<template #skeleton><SkeletonBars :rows="5" shape="funnel" /></template>
			<div class="flex flex-1 flex-col gap-2.5">
				<div class="funnel-grid mt-1 text-2xs text-ink-gray-5">
					<span>Stage</span>
					<span>Candidates reached</span>
					<span class="text-right">% of all</span>
				</div>
				<div class="flex flex-col gap-1">
					<div v-for="row in rows" :key="row.key" class="funnel-grid h-5.5 items-center">
						<span class="truncate text-xs text-ink-gray-7">{{ row.label }}</span>
						<span class="flex min-w-0 items-center gap-1.5">
							<span
								class="h-3.5 min-w-0.5 shrink-0 rounded-1"
								:style="{ width: row.width, background: row.color }"
							/>
							<span class="text-xs tabular-nums text-ink-gray-9">{{
								row.count
							}}</span>
						</span>
						<span class="text-right text-xs tabular-nums text-ink-gray-6">{{
							row.pct
						}}</span>
					</div>
				</div>
				<span
					v-if="biggestDrop && biggestDrop.ratio > 0"
					class="mt-auto border-t border-outline-gray-1 pt-2.5 text-xs text-ink-gray-6"
				>
					Biggest drop: {{ biggestDrop.from }} → {{ biggestDrop.to }} ({{
						biggestDrop.percent
					}}
					don't pass)
				</span>
			</div>
		</DataState>
	</SectionCard>
</template>

<style scoped>
.funnel-grid {
	display: grid;
	grid-template-columns: theme("spacing.34") minmax(0, 1fr) theme("spacing.10");
	gap: theme("spacing.2");
}
</style>
