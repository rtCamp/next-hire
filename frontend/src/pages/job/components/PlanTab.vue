<script setup lang="ts">
import { computed, ref } from "vue";
import { Button } from "frappe-ui";
import SectionCard from "../../../components/SectionCard.vue";
import StagesCard from "./StagesCard.vue";
import HiringTeamCard from "./HiringTeamCard.vue";
import EditSkillsDialog from "./EditSkillsDialog.vue";
import { DocType, JobState } from "../../../constants";
import { canRead } from "../../../data/boot";
import { useCachedCall } from "../../../data/call";
import { planRoute } from "../../../data/staffing";
import { plural, shortDate } from "../../../data/format";
import { salaryRange, type Job, type JobStages } from "../utils/api";

const props = defineProps<{ job: Job; canEdit?: boolean }>();

const skillsOpen = ref(false);

// `hidden`: the user cannot read the job's stages and teams, so both cards stay out.
const stages = useCachedCall<JobStages>("next_hire.api.jobs.get_job_stages", () => ({
	name: props.job.name,
}));

/** A row with `route` links its value to that app page. */
type Row = { label: string; value: string | null; route?: object };

const openings = computed<Row[]>(() => {
	const job = props.job;
	return [
		{ label: "Openings", value: job.vacancies ? String(job.vacancies) : null },
		{ label: "Priority", value: job.priority },
		{
			label: "Staffing plan",
			value: job.staffing_plan
				? `${job.staffing_plan} · ${plural(job.planned_vacancies ?? 0, "planned opening")}`
				: null,
			route:
				job.staffing_plan && canRead(DocType.STAFFING_PLAN)
					? planRoute(job.staffing_plan)
					: undefined,
		},
		{ label: "Posted", value: shortDate(job.posted_on) },
		// A closed job shows when it closed; an open one, when it is set to close.
		...(job.state === JobState.CLOSED
			? [{ label: "Closed", value: shortDate(job.closed_on) }]
			: [
					{ label: "Closes", value: job.closes_on ? shortDate(job.closes_on) : null },
					{ label: "Days open", value: String(job.days_open) },
			  ]),
	];
});

const role = computed<Row[]>(() => [
	{ label: "Designation", value: props.job.designation },
	{ label: "Department", value: props.job.department },
	{ label: "Employment type", value: props.job.employment_type },
	{ label: "Job type", value: props.job.job_type },
	{ label: "Location", value: props.job.location },
	{ label: "Work mode", value: props.job.work_mode },
	{ label: "Company", value: props.job.company },
	{ label: "Salary range", value: salaryRange(props.job) },
]);

// Two cards side by side: the budget is one field, so it sits with the role.
const cards = computed(() => [
	{ title: "Openings and dates", rows: openings.value },
	{ title: "Role and budget", rows: role.value },
]);
</script>

<template>
	<div class="grid grid-cols-1 gap-4 p-5 lg:grid-cols-2 xl:grid-cols-3">
		<SectionCard v-for="card in cards" :key="card.title" :title="card.title">
			<dl class="grid grid-cols-[9.375rem_minmax(0,1fr)]">
				<template v-for="row in card.rows" :key="row.label">
					<dt class="border-t border-outline-gray-1 py-2 text-ink-gray-5">
						{{ row.label }}
					</dt>
					<dd
						class="min-w-0 break-words border-t border-outline-gray-1 py-2"
						:class="row.value ? 'text-ink-gray-8' : 'text-ink-gray-6'"
					>
						<RouterLink
							v-if="row.route && row.value"
							:to="row.route"
							class="underline decoration-outline-gray-3 underline-offset-2 hover:decoration-ink-gray-5"
						>
							{{ row.value }}
						</RouterLink>
						<template v-else>{{ row.value || "Not set" }}</template>
					</dd>
				</template>
			</dl>
		</SectionCard>
		<HiringTeamCard v-if="!stages.data?.hidden" :job="job.name" />
		<StagesCard
			v-if="!stages.data?.hidden"
			class="col-span-full"
			:job="job.name"
			:stages="stages"
		/>
		<SectionCard
			class="col-span-full"
			title="Required skills"
			info="Candidates are matched against these skills. They start as the designation's and can be changed for this job only."
		>
			<template v-if="canEdit" #actions>
				<Button
					icon-left="lucide-sparkles"
					label="Edit skills"
					@click="skillsOpen = true"
				/>
			</template>
			<ul v-if="job.required_skills.length" class="flex flex-wrap gap-1.5">
				<li
					v-for="skill in job.required_skills"
					:key="skill"
					class="rounded-full bg-surface-gray-2 px-2.5 py-0.5 text-sm text-ink-gray-8"
				>
					{{ skill }}
				</li>
			</ul>
			<p v-else class="text-p-base text-ink-gray-5">
				No skills yet, so candidates are not matched on skills.
			</p>
		</SectionCard>
		<EditSkillsDialog
			v-if="canEdit"
			v-model:open="skillsOpen"
			:job="job.name"
			:skills="job.required_skills"
			:designation="job.designation"
		/>
	</div>
</template>
