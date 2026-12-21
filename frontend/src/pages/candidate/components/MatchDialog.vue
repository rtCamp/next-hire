<script setup lang="ts">
import { computed, ref } from "vue";
import { Alert, Badge, Button, call, Dialog, Progress, toast, Tooltip } from "frappe-ui";
import DialogBody from "../../../components/DialogBody.vue";
import InfoTip from "../../../components/InfoTip.vue";
import { GOOD_MATCH } from "../../../data/candidates";
import { plural } from "../../../data/format";
import { showError } from "../../../data/notify";
import { readingResumes, waitForResume } from "../utils/resumeRead";
import {
	AI_LABEL,
	AI_PROVIDER,
	FLAG_LABELS,
	matchLevel,
	matchRequirements,
	type Candidate,
} from "../utils/api";

const props = defineProps<{ candidate: Candidate }>();
const open = defineModel<boolean>("open", { required: true });

const match = computed(() => props.candidate.match);
const level = computed(() => matchLevel(match.value.score));
const requirements = computed(() => matchRequirements(match.value));
const found = computed(() => requirements.value.matched.length);
const asked = computed(() => found.value + requirements.value.missing.length);
const otherSkills = computed(() => {
	const matched = new Set(
		match.value.providers
			.flatMap((result) => result.matched ?? [])
			.map((skill) => skill.toLowerCase())
	);
	return props.candidate.skills.filter((skill) => !matched.has(skill.toLowerCase()));
});

const sending = ref(false);
const reading = computed(() => sending.value || readingResumes.has(props.candidate.name));
async function readAgain() {
	sending.value = true;
	try {
		await call("next_hire.api.candidate.refresh_resume", { name: props.candidate.name });
		waitForResume(props.candidate.name);
		toast.success("Reading the resume again. The match updates here once it is done.");
	} catch (error) {
		showError(error, "Could not read the resume again");
	} finally {
		sending.value = false;
	}
}
</script>

