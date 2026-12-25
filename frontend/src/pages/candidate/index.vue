<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
	Button,
	Dialog,
	Dropdown,
	PageHeader,
	Spinner,
	TabList,
	TabPanel,
	Tabs,
	TabTrigger,
	toast,
	Tooltip,
} from "frappe-ui";
import PageBreadcrumbs from "../../components/PageBreadcrumbs.vue";
import PageMessage from "../../components/PageMessage.vue";
import RefreshButton from "../../components/RefreshButton.vue";
import ProfilePanel from "./components/ProfilePanel.vue";
import CandidateJourney from "./components/CandidateJourney.vue";
import OverviewTab from "./components/OverviewTab.vue";
import DocumentsTab from "./components/DocumentsTab.vue";
import InterviewTab from "./components/InterviewTab.vue";
import EvaluationTab from "./components/EvaluationTab.vue";
import ActivityFeed from "../../components/activity/ActivityFeed.vue";
import AssignmentCard from "./components/AssignmentCard.vue";
import EvaluationDialog from "./components/evaluation/EvaluationDialog.vue";
import EmailDialog from "../../components/EmailDialog.vue";
import RejectDialog from "../../components/candidates/RejectDialog.vue";
import DeleteDialog from "../../components/DeleteDialog.vue";
import { DocType, JobApplicantStatus } from "../../constants";
import { setApplicantStage, setApplicantStatus } from "../../data/applicant";
import { canDelete, canRead, canWrite } from "../../data/boot";
import {
	CANDIDATE_DELETE_NOTE,
	candidateRoute,
	forgetCandidateLists,
	listOrigin,
	recallList,
	rememberList,
} from "../../data/candidates";
import { useListNeighbors, type Neighbor } from "./utils/neighbors";
import { waitForResume } from "./utils/resumeRead";
import { scheduleRoute } from "../../data/interviews";
import { copyText } from "../../data/clipboard";
import { showError } from "../../data/notify";
import { getCall, refreshAll } from "../../data/call";
import { isNarrow, isPhone } from "../../data/screen";
import { deskUrl } from "../../data/desk";
import OfferFormDialog from "../../components/offers/OfferFormDialog.vue";
import { jobRoute } from "../../data/jobs";
import { useQueryState } from "../../data/query";
import { useRecordTitle } from "../../data/pageTitle";
import {
	ACTIVITY_CATEGORIES,
	CANDIDATE_TABS,
	GET_OFFER_DEFAULTS,
	useCandidateCall,
	type Candidate,
	type CandidateTab,
	type EmailReply,
	type Interviews,
} from "./utils/api";

const route = useRoute();
const router = useRouter();
const name = computed(() => String(route.params.name));

const candidate = useCandidateCall<Candidate>("get_candidate", () => ({ name: name.value }));
watch(
	() => (candidate.data?.reading ? candidate.data.name : null),
	(reading) => reading && waitForResume(reading),
	{ immediate: true }
);
const interviews = useCandidateCall<Interviews>("get_interviews", () => ({ name: name.value }));
const tabQuery = useQueryState<CandidateTab>("tab", "overview", CANDIDATE_TABS);

const tab = computed({
	get: () => (tabQuery.value === "profile" && !isNarrow.value ? "overview" : tabQuery.value),
	set: (value: CandidateTab) => (tabQuery.value = value),
});
watch(
	() => tabQuery.value === "profile" && !isNarrow.value,
	(wide) => wide && (tabQuery.value = "overview"),
	{ immediate: true }
);

watch(
	[tab, () => Boolean(candidate.data)],
	() =>
		document
			.querySelector('[data-candidate-tabs] [role="tab"][data-state="active"]')
			?.scrollIntoView({ block: "nearest", inline: "nearest" }),
	{ flush: "post", immediate: true }
);
if (route.query.tab === "email") {
	router.replace({ query: { ...route.query, tab: "activity", activity: "emails" } });
}
useRecordTitle(() => candidate.data?.applicant_name);

// Bumped after a note, an email, a status or a stage change, so the activity reloads.
const activityKey = ref(0);
// Bumped by Refresh: the open tab mounts again and reloads quietly (its cached rows stay).
const tabsKey = ref(0);

