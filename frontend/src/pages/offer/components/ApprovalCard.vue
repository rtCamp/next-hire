<script setup lang="ts">
import { computed } from "vue";
import { Badge, TabButtons } from "frappe-ui";
import FadedScroll from "../../../components/FadedScroll.vue";
import SectionCard from "../../../components/SectionCard.vue";
import UserAvatar from "../../../components/UserAvatar.vue";
import { ApproverType } from "../../../constants";
import { shortDate } from "../../../data/format";
import { useQueryState } from "../../../data/query";
import { STATE_THEMES, type Approval, type ApprovalState, type ApprovalStep } from "../utils/api";

const props = defineProps<{ approval: Approval }>();

const VIEWS = ["list", "chain"] as const;
const view = useQueryState<typeof VIEWS[number]>("approval", "list", VIEWS);
const VIEW_OPTIONS = [
	{ label: "List", value: "list" },
	{ label: "Chain", value: "chain" },
];

const approved = computed(
	() => props.approval.steps.filter((step) => step.state === "Approved").length
);
const left = computed(() => props.approval.steps.length - approved.value);

function rule(step: ApprovalStep): string {
	if (step.approver_type === ApproverType.HIRING_MANAGERS)
		return "Any one hiring manager of the job";
	if (step.approver_type === ApproverType.ROLE) return `Any one ${step.role ?? "role"} holder`;
	return "One person";
}

const STEP_STYLE: Record<ApprovalState, { dot: string; icon: string; bar: string }> = {
	Approved: {
		dot: "bg-surface-green-2 text-ink-green-7",
		icon: "lucide-check",
		bar: "bg-surface-green-5",
	},
	"Sent back": {
		dot: "bg-surface-red-2 text-ink-red-7",
		icon: "lucide-undo-2",
		bar: "bg-surface-red-5",
	},
	Waiting: {
		dot: "bg-surface-amber-2 text-ink-amber-7",
		icon: "lucide-clock",
		bar: "bg-surface-amber-4",
	},
	"Not asked": {
		dot: "bg-surface-gray-2 text-ink-gray-5",
		icon: "lucide-circle-dashed",
		bar: "bg-surface-gray-3",
	},
	"Not needed": {
		dot: "bg-surface-gray-2 text-ink-gray-5",
		icon: "lucide-minus",
		bar: "bg-surface-gray-3",
	},
};

function personLine(step: ApprovalStep, person: { designation: string | null }): string {
	if (step.decided_by && step.decided_on) return `${step.state} ${shortDate(step.decided_on)}`;
	return person.designation ?? step.step_name;
}

function peopleText(step: ApprovalStep): string {
	if (step.nobody) return "Nobody can approve it: everyone named made or asked for the offer";
	const names = step.people.map((person) => person.full_name);
	if (step.more) names.push(`${step.more} more`);
	return names.join(", ") || "Nobody yet";
}
</script>

<template>
	<SectionCard title="Approval">
		<template #actions>
			<TabButtons v-model="view" :options="VIEW_OPTIONS" />
		</template>

		<p v-if="!approval.steps.length" class="text-sm text-ink-gray-5">
			No approval chain yet. Set it in Settings > Offers.
		</p>

		<template v-else-if="view === 'list'">
			<div class="flex items-center gap-4 pb-2 text-sm">
				<span class="flex items-center gap-1.5 text-ink-green-7">
					<span class="lucide-circle-check size-3.5" aria-hidden="true" />{{ approved }}
					approved
				</span>
				<span
					class="flex items-center gap-1.5"
					:class="left ? 'text-ink-amber-7' : 'text-ink-gray-5'"
				>
					<span class="lucide-circle-dashed size-3.5" aria-hidden="true" />{{ left }} not
					approved
				</span>
			</div>
			<FadedScroll class="max-h-80">
				<div class="flex flex-col gap-5 pt-1">
					<div
						v-for="step in approval.steps"
						:key="step.index"
						class="flex flex-col gap-1"
					>
						<div class="flex flex-col gap-0.5 pb-1">
							<span class="text-xs font-medium uppercase text-ink-gray-5">{{
								step.step_name
							}}</span>
							<span class="text-xs text-ink-gray-4">{{ rule(step) }}</span>
						</div>
						<div
							v-for="person in step.people"
							:key="person.user"
							class="flex items-center gap-3 py-2"
						>
							<UserAvatar :label="person.full_name" :seed="person.user" size="md" />
							<span class="flex min-w-0 flex-1 flex-col gap-0.5">
								<span class="truncate text-sm text-ink-gray-8">{{
									person.full_name
								}}</span>
								<span class="truncate text-xs text-ink-gray-5">{{
									personLine(step, person)
								}}</span>
							</span>
							<Badge
								size="sm"
								:theme="STATE_THEMES[person.state]"
								:label="person.state"
							/>
						</div>
						<p v-if="step.more" class="text-xs text-ink-gray-5">
							and {{ step.more }} more
						</p>
						<p v-if="step.nobody" class="text-xs text-ink-red-6">
							{{ peopleText(step) }}
						</p>
						<p
							v-if="step.note"
							class="rounded-4 border border-outline-gray-1 px-3 py-2 text-p-sm text-ink-gray-7"
						>
							{{ step.note }}
						</p>
					</div>
				</div>
			</FadedScroll>
		</template>

		<template v-else>
			<div class="flex flex-col gap-2">
				<div class="flex items-baseline justify-between">
					<span class="text-2xl font-semibold tabular-nums text-ink-gray-9">
						{{ approved }}
						<span class="text-base font-normal text-ink-gray-5"
							>of {{ approval.steps.length }} steps</span
						>
					</span>
					<span class="text-sm" :class="left ? 'text-ink-amber-7' : 'text-ink-gray-5'">
						{{ left ? `${left} still to approve` : "Ready to send" }}
					</span>
				</div>
				<div class="flex gap-1">
					<span
						v-for="step in approval.steps"
						:key="step.index"
						class="h-1.5 flex-1 rounded-full"
						:class="STEP_STYLE[step.state].bar"
					/>
				</div>
			</div>
			<FadedScroll class="mt-3 max-h-80">
				<ol class="flex flex-col">
					<li v-for="(step, i) in approval.steps" :key="step.index" class="flex gap-3">
						<div class="flex w-6 shrink-0 flex-col items-center">
							<span
								class="grid size-6 place-items-center rounded-full"
								:class="STEP_STYLE[step.state].dot"
							>
								<span
									:class="STEP_STYLE[step.state].icon"
									class="size-3.5"
									aria-hidden="true"
								/>
							</span>
							<span
								v-if="i < approval.steps.length - 1"
								class="mt-1 min-h-4 w-px flex-1"
								:class="
									step.state === 'Approved'
										? 'bg-surface-green-3'
										: 'bg-surface-gray-3'
								"
							/>
						</div>
						<div class="flex min-w-0 flex-1 flex-col gap-0.5 pb-4">
							<span class="text-sm font-medium text-ink-gray-8">
								{{ step.step_name }} · {{ step.state }}
							</span>
							<span class="text-xs text-ink-gray-5"
								>{{ rule(step) }} — {{ peopleText(step) }}</span
							>
							<span v-if="step.note" class="text-xs text-ink-gray-7"
								>“{{ step.note }}”</span
							>
						</div>
					</li>
				</ol>
			</FadedScroll>
		</template>

		<span class="mt-1 border-t border-outline-gray-1 pt-3 text-xs text-ink-gray-5">
			Steps go in order, and each passes when one of its approvers approves. Nobody approves
			an offer they made or asked for, nor two steps of it.
		</span>
	</SectionCard>
</template>