<template>
	<Dialog v-model:open="open" title="Skills and match" size="xl">
		<Dialog.Description class="-mt-2 mb-3 text-p-base text-ink-gray-6">
			{{ candidate.applicant_name
			}}<template v-if="candidate.job"> for {{ candidate.job.title }}</template>
		</Dialog.Description>
		<DialogBody>
			<div class="flex flex-col gap-5">
				<Alert
					v-if="candidate.resume_flags.length"
					class="dark:!bg-surface-gray-2"
					theme="red"
					title="Look at the resume before trusting the scores"
				>
					<template #description>
						<ul class="mt-1 flex flex-col gap-1.5">
							<li
								v-for="(flag, index) in candidate.resume_flags"
								:key="index"
								class="flex flex-col gap-0.5"
							>
								<span class="text-sm font-medium text-ink-gray-8"
									>{{ FLAG_LABELS[flag.kind] ?? flag.kind }} · {{ flag.why }} ·
									{{
										flag.where === "cover_letter" ? "cover letter" : "resume"
									}}</span
								>
								<span class="break-words text-sm text-ink-gray-6"
									>“{{ flag.text }}”</span
								>
							</li>
						</ul>
					</template>
				</Alert>
				<section
					v-if="match.score != null"
					class="flex flex-col gap-3 rounded-4 border border-outline-gray-1 p-4"
				>
					<div class="flex flex-wrap items-baseline justify-between gap-2">
						<span class="flex items-baseline gap-2">
							<span class="text-3xl font-semibold tabular-nums text-ink-gray-9"
								>{{ Math.round(match.score) }}%</span
							>
							<Badge :theme="level.theme" :label="level.label" />
						</span>
						<span v-if="asked" class="text-sm text-ink-gray-6">
							Meets {{ found }} of {{ plural(asked, "requirement") }}
						</span>
					</div>
					<Progress :value="match.score" size="md" />
				</section>
				<p v-else-if="candidate.skills.length" class="text-p-base text-ink-gray-6">
					No match score yet: the job has no required skills to compare the resume with.
					Add them in the job's Edit job form.
				</p>
				<p v-else class="text-p-base text-ink-gray-6">
					No skills found yet. Skills come from the attached resume once it is read.
				</p>

				<section
					v-for="result in match.providers"
					:key="result.provider"
					class="flex flex-col gap-3"
				>
					<div class="flex items-center justify-between gap-2">
						<h3
							class="flex items-center gap-1.5 text-base font-medium text-ink-gray-9"
						>
							<span
								v-if="result.provider === AI_PROVIDER"
								class="lucide-sparkles size-4 text-ink-violet-7"
								aria-hidden="true"
							/>
							{{ result.provider === AI_PROVIDER ? AI_LABEL : result.label }}
							<InfoTip
								v-if="result.provider === AI_PROVIDER"
								text="A language model's view of the fit. Hover a requirement in the resume for the candidate's own words that show it. It only advises."
							/>
							<Tooltip v-if="result.check?.length" :text="result.check.join('. ')">
								<Badge theme="red" label="Check this one" class="cursor-help" />
							</Tooltip>
						</h3>
						<span
							class="text-sm tabular-nums"
							:class="
								result.score >= GOOD_MATCH ? 'text-ink-green-7' : 'text-ink-gray-7'
							"
							>{{ Math.round(result.score) }}%<template
								v-if="match.providers.length > 1 && result.weight !== 1"
							>
								· weight {{ result.weight }}</template
							></span
						>
					</div>
					<p v-if="result.reason" class="text-p-base text-ink-gray-7">
						{{ result.reason }}
					</p>
					<p v-if="result.check?.length" class="text-sm text-ink-red-6">
						{{ result.check.join(". ") }}. The assessment counts half.
					</p>
					<div class="grid gap-4 sm:grid-cols-2">
						<div class="flex flex-col gap-2">
							<span class="text-sm text-ink-gray-6"
								>In the resume ({{ result.matched?.length ?? 0 }})</span
							>
							<span v-if="result.matched?.length" class="flex flex-wrap gap-1.5">
								<!-- With scoring with AI, the candidate's own words that show it, on hover. -->
								<Tooltip
									v-for="item in result.matched"
									:key="item"
									:text="
										result.evidence?.[item] ? `“${result.evidence[item]}”` : ''
									"
								>
									<Badge
										theme="green"
										:label="item"
										:class="{ 'cursor-help': result.evidence?.[item] }"
									>
										<template #prefix>
											<span class="lucide-check size-3" aria-hidden="true" />
										</template>
									</Badge>
								</Tooltip>
							</span>
							<span v-else class="text-sm text-ink-gray-6">None</span>
						</div>
						<div class="flex flex-col gap-2">
							<span class="text-sm text-ink-gray-6"
								>Missing ({{ result.missing?.length ?? 0 }})</span
							>
							<span v-if="result.missing?.length" class="flex flex-wrap gap-1.5">
								<Tooltip
									v-for="item in result.missing"
									:key="item"
									:text="`Not found in the resume: ${item}`"
								>
									<Badge theme="gray" :label="item" class="cursor-help">
										<template #prefix>
											<span class="lucide-minus size-3" aria-hidden="true" />
										</template>
									</Badge>
								</Tooltip>
							</span>
							<span v-else class="text-sm text-ink-gray-6">Nothing missing</span>
						</div>
					</div>
					<p v-if="result.provider === AI_PROVIDER" class="text-xs text-ink-gray-5">
						An AI suggestion. Check the resume before you decide.
					</p>
				</section>

				<section v-if="otherSkills.length" class="flex flex-col gap-2">
					<h3 class="text-base font-medium text-ink-gray-9">
						Other skills in the resume ({{ otherSkills.length }})
					</h3>
					<span class="flex flex-wrap gap-1.5">
						<Badge v-for="skill in otherSkills" :key="skill" :label="skill" />
					</span>
				</section>
			</div>
		</DialogBody>
		<template #actions>
			<div class="flex w-full flex-wrap items-center justify-end gap-2">
				<Button
					v-if="
						candidate.can_write &&
						(candidate.resume_attachment || candidate.resume_link)
					"
					icon-left="lucide-refresh-cw"
					:label="reading ? 'Reading the resume…' : 'Read resume again'"
					:loading="reading"
					@click="readAgain"
				/>
				<Button variant="solid" label="Close" @click="open = false" />
			</div>
		</template>
	</Dialog>
</template>
