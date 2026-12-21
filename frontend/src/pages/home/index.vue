<script setup lang="ts">
import { computed } from "vue";
import { Breadcrumbs, PageHeader } from "frappe-ui";
import KpiTiles from "./components/KpiTiles.vue";
import ScheduleCard from "./components/ScheduleCard.vue";
import JobsCard from "./components/JobsCard.vue";
import ApplicantsCard from "./components/ApplicantsCard.vue";
import TasksCard from "./components/TasksCard.vue";
import OffersCard from "./components/OffersCard.vue";
import ApprovalsCard from "./components/ApprovalsCard.vue";
import PendingFeedbackCard from "./components/PendingFeedbackCard.vue";
import EvaluationsCard from "./components/EvaluationsCard.vue";
import TimeOffCard from "./components/TimeOffCard.vue";
import { useHomeCall, type Summary } from "./utils/api";
import { DocType } from "../../constants";
import { boot, canRead } from "../../data/boot";
import { plural } from "../../data/format";

const show = {
	interviews: canRead(DocType.INTERVIEW),
	// The hiring cards are HR's: a panel member (an Interviewer) sees their own work only.
	jobs: boot.hrStaff && canRead(DocType.JOB_OPENING),
	applicants: boot.hrStaff && canRead(DocType.JOB_APPLICANT),
	tasks: canRead(DocType.TODO),
	offers: canRead(DocType.JOB_OFFER),
	leave: canRead(DocType.LEAVE_APPLICATION),
};

const summary = useHomeCall<Summary>("get_summary");

const greeting = computed(() => {
	const s = summary.data;
	if (!s) return "";
	const parts: string[] = [];
	if (s.interviews_today != null) parts.push(`${plural(s.interviews_today, "interview")} today`);
	if (s.overdue_tasks != null) parts.push(`${plural(s.overdue_tasks, "ToDo")} overdue`);
	if (s.applicants_since_yesterday != null)
		parts.push(`${plural(s.applicants_since_yesterday, "new applicant")} since yesterday`);
	return parts.join(" · ");
});
</script>

<template>
	<PageHeader>
		<Breadcrumbs :items="[{ label: 'Home', route: { name: 'Home' } }]" />
	</PageHeader>

	<div class="flex flex-col gap-4 px-5 pb-10 pt-5">
		<div class="flex flex-col gap-1">
			<h1 class="text-xl font-semibold text-ink-gray-9">Hey {{ boot.fullName }}</h1>
			<p class="min-h-5 text-base text-ink-gray-7">{{ greeting }}</p>
		</div>

		<KpiTiles
			:summary="summary.data"
			:loading="summary.pending"
			:error="summary.error?.message"
		/>

		<ApprovalsCard />

		<ScheduleCard v-if="show.interviews" />

		<JobsCard v-if="show.jobs" />

		<div class="grid grid-cols-[repeat(auto-fit,minmax(min(20rem,100%),1fr))] gap-4">
			<ApplicantsCard v-if="show.applicants" />
			<TasksCard v-if="show.tasks" />
			<OffersCard v-if="show.offers" />
		</div>

		<div
			v-if="show.interviews"
			class="grid grid-cols-[repeat(auto-fit,minmax(min(26.25rem,100%),1fr))] gap-4"
		>
			<PendingFeedbackCard />
		</div>

		<div class="flex flex-wrap gap-4">
			<EvaluationsCard v-if="show.interviews" class="min-w-0 flex-[999_1_30rem]" />
			<TimeOffCard v-if="show.leave" class="min-w-0 flex-[1_1_25rem]" />
		</div>
	</div>
</template>
