<script setup lang="ts">
import { placeLabel } from "../../../data/jobs";
import { computed } from "vue";
import { Badge, Button, Tooltip } from "frappe-ui";
import SectionCard from "../../../components/SectionCard.vue";
import TimelineCard from "./TimelineCard.vue";
import { LAYOUT_TYPES } from "../../../data/jobForm";
import type { Job } from "../utils/api";

const props = defineProps<{ job: Job; canEdit: boolean }>();
const emit = defineEmits<{ edit: [] }>();

const meta = computed(() =>
	[
		props.job.department,
		placeLabel(props.job.location, props.job.work_mode),
		props.job.employment_type,
	]
		.filter(Boolean)
		.join(" · ")
);
</script>

<template>
	<div
		class="grid grid-cols-[minmax(0,1.6fr)_minmax(18rem,1fr)] items-start gap-4 p-5 max-lg:grid-cols-1"
	>
		<SectionCard title="Job description">
			<template #actions>
				<Button
					v-if="canEdit"
					icon-left="lucide-pencil"
					label="Edit"
					@click="emit('edit')"
				/>
			</template>
			<div class="flex flex-col gap-1 pb-3">
				<span class="text-xl font-semibold text-ink-gray-9">{{ job.title }}</span>
				<span v-if="meta" class="text-sm text-ink-gray-5">{{ meta }}</span>
				<p v-if="job.short_summary" class="pt-2 text-p-base text-ink-gray-7">
					{{ job.short_summary }}
				</p>
			</div>
			<!-- Sanitized on the server (get_job). -->
			<!-- eslint-disable-next-line vue/no-v-html -->
			<div
				v-if="job.description"
				class="prose prose-sm max-w-none text-ink-gray-8"
				v-html="job.description"
			/>
			<p v-else class="text-ink-gray-5">This job has no description yet.</p>
			<template v-if="job.benefits">
				<h3 class="pb-1 pt-5 text-base font-medium text-ink-gray-9">Benefits</h3>
				<!-- Sanitized on the server (get_job). -->
				<!-- eslint-disable-next-line vue/no-v-html -->
				<div class="prose prose-sm max-w-none text-ink-gray-8" v-html="job.benefits" />
			</template>
		</SectionCard>

		<div class="flex flex-col gap-4">
			<TimelineCard v-if="job.can_write" :job="job.name" />
			<SectionCard v-if="job.assignment.required" title="Assignment">
				<div class="flex flex-col gap-3">
					<p class="text-p-sm text-ink-gray-6">
						{{
							job.assignment.days
								? `Candidates have ${job.assignment.days} days to send it.`
								: "No deadline set."
						}}
					</p>
					<!-- Sanitized on the server (get_job). -->
					<!-- eslint-disable-next-line vue/no-v-html -->
					<div
						v-if="job.assignment.instructions"
						class="prose prose-sm max-w-none text-ink-gray-8"
						v-html="job.assignment.instructions"
					/>
					<Button
						v-if="job.assignment.link"
						class="self-start"
						icon-right="lucide-arrow-up-right"
						label="Open the assignment link"
						:href="job.assignment.link"
						target="_blank"
					/>
				</div>
			</SectionCard>
			<SectionCard title="Application form" subtitle="On top of the standard questions">
				<ul v-if="job.application_form.length" class="flex flex-col">
					<li
						v-for="(question, index) in job.application_form"
						:key="index"
						class="flex items-center justify-between gap-3 border-t border-outline-gray-1 py-2 first:border-t-0"
					>
						<Tooltip :text="question.label" :hover-delay="300">
							<span
								class="min-w-0 truncate"
								:class="
									LAYOUT_TYPES.includes(question.fieldtype)
										? 'text-sm font-medium text-ink-gray-9'
										: 'text-base text-ink-gray-8'
								"
								>{{ question.label }}</span
							>
						</Tooltip>
						<Badge
							v-if="!LAYOUT_TYPES.includes(question.fieldtype)"
							:theme="question.required ? 'amber' : 'gray'"
							:label="question.required ? 'Required' : 'Optional'"
						/>
					</li>
				</ul>
				<p v-else class="text-p-sm text-ink-gray-6">
					No questions of its own. Candidates answer the standard ones.
				</p>
			</SectionCard>
		</div>
	</div>
</template>
