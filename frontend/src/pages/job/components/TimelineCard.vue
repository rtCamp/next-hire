<script setup lang="ts">
import { computed, ref } from "vue";
import { Button, Dialog } from "frappe-ui";
import SectionCard from "../../../components/SectionCard.vue";
import DataState from "../../../components/state/DataState.vue";
import SkeletonList from "../../../components/skeleton/SkeletonList.vue";
import { useCachedCall } from "../../../data/call";
import UserAvatar from "../../../components/UserAvatar.vue";
import { daysAgo, parseDate, relativeTime, shortDate, timeLabel } from "../../../data/format";
import type { HistoryEntry, JobTimeline, TimelineStep } from "../utils/api";

const props = defineProps<{ job: string }>();

const timeline = useCachedCall<JobTimeline>("next_hire.api.jobs.get_job_timeline", () => ({
	name: props.job,
}));
const steps = computed(() => timeline.data?.steps ?? []);

const historyOpen = ref(false);
const history = computed(() => timeline.data?.history ?? []);
const QUOTED: HistoryEntry["event"][] = ["Sent back", "Approved", "Rejected"];
const DOTS: Record<TimelineStep["state"], string> = {
	done: "bg-surface-green-7",
	current: "bg-surface-blue-6",
	upcoming: "border border-outline-gray-3 bg-surface-gray-1",
	sent_back: "bg-surface-amber-6",
	rejected: "bg-surface-red-7",
};

const EVENT_ICONS: Record<HistoryEntry["event"], string> = {
	Requested: "lucide-send",
	Reopened: "lucide-rotate-ccw",
	"Sent back": "lucide-undo-2",
	Approved: "lucide-check",
	Rejected: "lucide-x",
	Opened: "lucide-globe",
	Closed: "lucide-archive",
	"Asked if still needed": "lucide-bell",
	"Confirmed still needed": "lucide-check-check",
};

const EVENT_TONES: Record<HistoryEntry["event"], string> = {
	Requested: "bg-surface-blue-2 text-ink-blue-6",
	Reopened: "bg-surface-blue-2 text-ink-blue-6",
	"Sent back": "bg-surface-amber-2 text-ink-amber-6",
	Approved: "bg-surface-green-2 text-ink-green-6",
	Opened: "bg-surface-green-2 text-ink-green-6",
	Rejected: "bg-surface-red-2 text-ink-red-6",
	Closed: "bg-surface-gray-2 text-ink-gray-6",
	"Asked if still needed": "bg-surface-gray-2 text-ink-gray-6",
	"Confirmed still needed": "bg-surface-gray-2 text-ink-gray-6",
};

function dayLabel(value: string): string {
	const days = daysAgo(value);
	if (days === 0) return "Today";
	if (days === 1) return "Yesterday";
	return shortDate(value);
}

const historyDays = computed(() => {
	const groups: { label: string; entries: HistoryEntry[] }[] = [];
	for (const entry of history.value) {
		const label = dayLabel(entry.at);
		const last = groups.at(-1);
		if (last?.label === label) last.entries.push(entry);
		else groups.push({ label, entries: [entry] });
	}
	return groups;
});

function time(value: string): string {
	return timeLabel(parseDate(value).toTimeString().slice(0, 5));
}

function byline(step: TimelineStep | HistoryEntry): string {
	return [step.person?.full_name, step.at ? relativeTime(step.at) : null]
		.filter(Boolean)
		.join(" · ");
}
</script>

