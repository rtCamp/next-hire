<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
	toast,
	call,
	Alert,
	Badge,
	Button,
	Dialog,
	Dropdown,
	PageHeader,
	Spinner,
	TabList,
	TabPanel,
	Tabs,
	TabTrigger,
} from "frappe-ui";
import PageBreadcrumbs from "../../components/PageBreadcrumbs.vue";
import PageMessage from "../../components/PageMessage.vue";
import UserAvatar from "../../components/UserAvatar.vue";
import SectionCard from "../../components/SectionCard.vue";
import { ChartCard } from "frappe-ui/charts";
import FieldRows from "./components/FieldRows.vue";
import CompensationCard from "./components/CompensationCard.vue";
import ApprovalCard from "./components/ApprovalCard.vue";
import ActivityFeed from "../../components/activity/ActivityFeed.vue";
import SendBackDialog from "./components/SendBackDialog.vue";
import LetterPreview from "./components/LetterPreview.vue";
import EmailDialog from "../../components/EmailDialog.vue";
import {
	DocType,
	JobOfferStatus,
	OfferApprovalStatus,
	VERDICT_POINTS,
	type Verdict,
} from "../../constants";
import { refreshAll, useCachedCall } from "../../data/call";
import { deskUrl } from "../../data/desk";
import {
	formatMoney,
	formatMoneyRange,
	parseDate,
	plural,
	relativeTime,
	shortDate,
} from "../../data/format";
import { escapeHtml } from "../../data/html";
import { useRecordTitle } from "../../data/pageTitle";
import { useQueryState } from "../../data/query";
import DetailsTab from "./components/DetailsTab.vue";
import WithdrawDialog from "./components/WithdrawDialog.vue";
import { showError } from "../../data/notify";
import { statusTheme } from "../../data/status";
import type { EmailReply } from "../../data/activity";
import {
	approvalBadge,
	GET_OFFER,
	OFFER_ACTIVITY_CATEGORIES,
	OFFER_TABS,
	offerAction,
	type OfferPage,
	type OfferTab,
} from "./utils/api";

const route = useRoute();
const router = useRouter();
const name = computed(() => String(route.params.name));
const page = useCachedCall<OfferPage>(GET_OFFER, () => ({ name: name.value }));
const tab = useQueryState<OfferTab>("tab", "overview", OFFER_TABS);
watch(
	() => page.data?.can_see_pay === false && tab.value === "letter",
	(hidden) => hidden && (tab.value = "overview")
);
const detailsOpened = ref(false);
watch(tab, (value) => value === "details" && (detailsOpened.value = true), { immediate: true });

const offer = computed(() => page.data?.offer);
const approval = computed(() => page.data?.approval ?? null);
const badge = computed(() => approvalBadge(approval.value));
useRecordTitle(() => offer.value?.applicant_name);

const isDraft = computed(() => offer.value?.docstatus === 0);
const waiting = computed(() => approval.value?.status === OfferApprovalStatus.WAITING);
const approved = computed(() => approval.value?.status === OfferApprovalStatus.APPROVED);
const sentBack = computed(() => approval.value?.status === OfferApprovalStatus.SENT_BACK);

const candidateRoute = computed(() =>
	page.data?.candidate?.can_open
		? { name: "Candidate", params: { name: page.data.candidate.name } }
		: null
);

const facts = computed(() => {
	const o = offer.value;
	if (!o) return [];
	return [
		...(page.data?.can_see_pay
			? [{ label: "CTC", value: formatMoney(o.ctc, o.currency, o.number_format) }]
			: []),
		{ label: "Joining", value: o.date_of_joining ? shortDate(o.date_of_joining) : null },
		{ label: "Valid till", value: o.offer_valid_till ? shortDate(o.offer_valid_till) : null },
		{ label: "Owner", value: page.data?.owner?.full_name ?? o.owner },
		{ label: "Updated", value: relativeTime(o.modified) },
	];
});

