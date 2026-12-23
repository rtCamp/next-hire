<script setup lang="ts">
import { computed } from "vue";
import { Badge, Button } from "frappe-ui";
import { NumberCard } from "frappe-ui/charts";
import AnalyticsHeader from "../../components/analytics/AnalyticsHeader.vue";
import MeterBar from "../../components/analytics/MeterBar.vue";
import TrendChart from "../../components/charts/TrendChart.vue";
import SectionCard from "../../components/SectionCard.vue";
import InfoTip from "../../components/InfoTip.vue";
import DataState from "../../components/state/DataState.vue";
import SkeletonList from "../../components/skeleton/SkeletonList.vue";
import { useCachedCall } from "../../data/call";
import { SERIES_COLORS } from "../../data/chart";
import { jobRoute } from "../../data/jobs";
import { plural } from "../../data/format";
import {
	ANALYTICS_API,
	useAnalyticsFilters,
	type TimeToHireAnalytics,
} from "../../data/analytics";
import { downloadCsv } from "../../data/csv";

// The Analytics board "Time to hire": how long it takes to go from application to hire.
// `analytics.get_time_to_hire`.
const { period, department, hiringManager, params, periodLabel } = useAnalyticsFilters();
const data = useCachedCall<TimeToHireAnalytics>(
	ANALYTICS_API + "get_time_to_hire",
	() => params.value
);
const summary = computed(() => data.data?.summary);
const target = computed(() => summary.value?.target_days ?? 30);

/** The change in days against the period before, or null. */
function change(value: number | null, previous: number | null): number | null {
	return value == null || previous == null ? null : Math.round((value - previous) * 10) / 10;
}
const tiles = computed(() => {
	const s = summary.value;
	if (!s) return [];
	const days = (value: number | null) => (value == null ? "—" : `${Math.round(value)} days`);
	return [
		{
			title: "Avg. time to hire",
			info: "Days from applying to joining, for the candidates who joined in the period.",
			value: days(s.avg_days),
			delta: change(s.avg_days, s.previous_avg_days),
			suffix: "d",
			better: true,
			caption: "vs the period before",
		},
		{
			title: "Median time to hire",
			info: "Half the hires of the period took fewer days than this, half took more. One slow hire moves it less than the average.",
			value: days(s.median_days),
			delta: change(s.median_days, s.previous_median_days),
			suffix: "d",
			better: true,
			caption: "vs the period before",
		},
		{
			title: "Avg. time to fill",
			info: "Days from the job's last opening to the hire joining.",
			value: days(s.avg_fill_days),
			delta: change(s.avg_fill_days, s.previous_avg_fill_days),
			suffix: "d",
			better: true,
			caption: "Job posted to hire",
		},
		{
			title: "Offer acceptance",
			info: "Accepted offers as a share of the offers answered, accepted or declined, with an offer date in the period.",
			value: s.acceptance == null ? "—" : `${s.acceptance}%`,
			delta: null,
			suffix: "",
			better: false,
			caption: s.offers_answered
				? `${s.offers_accepted} of ${plural(s.offers_answered, "offer")}`
				: "No answered offers",
		},
		{
			title: "Hires in period",
			value: s.hires,
			delta: s.hires - s.previous_hires || null,
			suffix: "",
			better: false,
			caption: "vs the period before",
		},
	];
});

// The weekly trend: average, median, and the target as a flat line.
const trend = computed(() => data.data?.trend ?? []);
const trendLabels = computed(() => trend.value.map((_week, index) => `W${index + 1}`));
const trendSeries = computed(() => [
	{
		key: "average",
		label: "Average",
		color: SERIES_COLORS[0],
		values: trend.value.map((week) => week.average),
	},
	{
		key: "median",
		label: "Median",
		color: SERIES_COLORS[2],
		values: trend.value.map((week) => week.median),
	},
	{
		key: "target",
		label: `Target · ${target.value} days`,
		color: "var(--ink-gray-5)",
		values: trend.value.map(() => target.value),
		dashed: true,
	},
]);

