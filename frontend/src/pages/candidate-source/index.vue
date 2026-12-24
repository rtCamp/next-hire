<script setup lang="ts">
import { computed } from "vue";
import { Badge, Progress } from "frappe-ui";
import { NumberCard } from "frappe-ui/charts";
import AnalyticsHeader from "../../components/analytics/AnalyticsHeader.vue";
import TrendChart from "../../components/charts/TrendChart.vue";
import SectionCard from "../../components/SectionCard.vue";
import InfoTip from "../../components/InfoTip.vue";
import DataState from "../../components/state/DataState.vue";
import SkeletonList from "../../components/skeleton/SkeletonList.vue";
import { useCachedCall } from "../../data/call";
import { OTHER_COLOR, SERIES_COLORS } from "../../data/chart";
import { shortDate } from "../../data/format";
import {
	ANALYTICS_API,
	changePercent,
	useAnalyticsFilters,
	type CandidateSourceAnalytics,
	type SourceRow,
} from "../../data/analytics";
import { downloadCsv } from "../../data/csv";

const { period, department, hiringManager, params, periodLabel } = useAnalyticsFilters();
const data = useCachedCall<CandidateSourceAnalytics>(
	ANALYTICS_API + "get_candidate_sources",
	() => params.value
);
const summary = computed(() => data.data?.summary);
const rows = computed(() => data.data?.rows ?? []);

const GRAY_SOURCES = ["other", "not_set"];
const colors = computed(() => {
	let next = 0;
	return Object.fromEntries(
		rows.value.map((row) => [
			row.key,
			GRAY_SOURCES.includes(row.key)
				? OTHER_COLOR
				: SERIES_COLORS[next++ % SERIES_COLORS.length],
		])
	);
});

const tiles = computed(() => {
	const s = summary.value;
	if (!s) return [];
	return [
		{
			title: "Applicants",
			value: s.applicants,
			delta: changePercent(s.applicants, s.previous_applicants),
			suffix: "%",
			caption: "vs the period before",
		},
		{
			title: "Hires",
			info: "Applicants of the period who have joined: an employee record links to them.",
			value: s.hires,
			delta: changePercent(s.hires, s.previous_hires),
			suffix: "%",
			caption: "vs the period before",
		},
		{
			title: "Best hire rate",
			info: "The source that turned the largest share of its applicants into hires. Only sources with 5 applicants or more count.",
			value: s.best_source ? `${s.best_source.hire_rate}%` : "—",
			delta: null,
			suffix: "",
			caption: s.best_source?.source ?? "Not enough hires yet",
		},
		{
			title: "Avg. match",
			info: "How well resumes match the job, averaged over the applicants that have a match score.",
			value: s.avg_match != null ? `${Math.round(s.avg_match)}%` : "—",
			delta: null,
			suffix: "",
			caption: "Resume match of the applicants",
		},
		{
			title: "Fastest source",
			info: "The source whose hires took the fewest days from applying to joining, on average.",
			value: s.fastest_source ? `${Math.round(s.fastest_source.days)} days` : "—",
			delta: null,
			suffix: "",
			caption: s.fastest_source
				? `${s.fastest_source.source}, avg. time to hire`
				: "No hires yet",
		},
	];
});

// Each source's share of applicants and of hires, and the gap between them.
const totals = computed(() => data.data?.totals);
function share(value: number, total: number | undefined): number {
	return total ? Math.round((100 * value) / total) : 0;
}
const shares = computed(() =>
	rows.value.map((row) => {
		const applicants = share(row.applied, totals.value?.applied);
		const hires = share(row.hired, totals.value?.hired);
		return { key: row.key, source: row.source, applicants, hires, gap: hires - applicants };
	})
);
const standout = computed(() => {
	const best = [...shares.value]
		.filter((row) => !GRAY_SOURCES.includes(row.key))
		.sort((a, b) => b.gap - a.gap)[0];
	const row = rows.value.find((item) => item.key === best?.key);
	return best && best.gap > 0 && row ? { ...best, rate: row.hire_rate } : null;
});