const progress = computed(() => {
	const o = offer.value;
	if (!o) return { steps: [], at: 0 };
	const steps = [
		{ label: "Draft", description: `Made by ${page.data?.owner?.full_name ?? o.owner}` },
		...(approval.value
			? [{ label: "Approval", description: `${approval.value.steps.length} steps` }]
			: []),
		{ label: "Ready to send", description: "Submit sends it" },
		{ label: "Sent", description: "Waiting for the candidate" },
		{ label: "Answered", description: "Accepted or rejected" },
	];
	const hasApproval = steps.length === 5;
	let at = 0;
	if (o.docstatus === 1) {
		const answered = [JobOfferStatus.ACCEPTED, JobOfferStatus.REJECTED].includes(
			o.status as typeof JobOfferStatus.ACCEPTED
		);
		at = steps.length - (answered ? 1 : o.status === JobOfferStatus.AWAITING_RESPONSE ? 2 : 3);
	} else if (o.docstatus === 2)
		// Withdrawn: a sent offer reached the last step, a discarded draft stopped before sending.
		at = page.data?.was_sent ? steps.length - 1 : hasApproval && approved.value ? 2 : 1;
	else if (hasApproval && waiting.value) at = 1;
	else if (hasApproval && approved.value) at = 2;
	return { steps, at };
});

type StepState = "done" | "current" | "waiting" | "failed" | "todo";
const STEP_STYLES: Record<StepState, { dot: string; icon: string; label: string }> = {
	done: {
		dot: "bg-surface-green-2 text-ink-green-7",
		icon: "lucide-check",
		label: "text-ink-gray-9",
	},
	current: { dot: "bg-surface-blue-2 text-ink-blue-7", icon: "", label: "text-ink-blue-7" },
	waiting: { dot: "bg-surface-amber-2 text-ink-amber-7", icon: "", label: "text-ink-amber-7" },
	failed: { dot: "bg-surface-red-2 text-ink-red-7", icon: "lucide-x", label: "text-ink-red-7" },
	todo: { dot: "bg-surface-gray-2 text-ink-gray-5", icon: "", label: "text-ink-gray-5" },
};
function stepState(index: number): StepState {
	const { at, steps } = progress.value;
	const status = offer.value?.status;
	const last = index === steps.length - 1;
	if (last && status === JobOfferStatus.ACCEPTED) return "done";
	if (last && (status === JobOfferStatus.REJECTED || status === JobOfferStatus.CANCELLED))
		return "failed";
	if (index < at) return "done";
	if (index > at || offer.value?.docstatus === 2) return "todo";
	if (waiting.value || sentBack.value) return "waiting";
	return "current";
}

const alert = computed(() => {
	const a = approval.value;
	const o = offer.value;
	if (!a || !o || o.docstatus !== 0) return null;
	const asker = a.asked_by?.full_name ?? "Someone";
	if (waiting.value && a.can_decide)
		return {
			title: "Waiting for your approval",
			description: `${asker} sent this ${relativeTime(a.asked_on)}. Approving it ${
				a.step < a.steps.length
					? "passes it to the next step"
					: "lets HR send it to the candidate"
			}.`,
			theme: "amber" as const,
		};
	if (waiting.value) {
		const step = a.steps[a.step - 1];
		return {
			title: `Waiting for ${step?.step_name ?? "approval"}`,
			description: a.is_maker
				? "You made or asked for this offer, so you cannot approve it."
				: `Sent by ${asker} ${relativeTime(a.asked_on)}.`,
			theme: "amber" as const,
		};
	}
	if (sentBack.value) {
		const step = a.steps.find((s) => s.state === "Sent back");
		return {
			title: "Sent back for changes",
			description: step?.note
				? `“${step.note}” Change the offer, then ask for approval again.`
				: "Change the offer, then ask for approval again.",
			theme: "red" as const,
		};
	}
	if (approved.value)
		return {
			title: "Approved, not sent yet",
			description: `Submit it to send it to ${o.applicant_name}. Changing the pay, designation, department or joining date asks for approval again.`,
			theme: "green" as const,
		};
	return null;
});