<template>
	<SectionCard
		title="Timeline"
		:subtitle="
			timeline.data?.next
				? `Next: ${timeline.data.next}.`
				: 'Where the job stands, step by step.'
		"
	>
		<template v-if="history.length" #actions>
			<Button
				variant="ghost"
				icon="lucide-history"
				tooltip="History"
				aria-label="Approval history"
				@click="historyOpen = true"
			/>
		</template>
		<DataState
			:loading="timeline.pending"
			:refreshing="timeline.refreshing"
			:error="timeline.error?.message"
			:empty="!steps.length"
			title="No history yet"
		>
			<template #skeleton><SkeletonList :rows="3" /></template>
			<ol class="flex flex-col">
				<li v-for="(step, index) in steps" :key="step.key" class="flex gap-3">
					<div class="flex w-5 shrink-0 flex-col items-center">
						<span
							v-if="step.state === 'current'"
							class="mt-0.5 flex size-5 items-center justify-center rounded-full bg-surface-blue-2"
						>
							<span class="size-2.5 rounded-full" :class="DOTS[step.state]" />
						</span>
						<span
							v-else
							class="mt-1.5 size-2.5 rounded-full"
							:class="DOTS[step.state]"
						/>
						<span
							v-if="index < steps.length - 1"
							class="my-1 w-px flex-1 bg-surface-gray-3"
							aria-hidden="true"
						/>
					</div>
					<div class="flex min-w-0 flex-1 flex-col gap-0.5 pb-4">
						<p
							class="text-base font-medium"
							:class="
								step.state === 'upcoming' ? 'text-ink-gray-5' : 'text-ink-gray-9'
							"
						>
							{{ step.title }}
						</p>
						<p v-if="byline(step)" class="text-sm text-ink-gray-6">
							{{ byline(step) }}
						</p>
						<p
							v-if="step.note"
							class="text-p-sm"
							:class="
								step.state === 'current' ? 'text-ink-gray-6' : 'text-ink-gray-8'
							"
						>
							{{
								step.key === "decision" && step.state !== "current"
									? `“${step.note}”`
									: step.note
							}}
						</p>
					</div>
				</li>
			</ol>
		</DataState>
	</SectionCard>

	<Dialog v-model:open="historyOpen" title="History" size="lg">
		<Dialog.Description class="-mt-2 text-p-base text-ink-gray-6">
			Every approval event on this job, newest first.
		</Dialog.Description>
		<div class="-mx-1 mt-2 h-[28rem] overflow-y-auto px-1" aria-label="Approval history">
			<section v-for="day in historyDays" :key="day.label" class="flex flex-col gap-3 pb-4">
				<div class="flex items-center gap-3 text-xs text-ink-gray-5">
					<span>{{ day.label }}</span>
					<span class="h-px flex-1 bg-surface-gray-3" />
				</div>
				<ol class="flex flex-col">
					<li
						v-for="(entry, index) in day.entries"
						:key="entry.name"
						class="relative flex gap-3 pb-4"
					>
						<span
							v-if="index < day.entries.length - 1"
							class="absolute bottom-0 left-3 top-7 w-px bg-surface-gray-3"
							aria-hidden="true"
						/>
						<span
							class="flex size-6 shrink-0 items-center justify-center rounded-full"
							:class="
								EVENT_TONES[entry.event] ?? 'bg-surface-gray-2 text-ink-gray-6'
							"
							aria-hidden="true"
						>
							<span
								:class="EVENT_ICONS[entry.event] ?? 'lucide-circle'"
								class="size-3.5"
							/>
						</span>
						<div class="flex min-w-0 flex-1 flex-col gap-1">
							<p class="text-base font-medium text-ink-gray-9">{{ entry.title }}</p>
							<p class="flex flex-wrap items-center gap-1.5 text-sm text-ink-gray-6">
								<template v-if="entry.person">
									<UserAvatar
										:label="entry.person.full_name"
										:image="entry.person.image"
										size="xs"
									/>
									<span class="text-ink-gray-8">{{
										entry.person.full_name
									}}</span>
									<span>·</span>
								</template>
								<span>{{ time(entry.at) }}</span>
							</p>
							<p v-if="entry.note" class="text-p-sm text-ink-gray-8">
								{{ QUOTED.includes(entry.event) ? `“${entry.note}”` : entry.note }}
							</p>
							<p
								v-for="line in entry.changes?.split('\n') ?? []"
								:key="line"
								class="text-p-sm text-ink-gray-6"
							>
								{{ line }}
							</p>
						</div>
					</li>
				</ol>
			</section>
		</div>
	</Dialog>
</template>