// Applicants per week, a line per source.
const weekLabels = computed(() => (data.data?.weeks ?? []).map((week, index) => `W${index + 1}`));
const weekSeries = computed(() =>
	rows.value.map((row) => ({
		key: row.key,
		label: row.source,
		color: colors.value[row.key],
		values: (data.data?.weeks ?? []).map((week) => week.counts[row.key] ?? 0),
	}))
);

// The best source on each outcome gets a "Best" badge. A highest value of 0 (no hires,
// no match) is not a best; 0 days to hire is.
function best(key: "hire_rate" | "avg_match" | "avg_days_to_hire", lowest = false) {
	const values = rows.value
		.filter((row) => row[key] != null && row.applied > 0)
		.map((row) => row[key] as number);
	if (!values.length) return null;
	if (lowest) return Math.min(...values);
	const highest = Math.max(...values);
	return highest > 0 ? highest : null;
}
const bests = computed(() => ({
	hire_rate: best("hire_rate"),
	avg_match: best("avg_match"),
	avg_days_to_hire: best("avg_days_to_hire", true),
}));
function isBest(row: SourceRow, key: keyof typeof bests.value): boolean {
	return rows.value.length > 1 && row[key] != null && row[key] === bests.value[key];
}

function exportCsv() {
	downloadCsv("candidate-source.csv", [
		[
			"Source",
			"Applied",
			"Screened",
			"Interviewed",
			"Offered",
			"Hires",
			"Hire rate %",
			"Avg. match %",
			"Avg. time to hire (days)",
		],
		...rows.value.map((row) => [
			row.source,
			row.applied,
			row.screened,
			row.interviewed,
			row.offered,
			row.hired,
			row.hire_rate,
			row.avg_match,
			row.avg_days_to_hire,
		]),
	]);
}

const NUMBER = "px-2 py-2.5 text-right tabular-nums";
</script>