// The header's actions act on the saved offer: unsaved Details edits come first, as Desk's
// "Save first".
const detailsChanged = ref(false);
function savedFirst(): boolean {
	if (!detailsChanged.value) return true;
	tab.value = "details";
	toast.warning("Save or discard your changes in Details first");
	return false;
}
const working = ref<"" | "request" | "approve" | "submit">("");
async function run(kind: "request" | "approve" | "submit") {
	if (!savedFirst()) return false;
	const methods = {
		request: "request_approval",
		approve: "approve",
		submit: "submit_offer",
	} as const;
	const done = {
		request: "Sent for approval",
		approve: "Offer approved",
		submit: "Offer submitted",
	};
	working.value = kind;
	try {
		return await offerAction(methods[kind], { name: name.value }, done[kind]);
	} finally {
		working.value = "";
	}
}
const sendingBack = ref(false);
const confirmingSubmit = ref(false);
// As Desk: Submit first, then the offer letter is emailed. After a submit, a prompt offers the email, its button waits until the page shows the offer as submitted.
const askToEmail = ref(false);
async function submit() {
	if (!(await run("submit"))) return;
	confirmingSubmit.value = false;
	// Ask once the page shows the offer as sent: Email offer letter needs it.
	await page.reload();
	if (canSend.value) askToEmail.value = true;
}
function emailAfterSubmit() {
	askToEmail.value = false;
	startSend();
}

const settingStatus = ref(false);
async function setStatus(status: string) {
	settingStatus.value = true;
	try {
		await offerAction("set_offer_status", { name: name.value, status }, `Marked ${status}`);
	} finally {
		settingStatus.value = false;
	}
}
const statusOptions = computed(() =>
	(page.data?.statuses ?? []).map((status) => {
		const current = status === offer.value?.status;
		if (current) return { label: status, selected: true, disabled: true };
		if (status === JobOfferStatus.DRAFT)
			return { label: status, disabled: true, description: "A sent offer stays sent" };
		if (status === JobOfferStatus.CANCELLED)
			return page.data?.can_withdraw
				? {
						label: status,
						description: "Withdraw the offer",
						onClick: () => (withdrawing.value = true),
				  }
				: { label: status, disabled: true, description: "Needs cancel permission" };
		const answer = status === JobOfferStatus.ACCEPTED || status === JobOfferStatus.REJECTED;
		return {
			label: status,
			onClick: () =>
				answer
					? ask({
							title: `Mark the offer ${status}?`,
							text: `${offer.value?.applicant_name}'s status changes to ${status} too.`,
							label: `Mark ${status}`,
							theme: status === JobOfferStatus.REJECTED ? "red" : "gray",
							action: () => setStatus(status),
					  })
					: setStatus(status),
		};
	})
);

type Confirm = {
	title: string;
	text: string;
	label: string;
	theme: "red" | "gray";
	action: () => Promise<void>;
};
const confirm = ref<Confirm | null>(null);
const confirmOpen = ref(false);
const confirming = ref(false);
function ask(value: Confirm) {
	confirm.value = value;
	confirmOpen.value = true;
}
async function runConfirm() {
	if (!confirm.value) return;
	confirming.value = true;
	try {
		await confirm.value.action();
		confirmOpen.value = false;
	} finally {
		confirming.value = false;
	}
}
const withdrawing = ref(false);
const withdrawEmail = ref(false);
function afterWithdraw(emailed: boolean) {
	if (emailed && page.data?.can_email && page.data.candidate) withdrawEmail.value = true;
}
const withdrawMessage = computed(() =>
	offer.value
		? `<p>Dear ${escapeHtml(
				offer.value.applicant_name
		  )},</p><p>We are sorry to let you know that we have withdrawn our offer for the position of ${escapeHtml(
				offer.value.designation ?? ""
		  )}. Thank you for your time and interest.</p><p>Regards,</p>`
		: ""
);
const revising = ref(false);
async function revise() {
	revising.value = true;
	try {
		const revision = await call<string>("next_hire.api.offers.revise_offer", {
			name: name.value,
		});
		toast.success(`Revision ${revision} created`);
		refreshAll();
		router.push({ name: "Offer", params: { name: revision } });
	} catch (error) {
		showError(error, "Could not revise the offer");
	} finally {
		revising.value = false;
	}
}

