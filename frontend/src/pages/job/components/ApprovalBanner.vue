<script setup lang="ts">
import { computed, ref } from "vue";
import { Badge, Button, Dialog, Textarea, call, toast } from "frappe-ui";
import { JobState } from "../../../constants";
import { formatNumber, relativeTime } from "../../../data/format";
import { showError } from "../../../data/notify";
import type { Job } from "../utils/api";

const props = defineProps<{ job: Job; canEdit?: boolean }>();
const emit = defineEmits<{ changed: [] }>();

type Decision = "approve" | "send_back" | "reject";
const DECISIONS: Record<Decision, { label: string; done: string; note: boolean }> = {
	approve: { label: "Approve", done: "Job approved", note: false },
	send_back: { label: "Send back", done: "Job sent back", note: true },
	reject: { label: "Reject", done: "Job rejected", note: true },
};

const approval = computed(() => props.job.approval);
const isDraft = computed(() => props.job.state === JobState.DRAFT);
const sentBack = computed(() => isDraft.value && Boolean(approval.value?.decided_on));

const heading = computed(() => {
	const data = approval.value;
	if (!data) return "";
	const by = data.decided_by?.full_name;
	if (!isDraft.value)
		return by ? `${data.self_approved ? "Self-approved" : "Approved"} by ${by}` : "Approved";
	return sentBack.value ? `Sent back by ${by ?? "an approver"}` : "Waiting for approval";
});
const explanation = computed(() => {
	const data = approval.value;
	if (!data) return "";
	if (!isDraft.value)
		return data.is_approver
			? "Open the job to make it live. It takes candidates from then on."
			: `A user with the ${data.role} role opens it to make it live.`;
	if (sentBack.value)
		return "Change what the note asks for, then send the job for approval again.";
	if (data.can_decide)
		return blocked.value
			? "It can be approved once it fits an approved staffing plan. Send it back or reject it meanwhile."
			: "Check the seats and the pay against the staffing plan, then decide.";
	if (data.is_approver && data.is_creator)
		return "You asked for this approval, so another approver decides on it.";
	return data.self_approval
		? `A user with the ${data.role} role approves it before it opens.`
		: `A user with the ${data.role} role, who did not ask for this approval, approves it before it opens.`;
});
const blocked = computed(() => Boolean(approval.value?.blockers.length));
const asked = computed(() => {
	const data = approval.value;
	if (!data?.asked_by || sentBack.value || !isDraft.value) return null;
	const when = data.asked_on ? ` · ${relativeTime(data.asked_on)}` : "";
	return `Asked by ${data.asked_by.full_name}${when}`;
});

const asker = computed(() => approval.value?.asked_by?.full_name ?? "Whoever asked");
const previousSendBack = computed(() => {
	const sent = approval.value?.previous_send_back;
	if (!sent) return null;
	const by = sent.person?.full_name ?? "an approver";
	return `Sent back earlier by ${by} · ${relativeTime(sent.at)}`;
});

const HINTS = computed(() => ({
	approve: "Approved, not live yet. An HR Manager then opens it to put it on the careers site.",
	send_back: `Back to Draft with your note. ${asker.value} changes the job and sends it again.`,
	reject: "Closed as Rejected: it never goes live. Reopening it later needs a new approval.",
	open: "Puts the job live on the careers site. It takes candidates from then on.",
}));
/** What the decision does, in one sentence, in its dialog. */
const outcome = computed(() => {
	switch (deciding.value) {
		case "approve":
			return approval.value?.is_creator
				? "The job will be approved as self-approved, but it won't be live until an HR Manager opens it."
				: `The job will be approved and ${asker.value} gets a notice, but it won't be live until an HR Manager opens it.`;
		case "send_back":
			return `${asker.value} gets your note. The job stays in Draft and takes no candidates.`;
		case "reject":
			return `The job will be closed, and ${asker.value} gets your note.`;
		default:
			return "";
	}
});
const NOTE_PLACEHOLDERS: Record<Decision, string> = {
	approve: "Note (optional)",
	send_back: "What should change (required)",
	reject: "Why it is rejected (required)",
};