<template>
	<AnalyticsHeader
		v-model:period="period"
		v-model:department="department"
		v-model:hiring-manager="hiringManager"
		title="Candidate source"
		:description="`Which channels bring applicants, and which bring hires · ${periodLabel}`"
		:loading="data.fetching"
		:can-export="rows.length > 0"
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

		<div class="grid grid-cols-1 gap-4 xl:grid-cols-2">
			<SectionCard
				title="Applicants and hires by source"
				info="Source: the candidate's Source, else the campaign (UTM) source of the link they applied from. Gap: share of hires minus share of applicants, in points."
				subtitle="Each source's share of applicants compared with its share of hires"
			>
				<DataState
					:loading="data.pending"
					:refreshing="data.refreshing"
					:error="data.error?.message"
					:empty="!rows.length"
					title="No applicants"
					:description="`Nobody applied, ${periodLabel}.`"
				>
					<template #skeleton><SkeletonList :rows="6" lead="none" /></template>
					<div class="flex flex-col gap-3 text-sm">
						<div
							v-for="bar in [
								{ label: 'Applicants', key: 'applicants' as const, total: totals?.applied },
								{ label: 'Hires', key: 'hires' as const, total: totals?.hired },
							]"
							:key="bar.label"
							class="flex flex-col gap-1"
						>
							<span class="flex justify-between text-xs text-ink-gray-6">
								<span>{{ bar.label }}</span>
								<span class="font-medium tabular-nums text-ink-gray-9">{{
									bar.total ?? 0
								}}</span>
							</span>
							<div
								class="flex h-5 gap-0.5 overflow-hidden rounded-2 bg-surface-gray-2"
								role="img"
								:aria-label="
									shares
										.map((row) => `${row.source}: ${row[bar.key]}%`)
										.join(', ')
								"
							>
								<span
									v-for="row in shares.filter((item) => item[bar.key] > 0)"
									:key="row.key"
									class="flex items-center justify-center text-xs text-white"
									:style="{
										width: `${row[bar.key]}%`,
										background: colors[row.key],
									}"
									:title="`${row.source}: ${row[bar.key]}%`"
									>{{ row[bar.key] >= 9 ? `${row[bar.key]}%` : "" }}</span
								>
							</div>
						</div>

						<div class="overflow-x-auto">
							<div class="flex min-w-[28rem] flex-col">
								<div
									class="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)_minmax(0,1fr)_4.5rem] gap-3 pb-1.5 text-xs text-ink-gray-5"
								>
									<span>Source</span><span>Applicants</span><span>Hires</span
									><span class="text-right">Gap</span>
								</div>
								<div
									v-for="row in shares"
									:key="row.key"
									class="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)_minmax(0,1fr)_4.5rem] items-center gap-3 border-t border-outline-gray-1 py-2"
								>
									<span class="flex min-w-0 items-center gap-2 text-ink-gray-8">
										<span
											class="size-2.5 shrink-0 rounded-1"
											:style="{ background: colors[row.key] }"
										/>
										<span class="truncate">{{ row.source }}</span>
									</span>
									<span class="flex items-center gap-2">
										<Progress
											:value="row.applicants"
											size="sm"
											class="flex-1"
										/>
										<span class="w-9 text-right tabular-nums"
											>{{ row.applicants }}%</span
										>
									</span>
									<span class="flex items-center gap-2">
										<Progress :value="row.hires" size="sm" class="flex-1" />
										<span class="w-9 text-right tabular-nums"
											>{{ row.hires }}%</span
										>
									</span>
									<span class="text-right">
										<Badge
											size="sm"
											:theme="
												row.gap > 0
													? 'green'
													: row.gap < 0
													? 'red'
													: 'gray'
											"
											:label="`${row.gap > 0 ? '+' : ''}${row.gap} pts`"
										/>
									</span>
								</div>
							</div>
						</div>
						<p
							v-if="standout"
							class="flex items-start gap-2 rounded-4 bg-surface-gray-1 px-3 py-2 text-xs text-ink-gray-7"
						>
							<span
								class="lucide-sparkles mt-0.5 size-3.5 shrink-0"
								aria-hidden="true"
							/>
							<span>
								<span class="font-medium">{{ standout.source }}</span> is
								{{ standout.applicants }}% of applicants but {{ standout.hires }}%
								of hires<template v-if="standout.rate != null"
									>: a {{ standout.rate }}% hire rate</template
								>.
							</span>
						</p>
					</div>
				</DataState>
			</SectionCard>

			<SectionCard
				title="Applicants per week by source"
				:subtitle="`Last ${weekLabels.length} weeks${
					data.data?.weeks.length ? `, from ${shortDate(data.data.weeks[0].week)}` : ''
				}`"
			>
				<DataState
					:loading="data.pending"
					:refreshing="data.refreshing"
					:error="data.error?.message"
					:empty="!weekSeries.some((series) => series.values.some(Boolean))"
					title="No applicants"
					description="Applicants per week show here once people apply."
				>
					<template #skeleton><SkeletonList :rows="6" lead="none" /></template>
					<div class="flex flex-col gap-3">
						<div class="flex h-60">
							<TrendChart
								:labels="weekLabels"
								:series="weekSeries"
								caption="Applicants per week by source"
							/>
						</div>
						<div class="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-gray-6">
							<span
								v-for="series in weekSeries"
								:key="series.key"
								class="flex items-center gap-1.5"
							>
								<span class="h-0.5 w-3" :style="{ background: series.color }" />
								{{ series.label }}
							</span>
						</div>
					</div>
				</DataState>
			</SectionCard>
		</div>

		<SectionCard
			title="Source quality"
			subtitle="How far candidates from each source get"
			info="Each column counts the applicants of the period who got that far, whatever their status now."
		>
			<DataState
				:loading="data.pending"
				:refreshing="data.refreshing"
				:error="data.error?.message"
				:empty="!rows.length"
				title="No applicants"
				:description="`Nobody applied, ${periodLabel}.`"
			>
				<template #skeleton><SkeletonList :rows="6" lead="none" /></template>
				<div class="overflow-x-auto">
					<table class="w-full min-w-[52rem] text-sm">
						<thead>
							<tr class="text-xs text-ink-gray-5">
								<th />
								<th
									colspan="5"
									class="border-b border-outline-gray-1 py-1 font-normal"
								>
									Funnel
								</th>
								<th
									colspan="3"
									class="border-b border-outline-gray-1 py-1 font-normal"
								>
									Outcome
								</th>
							</tr>
							<tr class="border-b border-outline-gray-1 text-xs text-ink-gray-5">
								<th class="py-2 text-left font-normal">Source</th>
								<th class="px-2 py-2 text-right font-normal">Applied</th>
								<th class="px-2 py-2 text-right font-normal">
									<span class="inline-flex items-center gap-1"
										>Screened
										<InfoTip text="Moved past the job's first stage."
									/></span>
								</th>
								<th class="px-2 py-2 text-right font-normal">
									<span class="inline-flex items-center gap-1"
										>Interviewed
										<InfoTip
											text="Had at least one interview that was not cancelled."
									/></span>
								</th>
								<th class="px-2 py-2 text-right font-normal">
									<span class="inline-flex items-center gap-1"
										>Offered <InfoTip text="Got a submitted job offer."
									/></span>
								</th>
								<th class="px-2 py-2 text-right font-normal">Hires</th>
								<th class="px-2 py-2 text-right font-normal">
									<span class="inline-flex items-center gap-1"
										>Hire rate
										<InfoTip
											text="Hires as a share of the source's applicants."
									/></span>
								</th>
								<th class="px-2 py-2 text-right font-normal">Avg. match</th>
								<th class="px-2 py-2 text-right font-normal">
									<span class="inline-flex items-center gap-1"
										>Avg. time to hire
										<InfoTip
											text="Days from applying to joining, for the source's hires."
									/></span>
								</th>
							</tr>
						</thead>
						<tbody>
							<tr
								v-for="row in rows"
								:key="row.key"
								class="border-b border-outline-gray-1"
							>
								<td class="py-2.5">
									<span class="flex items-center gap-2 text-ink-gray-9">
										<span
											class="size-2.5 shrink-0 rounded-1"
											:style="{ background: colors[row.key] }"
										/>
										{{ row.source }}
									</span>
								</td>
								<td :class="NUMBER">{{ row.applied }}</td>
								<td :class="NUMBER">{{ row.screened }}</td>
								<td :class="NUMBER">{{ row.interviewed ?? "—" }}</td>
								<td :class="NUMBER">{{ row.offered ?? "—" }}</td>
								<td :class="NUMBER">{{ row.hired }}</td>
								<td :class="NUMBER">
									<Badge
										v-if="isBest(row, 'hire_rate')"
										size="sm"
										theme="green"
										label="Best"
										class="me-1.5"
									/>{{ row.hire_rate == null ? "—" : `${row.hire_rate}%` }}
								</td>
								<td :class="NUMBER">
									<Badge
										v-if="isBest(row, 'avg_match')"
										size="sm"
										theme="green"
										label="Best"
										class="me-1.5"
									/>{{
										row.avg_match == null
											? "—"
											: `${Math.round(row.avg_match)}%`
									}}
								</td>
								<td :class="NUMBER">
									<Badge
										v-if="isBest(row, 'avg_days_to_hire')"
										size="sm"
										theme="green"
										label="Best"
										class="me-1.5"
									/>{{
										row.avg_days_to_hire == null
											? "—"
											: `${Math.round(row.avg_days_to_hire)}d`
									}}
								</td>
							</tr>
						</tbody>
						<tfoot v-if="totals">
							<tr class="font-medium text-ink-gray-9">
								<td class="py-2.5">All sources</td>
								<td :class="NUMBER">{{ totals.applied }}</td>
								<td :class="NUMBER">{{ totals.screened }}</td>
								<td :class="NUMBER">{{ totals.interviewed ?? "—" }}</td>
								<td :class="NUMBER">{{ totals.offered ?? "—" }}</td>
								<td :class="NUMBER">{{ totals.hired }}</td>
								<td :class="NUMBER">
									{{ totals.hire_rate == null ? "—" : `${totals.hire_rate}%` }}
								</td>
								<td :class="NUMBER">
									{{
										totals.avg_match == null
											? "—"
											: `${Math.round(totals.avg_match)}%`
									}}
								</td>
								<td :class="NUMBER">
									{{
										totals.avg_days_to_hire == null
											? "—"
											: `${Math.round(totals.avg_days_to_hire)}d`
									}}
								</td>
							</tr>
						</tfoot>
					</table>
				</div>
			</DataState>
		</SectionCard>
	</div>
</template>