// Previous and Next: the candidates around this one in the list it was opened from, with that list's filters and sort (`?list=`, a short key to the list kept in this browser, and `?i=`, set by the Candidates list and board). Without them, or when this browser does not know the key, the buttons are hidden.
const list = computed<Record<string, unknown> | null>(() => {
	const value = route.query.list;
	return typeof value === "string" ? recallList(value) : null;
});
// Keep the URL clean: a key this browser does not know is dropped with `?i=`, and an older
// link's JSON list becomes its short key. Replace, so Back does not return to it.
watch(
	() => route.query.list,
	(value) => {
		if (typeof value !== "string") return;
		const known = list.value;
		if (known && !value.startsWith("{")) return;
		const query = { ...route.query };
		if (known) {
			query.list = rememberList(known);
		} else {
			delete query.list;
			delete query.i;
		}
		router.replace({ query });
	},
	{ immediate: true }
);
const neighbors = useListNeighbors(
	list,
	computed(() => Number(route.query.i) || 0),
	name
);
/** Open a neighbor on the same tab, keeping the list. */
function step(to: Neighbor | null | undefined) {
	if (!to || !list.value) return;
	const target = candidateRoute(to.name, { params: list.value, index: to.index });
	const tabQuery = route.query.tab ? { tab: route.query.tab } : {};
	router.push({ ...target, query: { ...target.query, ...tabQuery } });
}

function refresh() {
	tabsKey.value++;
	activityKey.value++;
	return Promise.all([candidate.reload(), interviews.reload()]);
}
// The Evaluate modal. `?evaluate=<interview>` (the scorecard link) opens it once and
// leaves the URL, as the Setup pages' `open` does.
const evaluateOpen = ref(false);
const evaluating = ref<string | null>(null);
const justEvaluated = ref(false);
function evaluate(interview: string) {
	evaluating.value = interview;
	evaluateOpen.value = true;
}
watch(
	() => route.query.evaluate,
	(value) => {
		if (!value) return;
		evaluate(String(value));
		const query = { ...route.query };
		delete query.evaluate;
		router.replace({ query });
	},
	{ immediate: true }
);
function evaluated() {
	justEvaluated.value = true;
	interviews.reload();
	activityKey.value++;
}

const emailOpen = ref(false);
// A reply from Activity: the email it answers, and whether it goes to all.
const emailReply = ref<EmailReply | null>(null);
function compose(reply: EmailReply | null = null) {
	emailReply.value = reply;
	emailOpen.value = true;
}
const savingStatus = ref<string | null>(null);

// Create job offer, in the header, once the candidate is on the job's last stage and
// has no open offer: the new Job Offer opens in the record dialog with the candidate
// filled in. The server refuses, naming the offer, when one is open already. An open
const atLastStage = computed(() => {
	const data = candidate.data;
	return Boolean(data?.stages.length) && data?.stages.at(-1)?.stage === data?.stage;
});
const isClosed = computed(() =>
	[JobApplicantStatus.REJECTED, JobApplicantStatus.ACCEPTED].includes(
		candidate.data?.status as typeof JobApplicantStatus.REJECTED
	)
);
const canCreateOffer = computed(
	() =>
		Boolean(candidate.data?.can_create_offer) &&
		atLastStage.value &&
		!isClosed.value &&
		!candidate.data?.offer
);
function viewOffer() {
	const offer = candidate.data?.offer;
	if (offer) router.push({ name: "Offer", params: { name: offer.name } });
}
const openingOffer = ref(false);

const offerFormOpen = ref(false);
const offerDefaults = ref<Record<string, unknown> | null>(null);
function offerCreated(offer: string) {
	router.push({ name: "Offer", params: { name: offer } });
}
async function createOffer() {
	const applicant = name.value;
	openingOffer.value = true;
	try {
		const defaults = await getCall<Record<string, unknown>>(GET_OFFER_DEFAULTS, {
			name: applicant,
		});
		if (name.value !== applicant) return;
		offerDefaults.value = defaults;
		offerFormOpen.value = true;
	} catch (error) {
		showError(error, "Could not start the job offer");
	} finally {
		openingOffer.value = false;
	}
}