const canSend = computed(() => {
	const data = page.data;
	if (!data?.can_email || !data.candidate || !data.can_see_pay) return false;
	return (
		data.offer.docstatus === 1 &&
		[JobOfferStatus.READY_TO_SEND, JobOfferStatus.AWAITING_RESPONSE].includes(
			data.offer.status as typeof JobOfferStatus.READY_TO_SEND
		)
	);
});
const sendLabel = computed(() =>
	offer.value?.status === JobOfferStatus.AWAITING_RESPONSE
		? "Resend offer letter"
		: "Email offer letter"
);
const letterSubject = computed(() =>
	`Offer of Employment - ${offer.value?.designation ?? ""}`.trim()
);
const letterMessage = computed(() => {
	const o = offer.value;
	if (!o) return "";
	const lines = [
		`Dear ${escapeHtml(o.applicant_name)},`,
		`We are delighted to offer you the position of ${escapeHtml(
			o.designation ?? ""
		)} at ${escapeHtml(
			o.company
		)}. Please find attached your offer letter, which sets out the details of your role and compensation.`,
		o.offer_valid_till
			? `This offer is valid until ${letterDate(
					o.offer_valid_till
			  )}. Please review the letter and confirm your acceptance by then.`
			: "Please review the letter and confirm your acceptance at the earliest.",
		o.date_of_joining
			? `We look forward to welcoming you on ${letterDate(o.date_of_joining)}.`
			: "We look forward to welcoming you to the team.",
		"Regards,",
	];
	return lines.map((line) => `<p>${line}</p>`).join("");
});

function letterDate(value: string): string {
	return parseDate(value).toLocaleDateString(undefined, {
		day: "numeric",
		month: "long",
		year: "numeric",
	});
}
const sending = ref(false);
const replying = ref<EmailReply | null>(null);
const replyOpen = ref(false);
function reply(value: EmailReply) {
	replying.value = value;
	replyOpen.value = true;
}
const activityKey = ref(0);
function afterEmail() {
	page.reload();
	activityKey.value++;
}
function startSend() {
	if (!savedFirst()) return;
	sending.value = true;
}

const moreActions = computed(() => [
	...(page.data?.can_revise
		? [
				{
					label: "Revise offer",
					icon: "lucide-copy-plus",
					onClick: () =>
						ask({
							title: "Revise this offer?",
							text:
								offer.value?.docstatus === 1
									? "The sent offer is cancelled and a new draft opens. The draft needs approval again before it is sent."
									: "A new draft of this offer opens. It needs approval again before it is sent.",
							label: "Revise offer",
							theme: "gray",
							action: revise,
						}),
				},
		  ]
		: []),
	...(page.data?.can_withdraw
		? [
				{
					label: "Withdraw offer",
					icon: "lucide-ban",
					theme: "red" as const,
					onClick: () => (withdrawing.value = true),
				},
		  ]
		: []),
	{
		label: "Open in Desk",
		icon: "lucide-external-link",
		onClick: () => window.open(deskUrl(DocType.JOB_OFFER, name.value), "_blank", "noopener"),
	},
]);

const summaryRows = computed(() => {
	const o = offer.value;
	if (!o) return [];
	return [
		{ label: "Designation", value: o.designation },
		{ label: "Department", value: o.department },
		{ label: "Grade", value: o.grade },
		{ label: "Employment type", value: o.employment_type },
		{ label: "Branch", value: o.branch },
		{ label: "Reports to", value: o.reports_to_name ?? o.reports_to },
		{ label: "Joining date", value: o.date_of_joining && shortDate(o.date_of_joining) },
		{ label: "Offer date", value: o.offer_date && shortDate(o.offer_date) },
		{ label: "Valid till", value: o.offer_valid_till && shortDate(o.offer_valid_till) },
		{ label: "Company", value: o.company },
		{ label: "Job", value: page.data?.job?.job_title },
	];
});