// Where the time goes: each step's share of the whole.
const steps = computed(() => data.data?.steps ?? []);
const stepTotal = computed(() => steps.value.reduce((sum, step) => sum + step.avg_days, 0));
function versus(days: number | null, goal: number | null) {
	if (days == null || goal == null) return { text: "—", tone: "text-ink-gray-5" };
	const gap = Math.round((days - goal) * 10) / 10;
	if (gap > 0) return { text: `+${gap}d over`, tone: "text-ink-red-7" };
	if (gap < 0) return { text: `${-gap}d under`, tone: "text-ink-green-7" };
	return { text: "on target", tone: "text-ink-gray-6" };
}

// By department, against the target.
const departments = computed(() => data.data?.departments ?? []);
const departmentMax = computed(
	() => Math.max(target.value, ...departments.value.map((row) => row.avg_days ?? 0)) * 1.15
);
const overTarget = computed(
	() => departments.value.filter((row) => (row.avg_days ?? 0) > target.value).length
);

// Slowest open roles, against the days-open target.
const slowest = computed(() => data.data?.slowest ?? []);
const fillTarget = computed(() => data.data?.fill_target_days ?? 45);
const slowestMax = computed(
	() => Math.max(fillTarget.value, ...slowest.value.map((row) => row.days_open)) * 1.05
);

function exportCsv() {
	downloadCsv("time-to-hire.csv", [
		["Department", "Hires", "Avg. time to hire (days)", `Target (days)`],
		...departments.value.map((row) => [
			row.department ?? "Not set",
			row.hires,
			row.avg_days,
			target.value,
		]),
	]);
}
</script>