const rejectOpen = ref(false);
const reopening = ref<string | null>(null);
const reopenOpen = ref(false);
const reopenActions = computed(() => [
	{
		label: "Change status",
		variant: "solid" as const,
		onClick: ({ close }: { close: () => void }) => {
			close();
			if (reopening.value) changeStatus(reopening.value, true);
		},
	},
]);

async function changeStatus(status: string, confirmed = false) {
	if (status === JobApplicantStatus.REJECTED) {
		rejectOpen.value = true;
		return;
	}
	const data = candidate.data;
	if (!confirmed && data?.status === JobApplicantStatus.REJECTED && data.rejection_reason) {
		reopening.value = status;
		reopenOpen.value = true;
		return;
	}
	savingStatus.value = status;
	try {
		if (await setApplicantStatus(name.value, status)) {
			candidate.reload();
			activityKey.value++;
		}
	} finally {
		savingStatus.value = null;
	}
}

// The move waiting for the answer to "Send the stage emails?".
const pendingStage = ref<string | null>(null);
const stageDialogOpen = ref(false);

/** Ask about the stage emails first, when Next Hire Settings say so and the stage has email.
 * The job's first stage always sends, so it never asks. */
function requestStage(stage: string) {
	const data = candidate.data;
	const stages = data?.stages ?? [];
	const row = stages.find((item) => item.stage === stage);
	if (data?.ask_stage_emails && row?.has_email && stages[0]?.stage !== stage) {
		pendingStage.value = stage;
		stageDialogOpen.value = true;
		return;
	}
	changeStage(stage);
}

const stageDialogActions = computed(() => [
	{
		label: "Move and send emails",
		variant: "solid" as const,
		onClick: ({ close }: { close: () => void }) => {
			close();
			if (pendingStage.value) changeStage(pendingStage.value, true);
		},
	},
	{
		label: "Move without emails",
		onClick: ({ close }: { close: () => void }) => {
			close();
			if (pendingStage.value) changeStage(pendingStage.value, false);
		},
	},
]);

async function changeStage(stage: string, sendEmails?: boolean) {
	savingStatus.value = stage;
	try {
		if (await setApplicantStage(name.value, stage, sendEmails)) {
			candidate.reload();
			// The stage may have created an Interview.
			interviews.reload();
			activityKey.value++;
		}
	} finally {
		savingStatus.value = null;
	}
}

// Opened from a list: the breadcrumb goes back to that page as it was (its filters,
// page size and loaded rows), the Candidates list or the job's Candidates tab.
const origin = computed(() => {
	const key = route.query.list;
	const path = typeof key === "string" ? listOrigin(key) : undefined;
	return path ? { path, to: router.resolve(path) } : null;
});
const breadcrumbs = computed(() => {
	const data = candidate.data;
	const back = origin.value;
	const fromJob =
		back?.to.name === "Job" && back.to.params.name === data?.job?.name ? back.path : null;
	const items: { label: string; route: string | object }[] =
		data?.job && back?.to.name !== "Candidates" && canRead(DocType.JOB_OPENING)
			? [
					{ label: "Jobs", route: { name: "Jobs" } },
					{ label: data.job.title, route: fromJob ?? jobRoute(data.job.name) },
			  ]
			: [
					{
						label: "Candidates",
						route: back?.to.name === "Candidates" ? back.path : { name: "Candidates" },
					},
			  ];
	items.push({
		label: data?.applicant_name ?? name.value,
		route: { name: "Candidate", params: { name: name.value } },
	});
	return items;
});

const canSchedule = computed(
	() => canWrite(DocType.INTERVIEW) && Boolean(candidate.data?.can_write)
);
const scheduleTo = computed(() => scheduleRoute(name.value));
async function copyProfileLink() {
	// The profile itself, without the open tab.
	const url = new URL(router.resolve(route.path).href, window.location.origin);
	if (await copyText(url.toString())) toast.success("Profile link copied");
	else showError(`Could not copy. The link is ${url}`, "Could not copy");
}