const policyRows = computed(() => {
	const o = offer.value;
	if (!o) return [];
	const days = (value: number | null) => (value ? `${value} days` : null);
	return [
		{ label: "Probation", value: days(o.probation_period_days) },
		{ label: "Notice in probation", value: days(o.notice_period_during_probation) },
		{ label: "Notice period", value: days(o.notice_number_of_days) },
		{ label: "Working hours", value: o.working_hours ? `${o.working_hours} a day` : null },
		{ label: "Salary structure", value: o.salary_structure },
		...o.offer_terms.map((term) => ({ label: term.offer_term, value: term.value })),
	];
});

const candidateRows = computed(() => {
	const c = page.data?.candidate;
	if (!c || !offer.value) return [];
	const interviews =
		c.interviews == null
			? null
			: [
					plural(c.interviews, "round"),
					c.average_rating != null ? `avg ${c.average_rating} / 5` : null,
			  ]
					.filter(Boolean)
					.join(" · ");
	return [
		{ label: "Source", value: c.source },
		{ label: "Current", value: c.current },
		{
			label: "Expected",
			value: formatMoneyRange(
				c.lower_range,
				c.upper_range,
				c.currency,
				offer.value.number_format
			),
		},
		{
			label: "Notice period",
			value: c.notice_period ? plural(c.notice_period, "week") : null,
		},
		...(interviews != null ? [{ label: "Interviews", value: interviews }] : []),
	];
});
const verdict = computed(() => {
	const value = page.data?.candidate?.verdict;
	if (!value) return null;
	const good = VERDICT_POINTS[value as Verdict] >= VERDICT_POINTS.Yes;
	return {
		label: `Hiring team: ${value}`,
		icon: good ? "lucide-thumbs-up" : "lucide-thumbs-down",
		tone: good ? "text-ink-green-7" : "text-ink-red-7",
	};
});
</script>