<template>
	<AnalyticsHeader
		v-model:period="period"
		v-model:department="department"
		v-model:hiring-manager="hiringManager"
		title="Time to hire"
		:description="`How long it takes to go from application to hire · ${periodLabel}`"
		:loading="data.fetching"
		:can-export="departments.length > 0"
		@export="exportCsv"
	/>
	<div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 pb-8 [&>*]:shrink-0">
		<p v-if="data.error && !data.data" class="py-10 text-center text-base text-ink-red-7">
			{{ data.error.message }}
		</p>

		<div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
			<template v-if="data.data">
				<NumberCard
					v-for="tile in tiles"
					:key="tile.title"
					:title="tile.title"
					:value="tile.value"
					:delta="tile.delta"
					:delta-suffix="tile.suffix"
					:negative-is-better="tile.better"
					:delta-caption="tile.caption"
				>
					<template v-if="tile.info" #title-suffix>
						<InfoTip :text="tile.info" />
					</template>
				</NumberCard>
			</template>
			<template v-else>
				<div
					v-for="index in 5"
					:key="index"
					class="h-24 animate-pulse rounded-4 bg-surface-gray-1"
				/>
			</template>
		</div>

		<div class="grid grid-cols-1 gap-4 xl:grid-cols-[3fr_2fr]">
			<SectionCard
				title="Time to hire trend"
				info="Each point is a week: the days from applying to joining of the candidates who joined that week."
				:subtitle="`Weekly, from application to hire · last ${trend.length} weeks`"
			>
				<DataState
					:loading="data.pending"
					:refreshing="data.refreshing"
					:error="data.error?.message"
					:empty="!trend.some((week) => week.average != null)"
					title="No hires"
					:description="`Nobody joined in the last ${trend.length} weeks.`"
				>
					<template #skeleton><SkeletonList :rows="6" lead="none" /></template>
					<div class="flex flex-col gap-3">
						<div class="flex h-64">
							<TrendChart
								:labels="trendLabels"
								:series="trendSeries"
								caption="Time to hire per week, average and median, with the target"
								unit=" days"
							/>
						</div>
						<div class="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-gray-6">
							<span
								v-for="series in trendSeries"
								:key="series.key"
								class="flex items-center gap-1.5"
							>
								<span
									class="w-3 border-t-2"
									:class="series.dashed ? 'border-dashed' : ''"
									:style="{ borderColor: series.color }"
								/>
								{{ series.label }}
							</span>
						</div>
					</div>
				</DataState>
			</SectionCard>

			<SectionCard
				title="Where the time goes"
				info="Days the hires spent in each step of the Recruitment Funnel, then from their last stage move to joining. Target: the time limits of the step's stages, added up."
				:subtitle="`Average days in each step for the ${plural(
					summary?.hires ?? 0,
					'hire'
				)} · ${Math.round(stepTotal)} days end to end`"
			>
				<DataState
					:loading="data.pending"
					:refreshing="data.refreshing"
					:error="data.error?.message"
					:empty="!steps.length"
					title="No hires"
					description="The steps fill in once candidates join. Set the steps in Settings > Recruitment funnel."
				>
					<template #skeleton><SkeletonList :rows="5" lead="none" /></template>
					<div class="flex flex-col gap-3 text-sm">
						<div class="flex justify-between text-xs text-ink-gray-5">
							<span>Applied</span><span>Joined</span>
						</div>
						<div
							class="flex h-6 gap-0.5 overflow-hidden rounded-2"
							role="img"
							:aria-label="
								steps
									.map((step) => `${step.step}: ${step.avg_days} days`)
									.join(', ')
							"
						>
							<span
								v-for="(step, index) in steps"
								:key="step.step"
								class="flex items-center justify-center text-xs text-white"
								:style="{
									width: `${(step.avg_days / (stepTotal || 1)) * 100}%`,
									background: SERIES_COLORS[index % SERIES_COLORS.length],
								}"
								:title="`${step.step}: ${step.avg_days} days`"
								>{{
									step.avg_days / (stepTotal || 1) > 0.08
										? `${Math.round(step.avg_days)}d`
										: ""
								}}</span
							>
						</div>
						<table class="w-full">
							<thead>
								<tr class="text-xs text-ink-gray-5">
									<th class="py-1.5 text-left font-normal">Step</th>
									<th class="px-2 py-1.5 text-right font-normal">Avg.</th>
									<th class="px-2 py-1.5 text-right font-normal">
										<span class="inline-flex items-center gap-1"
											>Target
											<InfoTip
												text="The time limits of the step's stages, added up. Set them on each job's stages."
										/></span>
									</th>
									<th class="py-1.5 text-right font-normal">vs target</th>
								</tr>
							</thead>
							<tbody>
								<tr
									v-for="(step, index) in steps"
									:key="step.step"
									class="border-t border-outline-gray-1"
								>
									<td class="py-1.5">
										<span class="flex items-center gap-2 text-ink-gray-8">
											<span
												class="size-2.5 shrink-0 rounded-1"
												:style="{
													background:
														SERIES_COLORS[
															index % SERIES_COLORS.length
														],
												}"
											/>
											{{ step.step }}
										</span>
									</td>
									<td class="px-2 py-1.5 text-right tabular-nums">
										{{ step.avg_days }}d
									</td>
									<td
										class="px-2 py-1.5 text-right tabular-nums text-ink-gray-6"
									>
										{{
											step.target_days == null ? "—" : `${step.target_days}d`
										}}
									</td>
									<td
										class="py-1.5 text-right tabular-nums"
										:class="versus(step.avg_days, step.target_days).tone"
									>
										{{ versus(step.avg_days, step.target_days).text }}
									</td>
								</tr>
							</tbody>
						</table>
					</div>
				</DataState>
			</SectionCard>
		</div>

		<div class="grid grid-cols-1 gap-4 xl:grid-cols-2">
			<SectionCard
				title="By department"
				info="Average days from applying to joining for the hires of each department's jobs."
				:subtitle="
					departments.length
						? `${overTarget} of ${plural(
								departments.length,
								'department'
						  )} are over target`
						: 'Departments of the hires'
				"
			>
				<DataState
					:loading="data.pending"
					:refreshing="data.refreshing"
					:error="data.error?.message"
					:empty="!departments.length"
					title="No hires"
					:description="`Nobody joined, ${periodLabel}.`"
				>
					<template #skeleton><SkeletonList :rows="6" lead="none" /></template>
					<div class="overflow-x-auto">
						<div class="flex min-w-[28rem] flex-col gap-2.5 text-sm">
							<div class="flex items-center gap-4 text-xs text-ink-gray-6">
								<span class="flex items-center gap-1.5"
									><span class="size-2 rounded-full bg-surface-blue-6" /> Avg.
									time to hire</span
								>
								<span class="flex items-center gap-1.5"
									><span class="h-3 w-0.5 rounded-full bg-surface-gray-9" />
									Target</span
								>
							</div>
							<div
								class="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)_2.5rem_3.5rem_6rem] gap-3 text-xs text-ink-gray-5"
							>
								<span>Department</span><span /><span class="text-right">Hires</span
								><span class="text-right">Avg.</span
								><span class="text-right">vs target</span>
							</div>
							<div
								v-for="row in departments"
								:key="row.department ?? 'none'"
								class="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)_2.5rem_3.5rem_6rem] items-center gap-3"
							>
								<span class="truncate text-ink-gray-8">{{
									row.department ?? "Not set"
								}}</span>
								<MeterBar
									:value="row.avg_days ?? 0"
									:max="departmentMax"
									:target="target"
									:label="`${row.department ?? 'Not set'}: ${
										row.avg_days
									} days on average, target ${target}`"
								/>
								<span class="text-right tabular-nums text-ink-gray-8">{{
									row.hires
								}}</span>
								<span
									class="whitespace-nowrap text-right font-medium tabular-nums text-ink-gray-9"
									>{{ Math.round(row.avg_days ?? 0) }}d</span
								>
								<span
									class="whitespace-nowrap text-right text-xs tabular-nums"
									:class="versus(row.avg_days, target).tone"
									>{{ versus(row.avg_days, target).text }}</span
								>
							</div>
						</div>
					</div>
				</DataState>
			</SectionCard>

			<SectionCard
				title="Slowest open roles"
				info="The open jobs open longest, since their last opening. Stuck in: the stage most of their waiting candidates are in."
				:subtitle="`Days open against the ${fillTarget}-day target · click to open the job`"
			>
				<template #actions>
					<Button
						variant="ghost"
						icon-right="lucide-arrow-up-right"
						label="Job pipeline"
						:route="{ name: 'JobPipeline' }"
					/>
				</template>
				<DataState
					:loading="data.pending"
					:refreshing="data.refreshing"
					:error="data.error?.message"
					:empty="!slowest.length"
					title="No open jobs"
					description="Open jobs that match the filters show here."
				>
					<template #skeleton><SkeletonList :rows="5" lead="none" /></template>
					<ul class="flex flex-col divide-y divide-outline-gray-1">
						<li v-for="row in slowest" :key="row.name">
							<RouterLink
								:to="jobRoute(row.name)"
								class="flex flex-col gap-1.5 py-2.5 hover:bg-surface-gray-1"
							>
								<span class="flex items-center gap-2">
									<span class="min-w-0 flex-1">
										<span class="block truncate font-medium text-ink-gray-9">{{
											row.title
										}}</span>
										<span class="block truncate text-xs text-ink-gray-5">{{
											[
												row.department,
												row.stuck_in && `stuck in ${row.stuck_in}`,
											]
												.filter(Boolean)
												.join(" · ") || "No candidates waiting"
										}}</span>
									</span>
									<Badge
										v-if="row.overdue"
										theme="red"
										size="sm"
										:label="`${row.overdue} overdue`"
									>
										<template #prefix>
											<span class="lucide-clock size-3" aria-hidden="true" />
										</template>
									</Badge>
									<span
										class="w-12 text-right font-medium tabular-nums"
										:class="
											row.days_open > fillTarget
												? 'text-ink-red-7'
												: 'text-ink-gray-9'
										"
										>{{ row.days_open }}d</span
									>
								</span>
								<MeterBar
									thin
									:value="row.days_open"
									:max="slowestMax"
									:target="fillTarget"
									:label="`${row.title}: open ${row.days_open} days, target ${fillTarget}`"
								/>
							</RouterLink>
						</li>
					</ul>
				</DataState>
			</SectionCard>
		</div>
	</div>
</template>