/** The resume file downloads; a resume link (another site) opens in a new tab. */
function downloadResume() {
	const data = candidate.data;
	const file = data?.resume_attachment;
	const link = document.createElement("a");
	link.href = file || data?.resume_link || "";
	if (file) link.download = file.split("/").pop() || "resume";
	else link.target = "_blank";
	link.rel = "noopener";
	link.click();
}

const canDeleteCandidate = canDelete(DocType.JOB_APPLICANT);
const deleteOpen = ref(false);
async function deleted() {
	forgetCandidateLists();
	// Leave first, or the refresh asks for the deleted candidate.
	await router.push({ name: "Candidates" });
	refreshAll();
}

const headerActions = computed(() => {
	if (!isNarrow.value || !candidate.data) return [];
	return [
		{ label: "Refresh", icon: "lucide-refresh-ccw", onClick: refreshFromMenu },
		...(candidate.data.can_email && candidate.data.email_id
			? [{ label: "Send email", icon: "lucide-mail", onClick: () => compose() }]
			: []),
		...(canSchedule.value
			? [
					{
						label: "Schedule interview",
						icon: "lucide-calendar-plus",
						onClick: () => router.push(scheduleTo.value),
					},
			  ]
			: []),
		...(!canCreateOffer.value && candidate.data.offer
			? [{ label: "View job offer", icon: "lucide-file-signature", onClick: viewOffer }]
			: []),
	];
});

let refreshing = false;
async function refreshFromMenu() {
	if (refreshing) return;
	refreshing = true;
	try {
		await refresh();
	} catch (error) {
		showError(error, "Could not refresh");
	} finally {
		refreshing = false;
	}
}

const moreActions = computed(() => [
	...headerActions.value,
	{ label: "Copy profile link", icon: "lucide-copy", onClick: copyProfileLink },
	...(candidate.data?.resume_attachment || candidate.data?.resume_link
		? [{ label: "Download resume", icon: "lucide-download", onClick: downloadResume }]
		: []),
	{
		label: "Open in Desk",
		icon: "lucide-external-link",
		onClick: () => window.open(deskUrl(DocType.JOB_APPLICANT, name.value), "_blank"),
	},
	...(canDeleteCandidate
		? [
				{
					label: "Delete candidate",
					icon: "lucide-trash-2",
					theme: "red" as const,
					onClick: () => (deleteOpen.value = true),
				},
		  ]
		: []),
]);

const interviewCount = computed(() => interviews.data?.interviews?.length ?? null);
</script>