const money = (value: number | null | undefined) =>
	value ? formatNumber(value, props.job.salary_format) : "";
const band = (currency: string | null, lower: number | null, upper: number | null) =>
	[currency, [lower, upper].filter(Boolean).map(money).join(" – ")].filter(Boolean).join(" ");

const checks = computed(() => {
	const check = approval.value?.plan_check;
	if (!check) return [];
	if (!check.plan)
		return [
			{
				label: "Staffing plan",
				text: "No staffing plan with a row for this designation",
				badge: { label: "Required", theme: "red" as const },
			},
		];
	const rows: {
		label: string;
		text: string;
		badge: { label: string; theme: "green" | "red" | "gray" } | null;
	}[] = [];
	if (check.seats) {
		const { planned, taken, needed, over } = check.seats;
		rows.push({
			label: "Seats",
			text: `This job needs ${needed} · ${taken} of ${planned} already taken in ${
				check.plan
			}${check.submitted ? "" : " (not submitted)"}`,
			badge: over
				? { label: `Over by ${over}`, theme: "red" }
				: { label: "Inside plan", theme: "green" },
		});
	}
	const pay = check.pay;
	if (pay) {
		rows.push({
			label: "Pay per year",
			text: `${band(pay.job_currency, pay.job_lower, pay.job_upper)} · plan ${band(
				pay.plan_currency,
				pay.plan_lower,
				pay.plan_upper
			)}`,
			badge: !pay.comparable
				? { label: "Other currency", theme: "gray" }
				: pay.over_by
				? { label: `Over by ${money(pay.over_by)}`, theme: "red" }
				: pay.under_by
				? { label: `Below by ${money(pay.under_by)}`, theme: "red" }
				: { label: "Inside plan", theme: "green" },
		});
	} else {
		rows.push({
			label: "Pay per year",
			text: "The job or the plan has no pay band",
			badge: null,
		});
	}
	return rows;
});

const busy = ref(false);
const deciding = ref<Decision | null>(null);
const note = ref("");

function start(decision: Decision) {
	note.value = "";
	deciding.value = decision;
}

async function run(method: string, args: Record<string, unknown>, done: string) {
	busy.value = true;
	try {
		await call(`next_hire.api.jobs.${method}`, { name: props.job.name, ...args });
		toast.success(done);
		deciding.value = null;
		emit("changed");
	} catch (error) {
		showError(error, "Could not change the job");
	} finally {
		busy.value = false;
	}
}

function decide() {
	const decision = deciding.value;
	if (!decision) return;
	run("decide_job", { decision, note: note.value }, DECISIONS[decision].done);
}

async function openJob() {
	busy.value = true;
	try {
		const result = await call<{ changed: string[]; failed: { error: string }[] }>(
			"next_hire.api.jobs.set_state",
			{ names: [props.job.name], state: JobState.OPEN }
		);
		if (result.failed.length) showError(result.failed[0].error, "Could not open the job");
		else {
			toast.success("Job opened");
			emit("changed");
		}
	} catch (error) {
		showError(error, "Could not open the job");
	} finally {
		busy.value = false;
	}
}
</script>

