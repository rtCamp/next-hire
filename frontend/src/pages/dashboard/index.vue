<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { Breadcrumbs, Button, Dropdown, PageHeader } from "frappe-ui";
import "frappe-ui/charts";
import ApplicantSourcesCard from "./components/ApplicantSourcesCard.vue";
import ApplicationsCard from "./components/ApplicationsCard.vue";
import FunnelCard from "./components/FunnelCard.vue";
import HireSourcesCard from "./components/HireSourcesCard.vue";
import HiresByDepartmentCard from "./components/HiresByDepartmentCard.vue";
import HiringPlanCard from "./components/HiringPlanCard.vue";
import JobPipelineCard from "./components/JobPipelineCard.vue";
import KpiTiles from "./components/KpiTiles.vue";
import TimeToHireCard from "./components/TimeToHireCard.vue";
import { DocType } from "../../constants";
import { canReadAll } from "../../data/boot";
import { fetchedAt, periodFromDays, useDashboardCall, type Summary } from "./utils/api";
import { useQueryState } from "../../data/query";

const rangeOptions = [
	{ label: "Last 30 days", value: "30", span: "30 days", compare: "vs last 30 days" },
	{ label: "Last 90 days", value: "90", span: "90 days", compare: "vs last 90 days" },
	{ label: "Last 12 months", value: "365", span: "12 months", compare: "vs last 12 months" },
].map((option) => ({ ...option, period: option.label.toLowerCase() }));
const range = useQueryState(
	"range",
	"30",
	rangeOptions.map((option) => option.value)
);

const rangeMenu = rangeOptions.map((option) => ({
	label: option.label,
	onClick: () => (range.value = option.value),
}));

const selected = computed(() => rangeOptions.find((option) => option.value === range.value)!);
const period = computed(() => periodFromDays(Number(range.value)));

const { JOB_APPLICANT, EMPLOYEE, JOB_OPENING } = DocType;
const show = {
	funnel: canReadAll(JOB_APPLICANT, EMPLOYEE),
	hireSources: canReadAll(JOB_APPLICANT, EMPLOYEE),
	hires: canReadAll(JOB_APPLICANT, EMPLOYEE, JOB_OPENING),
	jobPipeline: canReadAll(JOB_APPLICANT, JOB_OPENING),
};

const reportCount = computed(
	() =>
		2 +
		[show.funnel, show.hires, show.hires, show.hires, show.hireSources].filter(Boolean).length
);

const summary = useDashboardCall<Summary>("get_summary", () => ({ ...period.value }));
const loadedAt = computed(() => fetchedAt("get_summary", { ...period.value }));
const now = ref(Date.now());

let timer: number | undefined;
onMounted(() => (timer = window.setInterval(() => (now.value = Date.now()), 60_000)));
onUnmounted(() => window.clearInterval(timer));

const updated = computed(() => {
	if (loadedAt.value == null) return summary.error ? "could not update" : "updating";
	const minutes = Math.floor((Math.max(now.value, loadedAt.value) - loadedAt.value) / 60_000);
	if (minutes < 1) return "updated just now";
	return `updated ${minutes} ${minutes === 1 ? "minute" : "minutes"} ago`;
});
</script>

<template>
	<PageHeader>
		<Breadcrumbs :items="[{ label: 'Dashboard', route: { name: 'Dashboard' } }]" />
	</PageHeader>

	<div class="flex flex-col gap-4 px-5 pb-10 pt-5">
		<div class="flex flex-wrap items-start justify-between gap-3">
			<div class="flex flex-col gap-0.5">
				<h1 class="text-xl font-semibold text-ink-gray-9">Recruitment reports</h1>
				<p class="text-base text-ink-gray-6">
					All {{ reportCount }} reports on one screen · {{ selected.span }} ·
					{{ updated }}
				</p>
			</div>
			<Dropdown :options="rangeMenu" align="end">
				<Button variant="subtle" :label="selected.label" aria-label="Date range">
					<template #prefix>
						<span class="lucide-calendar size-4" aria-hidden="true" />
					</template>
					<template #suffix>
						<span
							class="lucide-chevron-down size-4 text-ink-gray-5"
							aria-hidden="true"
						/>
					</template>
				</Button>
			</Dropdown>
		</div>

		<KpiTiles :summary="summary" :compare-label="selected.compare" :period="period" />

		<div
			class="grid grid-cols-[repeat(auto-fit,minmax(min(19rem,100%),1fr))] gap-4 [&>*]:h-96"
		>
			<ApplicationsCard scroll :period="period" :compare-label="selected.compare" />
			<FunnelCard v-if="show.funnel" scroll :period="period" />
			<ApplicantSourcesCard scroll :period="period" :period-label="selected.period" />
		</div>

		<div
			class="grid grid-cols-[repeat(auto-fit,minmax(min(19rem,100%),1fr))] gap-4 [&>*]:h-96"
		>
			<HiresByDepartmentCard v-if="show.hires" scroll :period="period" />
			<HireSourcesCard v-if="show.hireSources" scroll :period="period" />
			<HiringPlanCard v-if="show.hires" scroll :period="period" />
		</div>

		<TimeToHireCard
			v-if="show.hires"
			:period="period"
			:period-label="selected.period"
			:compare-label="selected.compare"
		/>
		<JobPipelineCard v-if="show.jobPipeline" />
	</div>
</template>
