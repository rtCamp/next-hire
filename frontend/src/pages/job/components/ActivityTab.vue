<script setup lang="ts">
import { computed } from "vue";
import { Spinner, TabButtons } from "frappe-ui";
import UserAvatar from "../../../components/UserAvatar.vue";
import EmptyState from "../../../components/state/EmptyState.vue";
import SkeletonList from "../../../components/skeleton/SkeletonList.vue";
import { useCachedCall } from "../../../data/call";
import { daysAgo, parseDate, shortDate, timeLabel } from "../../../data/format";
import { useQueryState } from "../../../data/query";
import {
	JOB_ACTIVITY_CATEGORIES,
	type JobActivity,
	type JobActivityCategory,
	type JobActivityItem,
} from "../utils/api";

const props = defineProps<{ job: string }>();

const LIMIT = 50;
const category = useQueryState<JobActivityCategory>(
	"activity",
	"all",
	Object.keys(JOB_ACTIVITY_CATEGORIES) as JobActivityCategory[]
);
const activity = useCachedCall<JobActivity>("next_hire.api.jobs.get_job_activity", () => ({
	name: props.job,
	limit: LIMIT,
	kind: JOB_ACTIVITY_CATEGORIES[category.value].kind,
}));

const categoryOptions = computed(() =>
	Object.entries(JOB_ACTIVITY_CATEGORIES)
		.filter(([value]) => value !== "changes" || activity.data?.tracks_changes !== false)
		.map(([value, { label }]) => ({ label, value }))
);

const ICONS: Record<JobActivityItem["kind"], string> = {
	created: "lucide-plus",
	approval: "lucide-badge-check",
	change: "lucide-pencil",
};

const APPROVAL_PHRASES: Record<string, string> = {
	Requested: "asked for approval",
	"Sent back": "sent it back",
	Approved: "approved it",
	Rejected: "rejected it",
	Opened: "opened it",
	Closed: "closed it",
	Reopened: "reopened it",
	"Confirmed still needed": "confirmed it is still needed",
};
const QUOTED = ["Sent back", "Approved", "Rejected"];

/** Sent by the daily still-needed reminder, not by a person. */
function isSystem(item: JobActivityItem): boolean {
	return item.kind === "approval" && item.event === "Asked if still needed";
}

function actor(item: JobActivityItem): string {
	return (item.by && activity.data?.people[item.by]?.full_name) || item.by || "Someone";
}

function action(item: JobActivityItem): string {
	switch (item.kind) {
		case "created":
			return "created the job";
		case "approval":
			return item.title === "Self-approved"
				? "approved it (self-approved)"
				: APPROVAL_PHRASES[item.event] ?? item.title.toLowerCase();
		case "change":
			return "edited the job";
	}
}

function dayLabel(value: string): string {
	const days = daysAgo(value);
	if (days === 0) return "Today";
	if (days === 1) return "Yesterday";
	return shortDate(value);
}

const groups = computed(() => {
	const groups: { label: string; items: JobActivityItem[] }[] = [];
	for (const item of activity.data?.items ?? []) {
		const label = dayLabel(item.on);
		const last = groups.at(-1);
		if (last?.label === label) last.items.push(item);
		else groups.push({ label, items: [item] });
	}
	return groups;
});

function time(value: string): string {
	return timeLabel(parseDate(value).toTimeString().slice(0, 5));
}
</script>

<template>
	<div class="flex flex-col gap-4 p-5">
		<div class="flex flex-wrap items-center justify-between gap-2">
			<h2 class="text-lg font-medium text-ink-gray-9">Activity</h2>
			<div class="flex min-w-0 items-center gap-2 max-sm:max-w-full">
				<Spinner
					v-if="activity.refreshing"
					class="size-4 shrink-0 text-ink-gray-5"
					aria-label="Loading the activity"
				/>
				<TabButtons
					v-model="category"
					:options="categoryOptions"
					class="max-sm:min-w-0 max-sm:overflow-x-auto"
				/>
			</div>
		</div>

		<SkeletonList v-if="activity.pending" lead="avatar" />
		<div v-else-if="activity.error" class="relative h-28">
			<EmptyState
				title="Could not load the activity"
				:description="activity.error.message"
			/>
		</div>
		<div v-else-if="!groups.length" class="relative h-28">
			<EmptyState
				:title="
					category === 'all'
						? 'No activity yet'
						: `No ${JOB_ACTIVITY_CATEGORIES[category].label.toLowerCase()} yet`
				"
				description="Approvals and edits of the job show here."
			/>
		</div>

		<div
			v-else
			class="flex flex-col gap-5 transition-opacity"
			:class="activity.refreshing ? 'opacity-50' : ''"
		>
			<section v-for="group in groups" :key="group.label" class="flex flex-col gap-3">
				<div class="flex items-center gap-3 text-xs text-ink-gray-5">
					<span>{{ group.label }}</span>
					<span class="h-px flex-1 bg-surface-gray-3" />
				</div>
				<ol class="flex flex-col">
					<li
						v-for="(item, index) in group.items"
						:key="`${item.kind}-${item.on}-${index}`"
						class="relative flex gap-3 pb-4"
					>
						<span
							v-if="index < group.items.length - 1"
							class="absolute bottom-0 left-3 top-7 w-px bg-surface-gray-3"
							aria-hidden="true"
						/>
						<span
							class="flex size-6 shrink-0 items-center justify-center rounded-full bg-surface-gray-2 text-ink-gray-6"
							aria-hidden="true"
						>
							<span :class="ICONS[item.kind]" class="size-3.5" />
						</span>
						<div class="flex min-w-0 flex-1 flex-col gap-1.5">
							<p
								class="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-ink-gray-6"
							>
								<!-- The daily still-needed reminder reads as a line, with no person. -->
								<span v-if="isSystem(item)" class="text-ink-gray-9">
									{{ item.kind === "approval" ? item.title : "" }}
								</span>
								<template v-else>
									<UserAvatar
										:label="actor(item)"
										:image="
											item.by ? activity.data?.people[item.by]?.image : null
										"
										size="xs"
									/>
									<span class="font-medium text-ink-gray-9">{{
										actor(item)
									}}</span>
									<span>{{ action(item) }}</span>
								</template>
								<span class="text-ink-gray-5">· {{ time(item.on) }}</span>
							</p>
							<template v-if="item.kind === 'approval'">
								<p v-if="item.note" class="text-p-sm text-ink-gray-8">
									{{
										QUOTED.includes(item.event) ? `“${item.note}”` : item.note
									}}
								</p>
								<p
									v-for="line in item.changes?.split('\n') ?? []"
									:key="line"
									class="text-p-sm text-ink-gray-6"
								>
									{{ line }}
								</p>
							</template>
							<ul
								v-else-if="item.kind === 'change'"
								class="flex flex-col gap-1 text-p-sm text-ink-gray-7"
							>
								<li v-for="field in item.fields" :key="field.label">
									<span class="text-ink-gray-9">{{ field.label }}</span>
									<template v-if="field.from !== null || field.to !== null">
										: {{ field.from ?? "empty" }} → {{ field.to ?? "empty" }}
									</template>
									<template v-else> edited</template>
								</li>
							</ul>
						</div>
					</li>
				</ol>
			</section>
		</div>
	</div>
</template>