<template>
	<PageHeader>
		<PageBreadcrumbs v-if="candidate.data || candidate.error" :items="breadcrumbs" />
		<span
			v-else
			class="h-4 w-56 rounded-1 bg-surface-gray-2 motion-safe:animate-pulse"
			aria-hidden="true"
		/>
		<div class="flex shrink-0 items-center gap-2">
			<div v-if="list" class="flex items-center gap-1">
				<Button
					v-if="neighbors.moreBefore.value && isNarrow"
					icon="lucide-chevrons-left"
					aria-label="Load previous 20"
					:loading="neighbors.loading.value"
					@click="neighbors.loadPrevious()"
				/>
				<Button
					v-else-if="neighbors.moreBefore.value"
					icon-left="lucide-chevron-left"
					label="Load previous 20"
					:loading="neighbors.loading.value"
					@click="neighbors.loadPrevious()"
				/>
				<Tooltip
					v-else
					:text="
						neighbors.previous.value
							? `Previous: ${neighbors.previous.value.applicant_name}`
							: 'First candidate of the list'
					"
				>
					<Button
						icon="lucide-chevron-left"
						aria-label="Previous candidate"
						:loading="neighbors.loading.value && !neighbors.previous.value"
						:disabled="!neighbors.previous.value"
						@click="step(neighbors.previous.value)"
					/>
				</Tooltip>
				<Button
					v-if="neighbors.moreAfter.value && isNarrow"
					icon="lucide-chevrons-right"
					aria-label="Load next 20"
					:loading="neighbors.loading.value"
					@click="neighbors.loadNext()"
				/>
				<Button
					v-else-if="neighbors.moreAfter.value"
					icon-right="lucide-chevron-right"
					label="Load next 20"
					:loading="neighbors.loading.value"
					@click="neighbors.loadNext()"
				/>
				<Tooltip
					v-else
					:text="
						neighbors.next.value
							? `Next: ${neighbors.next.value.applicant_name}`
							: 'Last candidate of the list'
					"
				>
					<Button
						icon="lucide-chevron-right"
						aria-label="Next candidate"
						:loading="neighbors.loading.value && !neighbors.next.value"
						:disabled="!neighbors.next.value"
						@click="step(neighbors.next.value)"
					/>
				</Tooltip>
			</div>
			<RefreshButton v-if="!isNarrow" :refresh="refresh" />
			<Button
				v-if="!isNarrow && candidate.data?.can_email && candidate.data.email_id"
				icon-left="lucide-mail"
				label="Send email"
				@click="compose()"
			/>
			<Button
				v-if="!isNarrow && canSchedule"
				icon-left="lucide-calendar-plus"
				label="Schedule interview"
				:route="scheduleTo"
			/>
			<Button
				v-if="canCreateOffer && isPhone"
				variant="solid"
				icon="lucide-file-signature"
				aria-label="Create job offer"
				:loading="openingOffer"
				@click="createOffer"
			/>
			<Button
				v-else-if="canCreateOffer"
				variant="solid"
				icon-left="lucide-file-signature"
				label="Create job offer"
				:loading="openingOffer"
				@click="createOffer"
			/>
			<Button
				v-else-if="!isNarrow && candidate.data?.offer"
				icon-left="lucide-file-signature"
				icon-right="lucide-external-link"
				label="View job offer"
				@click="viewOffer"
			/>
			<Dropdown v-if="candidate.data" :options="moreActions" align="end">
				<Button icon="lucide-ellipsis" aria-label="More actions" />
			</Dropdown>
		</div>
	</PageHeader>

	<div v-if="candidate.pending" class="flex flex-1 items-center justify-center">
		<Spinner class="size-5 text-ink-gray-5" aria-label="Loading the candidate" />
	</div>
	<PageMessage
		v-else-if="!candidate.data"
		icon="lucide-user-round"
		title="Could not open this candidate"
		:description="
			candidate.error?.message ?? 'The candidate does not exist, or you cannot see them.'
		"
	>
		<Button label="Back to Candidates" :route="{ name: 'Candidates' }" />
	</PageMessage>

	<div
		v-else
		class="flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden lg:flex-row lg:overflow-hidden"
	>
		<aside
			class="shrink-0 border-outline-gray-1 max-lg:border-b lg:w-[21.875rem] lg:overflow-y-auto lg:border-r"
		>
			<ProfilePanel
				:part="isNarrow ? 'summary' : 'all'"
				:candidate="candidate.data"
				:interviews="interviews.data?.interviews ?? null"
				:saving="savingStatus"
				@status="changeStatus"
				@stage="requestStage"
				@saved="
					candidate.reload();
					activityKey++;
				"
			/>
		</aside>

		<div class="flex min-w-0 flex-1 flex-col lg:overflow-y-auto lg:overflow-x-hidden">
			<Tabs v-model="tab" class="flex flex-col">
				<div class="bg-surface-base max-lg:contents lg:sticky lg:top-0 lg:z-10">
					<CandidateJourney
						:journey="candidate.data.journey"
						:applied="candidate.data.creation"
						class="border-b border-outline-gray-1"
					/>
					<div
						data-candidate-tabs
						class="overflow-x-auto bg-surface-base max-lg:sticky max-lg:top-0 max-lg:z-10"
					>
						<TabList
							class="min-w-max border-b border-outline-gray-1 px-5 max-sm:gap-4 max-sm:px-4"
						>
							<TabTrigger v-if="isNarrow" value="profile" label="Profile" />
							<TabTrigger value="overview" label="Overview" />
							<TabTrigger value="documents" label="Documents" />
							<TabTrigger value="interview" label="Interview">
								<template v-if="interviewCount" #suffix>
									<span class="text-xs tabular-nums text-ink-gray-5">{{
										interviewCount
									}}</span>
								</template>
							</TabTrigger>
							<TabTrigger value="evaluation" label="Evaluation" />
							<TabTrigger value="assignment" label="Assignment" />
							<TabTrigger value="activity" label="Activity" />
						</TabList>
					</div>
				</div>

				<div :key="tabsKey" class="px-5 pb-12 pt-5 max-sm:px-4">
					<TabPanel v-if="isNarrow" value="profile">
						<ProfilePanel
							part="fields"
							class="!p-0"
							:candidate="candidate.data"
							:interviews="interviews.data?.interviews ?? null"
							:saving="savingStatus"
							@saved="
								candidate.reload();
								activityKey++;
							"
						/>
					</TabPanel>
					<TabPanel value="overview">
						<OverviewTab :candidate="candidate.data" :interviews="interviews.data" />
					</TabPanel>
					<TabPanel value="documents">
						<DocumentsTab :name="name" />
					</TabPanel>
					<TabPanel value="interview">
						<InterviewTab
							:name="name"
							:candidate-name="candidate.data.applicant_name"
							:interviews="interviews.data"
							:loading="interviews.pending"
							:can-schedule="canSchedule"
							@evaluate="evaluate"
						/>
					</TabPanel>
					<TabPanel value="evaluation">
						<EvaluationTab
							:name="name"
							:candidate-name="candidate.data.applicant_name"
							:interviews="interviews.data"
							:loading="interviews.pending"
							:submitted="justEvaluated"
							@evaluate="evaluate"
							@dismiss="justEvaluated = false"
						/>
					</TabPanel>
					<TabPanel value="assignment">
						<AssignmentCard :candidate="candidate.data" />
					</TabPanel>
					<TabPanel value="activity">
						<ActivityFeed
							:doctype="DocType.JOB_APPLICANT"
							:name="name"
							method="next_hire.api.candidate.get_activity"
							:subject-name="candidate.data.applicant_name"
							:categories="ACTIVITY_CATEGORIES"
							empty-description="Notes, emails and interviews show here."
							:refresh-key="activityKey"
							@reply="compose"
						/>
					</TabPanel>
				</div>
			</Tabs>
		</div>
	</div>

	<Dialog
		v-model:open="stageDialogOpen"
		title="Send the stage emails?"
		:message="`${pendingStage} has email templates. Moving ${
			candidate.data?.applicant_name ?? 'the candidate'
		} there can email them and the stage team.`"
		:actions="stageDialogActions"
	/>

	<Dialog
		v-model:open="reopenOpen"
		:title="`Change status to ${reopening}?`"
		:message="`This removes the rejection reason (${candidate.data?.rejection_reason}).`"
		:actions="reopenActions"
	/>

	<EmailDialog
		v-if="candidate.data?.email_id"
		v-model:open="emailOpen"
		:applicant="candidate.data.name"
		:applicant-name="candidate.data.applicant_name"
		:email="candidate.data.email_id"
		:default-subject="
			candidate.data.job ? `Your application for ${candidate.data.job.title}` : ''
		"
		:reply="emailReply"
		@sent="activityKey++"
	/>
	<EvaluationDialog v-model:open="evaluateOpen" :interview="evaluating" @submitted="evaluated" />
	<RejectDialog
		v-if="candidate.data"
		v-model:open="rejectOpen"
		:names="[candidate.data.name]"
		:applicant-name="candidate.data.applicant_name"
		:context="[candidate.data.job?.title, candidate.data.stage].filter(Boolean).join(' · ')"
		@done="
			() => {
				candidate.reload();
				interviews.reload();
				activityKey++;
			}
		"
	/>
	<DeleteDialog
		v-if="canDeleteCandidate && candidate.data"
		v-model:open="deleteOpen"
		:doctype="DocType.JOB_APPLICANT"
		:names="[name]"
		noun="candidate"
		:label="candidate.data.applicant_name"
		:description="CANDIDATE_DELETE_NOTE"
		@deleted="deleted"
	/>
	<OfferFormDialog
		v-if="offerDefaults"
		v-model:open="offerFormOpen"
		:name="null"
		:defaults="offerDefaults"
		@saved="offerCreated"
	/>
</template>