<template>
	<PageHeader>
		<PageBreadcrumbs
			:items="[
				{ label: 'Offers', route: { name: 'Offers' } },
				{
					label: offer?.applicant_name ?? 'Job offer',
					route: { name: 'Offer', params: { name } },
				},
			]"
		/>
		<div v-if="page.data && offer" class="flex shrink-0 items-center gap-2">
			<template v-if="approval?.can_decide">
				<Button label="Send back" @click="sendingBack = true" />
				<Button
					variant="solid"
					icon-left="lucide-check"
					label="Approve"
					:loading="working === 'approve'"
					@click="run('approve')"
				/>
			</template>
			<Button
				v-else-if="approval?.can_request"
				variant="solid"
				icon-left="lucide-send"
				:label="sentBack ? 'Ask again' : 'Send for approval'"
				:loading="working === 'request'"
				@click="run('request')"
			/>
			<Button
				v-else-if="canSend"
				variant="solid"
				icon-left="lucide-send"
				:label="sendLabel"
				@click="startSend"
			/>
			<Button
				v-else-if="page.data.can_submit"
				variant="solid"
				icon-left="lucide-stamp"
				label="Submit offer"
				@click="savedFirst() && (confirmingSubmit = true)"
			/>
			<Dropdown :options="moreActions" align="end">
				<Button icon="lucide-ellipsis" aria-label="More actions" />
			</Dropdown>
		</div>
	</PageHeader>

	<div v-if="page.pending" class="flex flex-1 items-center justify-center">
		<Spinner class="size-5 text-ink-gray-5" aria-label="Loading the offer" />
	</div>
	<PageMessage
		v-else-if="!page.data || !offer"
		icon="lucide-file-signature"
		title="Could not open this offer"
		:description="page.error?.message ?? 'The offer does not exist, or you cannot see it.'"
	>
		<Button label="Back to Offers" :route="{ name: 'Offers' }" />
	</PageMessage>

	<div v-else class="flex-1 overflow-y-auto">
		<div class="flex w-full flex-col gap-4 px-5 pb-10 pt-5">
			<ChartCard
				class="flex flex-col gap-5"
				:style="{ '--nh-card-bg': 'var(--surface-elevation-2)' }"
			>
				<div class="flex items-start gap-4">
					<UserAvatar
						:label="offer.applicant_name"
						:seed="offer.applicant_email"
						size="3xl"
						class="max-sm:hidden"
					/>
					<div class="flex min-w-0 flex-1 flex-col gap-1">
						<div class="flex flex-wrap items-center gap-2">
							<h1 class="text-2xl font-semibold text-ink-gray-9">
								<RouterLink
									v-if="candidateRoute"
									:to="candidateRoute"
									class="hover:underline"
									>{{ offer.applicant_name }}</RouterLink
								>
								<template v-else>{{ offer.applicant_name }}</template>
							</h1>
							<Dropdown v-if="statusOptions.length" :options="statusOptions">
								<button
									type="button"
									class="rounded-full transition-opacity hover:opacity-80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-outline-gray-4"
									:aria-label="`Status ${offer.status}. Change it`"
									:disabled="settingStatus"
								>
									<Badge
										size="lg"
										:theme="statusTheme(DocType.JOB_OFFER, offer.status)"
										:label="offer.status"
									/>
								</button>
							</Dropdown>
							<Badge
								v-else
								size="lg"
								:theme="statusTheme(DocType.JOB_OFFER, offer.status)"
								:label="offer.status"
							/>
							<Spinner
								v-if="settingStatus"
								class="size-4 text-ink-gray-5"
								aria-label="Saving the status"
							/>
							<Badge
								v-if="badge && isDraft"
								size="lg"
								:theme="badge.theme"
								:label="badge.label"
							/>
						</div>
						<p class="text-sm tabular-nums text-ink-gray-5">
							{{
								[offer.designation, offer.department, offer.name]
									.filter(Boolean)
									.join(" · ")
							}}
							<template v-if="offer.amended_from">
								· Revision of
								<RouterLink
									:to="{ name: 'Offer', params: { name: offer.amended_from } }"
									class="hover:underline"
									>{{ offer.amended_from }}</RouterLink
								>
							</template>
						</p>
						<div class="flex flex-wrap gap-x-8 gap-y-2 pt-2">
							<div v-for="fact in facts" :key="fact.label" class="flex flex-col">
								<span class="text-xs text-ink-gray-5">{{ fact.label }}</span>
								<span
									class="text-base font-medium tabular-nums"
									:class="fact.value ? 'text-ink-gray-9' : 'text-ink-gray-5'"
									>{{ fact.value || "Not set" }}</span
								>
							</div>
						</div>
					</div>
				</div>
				<ol
					class="flex flex-col border-t border-outline-gray-1 pt-4 sm:flex-row sm:flex-wrap sm:items-start sm:gap-y-3"
				>
					<li
						v-for="(step, i) in progress.steps"
						:key="step.label"
						class="relative flex items-start gap-2.5 max-sm:pb-4 max-sm:last:pb-0 sm:min-w-[10rem] sm:flex-1"
					>
						<span
							v-if="i < progress.steps.length - 1"
							class="absolute bottom-0 left-3 top-7 w-px sm:hidden"
							:class="
								stepState(i) === 'done'
									? 'bg-surface-green-3'
									: 'bg-surface-gray-3'
							"
							aria-hidden="true"
						/>
						<span
							class="grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold tabular-nums"
							:class="STEP_STYLES[stepState(i)].dot"
						>
							<span
								v-if="STEP_STYLES[stepState(i)].icon"
								:class="STEP_STYLES[stepState(i)].icon"
								class="size-3.5"
								aria-hidden="true"
							/>
							<template v-else>{{ i + 1 }}</template>
						</span>
						<span class="flex min-w-0 flex-1 flex-col gap-0.5">
							<span class="flex min-h-6 items-center gap-2">
								<span
									class="text-sm font-medium"
									:class="STEP_STYLES[stepState(i)].label"
									>{{ step.label }}</span
								>
								<span
									v-if="i < progress.steps.length - 1"
									class="h-px flex-1 max-sm:hidden"
									:class="
										stepState(i) === 'done'
											? 'bg-surface-green-3'
											: 'bg-surface-gray-3'
									"
									aria-hidden="true"
								/>
							</span>
							<span class="text-xs text-ink-gray-5 sm:truncate">{{
								step.description
							}}</span>
						</span>
					</li>
				</ol>
			</ChartCard>

			<Alert
				v-if="alert"
				:title="alert.title"
				:description="alert.description"
				:theme="alert.theme"
			/>

			<Tabs v-model="tab">
				<TabList class="sticky top-0 z-20 bg-surface-base">
					<TabTrigger value="overview" label="Overview" />
					<TabTrigger value="details" label="Details" />
					<TabTrigger v-if="page.data.can_see_pay" value="letter" label="Offer letter" />
					<TabTrigger value="activity" label="Activity" />
				</TabList>
				<TabPanel value="overview" class="pt-4">
					<div class="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
						<div class="flex flex-col gap-4 lg:col-span-2">
							<div class="grid grid-cols-1 gap-4 md:grid-cols-2">
								<CompensationCard v-if="page.data.can_see_pay" :page="page.data" />
								<SectionCard title="Candidate">
									<template v-if="candidateRoute" #actions>
										<Button
											variant="ghost"
											size="sm"
											icon-right="lucide-arrow-up-right"
											label="Open candidate"
											:route="candidateRoute"
										/>
									</template>
									<FieldRows :rows="candidateRows" />
									<span
										v-if="verdict"
										class="flex items-center gap-1.5 pt-2 text-sm"
										:class="verdict.tone"
									>
										<span
											:class="verdict.icon"
											class="size-3.5"
											aria-hidden="true"
										/>
										{{ verdict.label }}
									</span>
								</SectionCard>
								<SectionCard title="Offer summary">
									<FieldRows :rows="summaryRows" />
								</SectionCard>
								<SectionCard title="Terms">
									<FieldRows :rows="policyRows" />
								</SectionCard>
							</div>
						</div>
						<div class="flex flex-col gap-4">
							<SectionCard v-if="page.data.can_see_pay" title="Offer letter">
								<template #actions>
									<Button
										variant="ghost"
										size="sm"
										icon-left="lucide-maximize-2"
										label="Open letter"
										@click="tab = 'letter'"
									/>
								</template>
								<LetterPreview :offer="name" compact @open="tab = 'letter'" />
							</SectionCard>
							<ApprovalCard v-if="approval" :approval="approval" />
						</div>
					</div>
				</TabPanel>
				<TabPanel v-if="page.data.can_see_pay" value="letter" class="pt-4">
					<SectionCard title="Offer letter">
						<template v-if="canSend" #actions>
							<Button
								variant="subtle"
								icon-left="lucide-send"
								:label="sendLabel"
								@click="startSend"
							/>
						</template>
						<LetterPreview :offer="name" />
					</SectionCard>
				</TabPanel>
				<TabPanel value="activity" class="pt-4">
					<ActivityFeed
						:doctype="DocType.JOB_OFFER"
						:name="name"
						method="next_hire.api.offers.get_activity"
						:subject-name="offer.applicant_name"
						:categories="OFFER_ACTIVITY_CATEGORIES"
						empty-description="Approval, notes and emails show here."
						:refresh-key="activityKey"
						:can-reply="Boolean(page.data?.candidate)"
						@reply="reply"
					/>
				</TabPanel>
				<div v-if="detailsOpened" v-show="tab === 'details'" class="pt-4">
					<DetailsTab
						:name="name"
						@changed="(value: boolean) => (detailsChanged = value)"
					/>
				</div>
			</Tabs>
		</div>
	</div>

	<EmailDialog
		v-if="canSend && page.data?.candidate && offer"
		v-model:open="sending"
		:applicant="page.data.candidate.name"
		:applicant-name="offer.applicant_name"
		:email="offer.applicant_email"
		:default-subject="letterSubject"
		:default-message="letterMessage"
		:reference="{ doctype: DocType.JOB_OFFER, name }"
		:attachment="{ printFormat: page.data.letter.print_format, label: 'Offer letter (PDF)' }"
		:title="`${sendLabel} to ${offer.applicant_name}`"
		@sent="afterEmail"
	/>
	<EmailDialog
		v-if="page.data?.candidate && offer"
		v-model:open="replyOpen"
		:applicant="page.data.candidate.name"
		:applicant-name="offer.applicant_name"
		:email="offer.applicant_email"
		:reply="replying"
		:reference="{ doctype: DocType.JOB_OFFER, name }"
		@sent="afterEmail"
	/>
	<SendBackDialog
		v-model:open="sendingBack"
		:offer="name"
		:to="approval?.asked_by?.full_name ?? null"
	/>
	<Dialog
		v-model:open="confirmingSubmit"
		title="Submit this offer?"
		size="sm"
		:dismissible="working !== 'submit'"
	>
		<p class="text-p-base text-ink-gray-7">
			A submitted offer is the real offer to {{ offer?.applicant_name }}. Its terms cannot be
			changed after this, a change needs a revision.
		</p>
		<template #actions>
			<div class="flex justify-end gap-2">
				<Button
					label="Cancel"
					:disabled="working === 'submit'"
					@click="confirmingSubmit = false"
				/>
				<Button
					variant="solid"
					label="Submit offer"
					:loading="working === 'submit'"
					@click="submit"
				/>
			</div>
		</template>
	</Dialog>
	<Dialog v-model:open="askToEmail" title="Offer submitted" size="sm">
		<p class="text-p-base text-ink-gray-7">
			Email the offer letter to {{ offer?.applicant_name }} now? You can also send it later
			with Email offer letter.
		</p>
		<template #actions>
			<div class="flex justify-end gap-2">
				<Button label="Not now" @click="askToEmail = false" />
				<Button
					variant="solid"
					icon-left="lucide-send"
					label="Email offer letter"
					:loading="!canSend"
					@click="emailAfterSubmit"
				/>
			</div>
		</template>
	</Dialog>
	<WithdrawDialog
		v-if="page.data?.can_withdraw"
		v-model:open="withdrawing"
		:offer="name"
		@done="afterWithdraw"
	/>
	<EmailDialog
		v-if="page.data?.candidate && offer"
		v-model:open="withdrawEmail"
		:applicant="page.data.candidate.name"
		:applicant-name="offer.applicant_name"
		:email="offer.applicant_email"
		:default-subject="`Update on your offer - ${offer.designation ?? ''}`"
		:default-message="withdrawMessage"
		:reference="{ doctype: DocType.JOB_OFFER, name }"
		:title="`Email ${offer.applicant_name}`"
		@sent="afterEmail"
	/>
	<Dialog
		v-model:open="confirmOpen"
		:title="confirm?.title ?? ''"
		size="sm"
		:dismissible="!confirming"
	>
		<p class="text-p-base text-ink-gray-7">{{ confirm?.text }}</p>
		<template #actions>
			<div class="flex justify-end gap-2">
				<Button label="Cancel" :disabled="confirming" @click="confirmOpen = false" />
				<Button
					variant="solid"
					:theme="confirm?.theme ?? 'gray'"
					:label="confirm?.label ?? 'Confirm'"
					:loading="confirming"
					@click="runConfirm"
				/>
			</div>
		</template>
	</Dialog>
</template>