<template>
	<section
		v-if="approval"
		class="flex flex-col gap-3 rounded-4 border px-4 py-3"
		:class="
			isDraft
				? 'border-outline-amber-2 bg-surface-amber-1'
				: 'border-outline-blue-1 bg-surface-blue-1'
		"
		aria-label="Job approval"
	>
		<div class="flex flex-wrap items-start justify-between gap-3">
			<div class="flex min-w-0 items-start gap-2.5">
				<span
					:class="
						isDraft
							? sentBack
								? 'lucide-undo-2'
								: 'lucide-hourglass'
							: 'lucide-badge-check'
					"
					class="mt-0.5 size-4 shrink-0 text-ink-gray-7"
					aria-hidden="true"
				/>
				<div class="flex min-w-0 flex-col gap-1">
					<p class="text-base font-medium text-ink-gray-9">
						{{ heading }}
						<span v-if="approval.decided_on" class="font-normal text-ink-gray-6">
							· {{ relativeTime(approval.decided_on) }}
						</span>
					</p>
					<p v-if="asked" class="text-p-sm text-ink-gray-6">{{ asked }}</p>
					<p v-if="approval.note" class="text-p-sm text-ink-gray-8">
						“{{ approval.note }}”
					</p>
					<template v-if="previousSendBack">
						<p class="text-p-sm text-ink-gray-6">{{ previousSendBack }}</p>
						<p
							v-if="approval.previous_send_back?.note"
							class="text-p-sm text-ink-gray-8"
						>
							“{{ approval.previous_send_back.note }}”
						</p>
					</template>
					<p class="text-p-sm text-ink-gray-6">{{ explanation }}</p>
				</div>
			</div>
			<div class="flex flex-wrap items-center gap-2">
				<template v-if="isDraft && approval.can_decide">
					<Button
						label="Reject"
						theme="red"
						:tooltip="HINTS.reject"
						:disabled="busy"
						@click="start('reject')"
					/>
					<Button
						label="Send back"
						:tooltip="HINTS.send_back"
						:disabled="busy"
						@click="start('send_back')"
					/>
					<Button
						variant="solid"
						:tooltip="HINTS.approve"
						label="Approve"
						:disabled="busy || blocked"
						@click="start('approve')"
					/>
				</template>
				<Button
					v-else-if="sentBack && canEdit"
					variant="solid"
					label="Ask for approval again"
					:loading="busy"
					@click="run('ask_job_approval', {}, 'Sent for approval again')"
				/>
				<template v-if="!isDraft && approval.is_approver">
					<Button
						label="Send back"
						:tooltip="HINTS.send_back"
						:disabled="busy"
						@click="start('send_back')"
					/>
					<Button
						variant="solid"
						:tooltip="HINTS.open"
						label="Open job"
						:loading="busy"
						:disabled="blocked"
						@click="openJob"
					/>
				</template>
			</div>
		</div>
		<dl v-if="checks.length" class="flex flex-col gap-1.5 border-t border-outline-gray-1 pt-3">
			<div
				v-for="row in checks"
				:key="row.label"
				class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm"
			>
				<dt class="w-28 shrink-0 text-ink-gray-6">{{ row.label }}</dt>
				<dd class="text-ink-gray-8">{{ row.text }}</dd>
				<Badge v-if="row.badge" :theme="row.badge.theme" :label="row.badge.label" />
			</div>
		</dl>
		<ul
			v-if="blocked"
			class="flex flex-col gap-1 text-p-sm text-ink-red-7"
			aria-label="Why it cannot be approved"
		>
			<li v-for="reason in approval.blockers" :key="reason" class="flex items-start gap-1.5">
				<span class="lucide-circle-alert mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
				{{ reason }}
			</li>
		</ul>
	</section>

	<Dialog
		:open="deciding !== null"
		:title="deciding ? `${DECISIONS[deciding].label} ${job.title}?` : ''"
		size="md"
		:dismissible="!busy"
		@update:open="(open: boolean) => !open && (deciding = null)"
	>
		<div class="flex flex-col gap-2">
			<p class="text-p-base text-ink-gray-7" data-outcome>{{ outcome }}</p>
			<Textarea
				v-model="note"
				:placeholder="deciding ? NOTE_PLACEHOLDERS[deciding] : ''"
				:rows="3"
			/>
		</div>
		<template #actions>
			<div class="flex justify-end gap-2">
				<Button label="Cancel" :disabled="busy" @click="deciding = null" />
				<Button
					variant="solid"
					:theme="deciding === 'reject' ? 'red' : 'gray'"
					:label="deciding ? DECISIONS[deciding].label : ''"
					:loading="busy"
					:disabled="Boolean(deciding && DECISIONS[deciding].note && !note.trim())"
					@click="decide"
				/>
			</div>
		</template>
	</Dialog>
</template>
