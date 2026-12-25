<script setup lang="ts">
import {
	JOB_DELETE_NOTE,
	canMove,
	placeLabel,
	setJobsState,
	type JobDates,
} from "../../data/jobs";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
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
	toast,
} from "frappe-ui";
import PageBreadcrumbs from "../../components/PageBreadcrumbs.vue";
import PageMessage from "../../components/PageMessage.vue";
import DeleteDialog from "../../components/DeleteDialog.vue";
import JobSummary from "./components/JobSummary.vue";
import CandidatesTab from "./components/CandidatesTab.vue";
import PlanTab from "./components/PlanTab.vue";
import PostingTab from "./components/PostingTab.vue";
import ActivityTab from "./components/ActivityTab.vue";
import ApprovalBanner from "./components/ApprovalBanner.vue";
import ReviewBanner from "./components/ReviewBanner.vue";
import AddCandidateMenu from "../../components/candidates/add/AddCandidateMenu.vue";
import JobTypeBadge from "../../components/jobs/JobTypeBadge.vue";
import { DocType, JobState, type JobStateName } from "../../constants";
import { canCreate, canDelete, canWrite } from "../../data/boot";
import { copyText } from "../../data/clipboard";
import { showError } from "../../data/notify";
import { refreshAll, useCachedCall } from "../../data/call";
import { deskUrl } from "../../data/desk";
import { isNarrow, isPhone } from "../../data/screen";
import { useJobFormDialog, type JobFormTab } from "../../data/jobForm";
import { shortDate } from "../../data/format";
import { useQueryState } from "../../data/query";
import { useRecordTitle } from "../../data/pageTitle";
import { JOB_PRIORITIES, JOB_STATES } from "../../data/status";
import { JOB_TABS, type Job, type JobTab } from "./utils/api";

const PANEL = "hidden min-h-0 flex-1 flex-col data-[state=active]:flex max-sm:flex-none";

const route = useRoute();
const router = useRouter();
const name = computed(() => String(route.params.name));

const job = useCachedCall<Job>("next_hire.api.jobs.get_job", () => ({ name: name.value }));
const jobName = computed(() => job.data?.name ?? name.value);
const queryTab = useQueryState<JobTab>("tab", "candidates", JOB_TABS);

const tab = computed<JobTab>({
	get: () =>
		queryTab.value === "activity" && job.data && !job.data.can_write
			? "candidates"
			: queryTab.value,
	set: (value) => (queryTab.value = value),
});

const canEdit = canWrite(DocType.JOB_OPENING);
const {
	open: editing,
	loaded: editLoaded,
	tab: editTab,
	component: JobFormDialog,
	show: edit,
} = useJobFormDialog();
const EDIT_TABS: Record<string, JobFormTab> = {
	details: "details",
	description: "description",
	stages: "stages",
	application: "application",
	"application form": "application",
	assignment: "assignment",
};
function tabFromQuery(value: unknown): JobFormTab {
	const key = String(value ?? "")
		.trim()
		.toLowerCase()
		.replace(/[\s_-]+/g, " ");
	return EDIT_TABS[key] ?? "details";
}
watch(
	() => route.query.edit,
	(value) => {
		if (value == null || !canEdit) return;
		edit(tabFromQuery(value));
		const query = { ...route.query };
		delete query.edit;
		router.replace({ query });
	},
	{ immediate: true }
);
const canAddCandidate = canCreate(DocType.JOB_APPLICANT);

function moveTo(newName: string) {
	if (newName !== name.value)
		router.replace({ name: "Job", params: { name: newName }, query: route.query });
}

const RENAME_CHECK_DELAYS_MS = [2000, 5000, 10000];
let renameChecks: number[] = [];
function stopRenameChecks() {
	renameChecks.forEach((timer) => window.clearTimeout(timer));
	renameChecks = [];
}

function saved(savedName: string) {
	moveTo(savedName);
	refreshAll();
	stopRenameChecks();
	if (savedName !== name.value) return;
	renameChecks = RENAME_CHECK_DELAYS_MS.map((delay) =>
		window.setTimeout(() => {
			if (name.value === savedName) job.reload();
		}, delay)
	);
}

watch(
	() => job.data?.name,
	(newName) => newName && moveTo(newName)
);
watch(name, stopRenameChecks);
onBeforeUnmount(stopRenameChecks);

const title = computed(() => job.data?.title ?? jobName.value);
useRecordTitle(() => job.data?.title);
const meta = computed(() => {
	const data = job.data;
	if (!data) return [];
	return [
		{ icon: "lucide-building-2", text: data.department },
		{ icon: "lucide-map-pin", text: placeLabel(data.location, data.work_mode) },
		{ icon: "lucide-clock", text: data.employment_type },
	].filter((item) => item.text);
});
const opened = computed(() => {
	const data = job.data;
	if (!data) return null;
	if (data.state === JobState.DRAFT || data.state === JobState.APPROVED)
		return { date: `Created ${shortDate(data.posted_on)}`, days: "Not open yet" };
	if (data.approval?.rejected)
		return { date: `Created ${shortDate(data.posted_on)}`, days: "Rejected, never opened" };
	if (!data.opened_on)
		return { date: `Created ${shortDate(data.posted_on)}`, days: "Never opened" };
	const days = `${data.days_open} ${data.days_open === 1 ? "day" : "days"} open`;
	return { date: `Opened ${shortDate(data.opened_on)}`, days };
});

const candidatesRoute = computed(() => ({ name: "Candidates", query: { job: jobName.value } }));

const careers = computed(() => (job.data?.state === JobState.OPEN ? job.data.careers : null));

async function copyReferralLink() {
	const data = careers.value;
	if (!data?.referral_parameter) return;
	if (!data.employee) {
		showError(
			"You have no active Employee record, so the careers site cannot credit a referral to you. Ask HR to link your user to your Employee record.",
			"No referral link"
		);
		return;
	}
	const url = new URL(data.url);
	url.searchParams.set(data.referral_parameter, data.employee);
	if (await copyText(url.toString())) toast.success("Your referral link is copied");
	else showError(`Could not copy. The link is ${url}`, "Could not copy");
}
const approvalOn = computed(() => Boolean(job.data?.approval?.enabled));
const canMoveTo = (to: JobStateName) =>
	canEdit &&
	Boolean(job.data) &&
	canMove(job.data?.state ?? JobState.OPEN, to, approvalOn.value);
const canOpen = computed(() => canMoveTo(JobState.OPEN));
const canClose = computed(() => canMoveTo(JobState.CLOSED));
const openable = computed(() => canOpen.value && !approvalOn.value);

// Close or reopen the job, with Undo, as the bulk action on Jobs. Closing asks first.
const changingState = ref(false);
const confirmingClose = ref(false);
async function setState(state: JobStateName, undo = false, restore?: JobDates) {
	changingState.value = true;
	const opening = openable.value;
	try {
		const { changed: names, dates } = await setJobsState([jobName.value], state, restore);
		const changed = names.length;
		confirmingClose.value = false;
		if (!changed) return;
		const reopened = job.data?.approval?.enabled
			? "Job reopened as Draft. It needs approval to open."
			: "Job reopened";
		const done = state === JobState.OPEN ? (opening ? "Job opened" : reopened) : "Job closed";
		const back = state === JobState.OPEN ? JobState.CLOSED : JobState.OPEN;
		if (undo) toast.success("Undone");
		else
			toast.success(done, {
				action: { label: "Undo", onClick: () => setState(back, true, dates) },
			});
		refreshAll();
	} finally {
		changingState.value = false;
	}
}

const canDeleteJob = canDelete(DocType.JOB_OPENING);
const deleteOpen = ref(false);
async function deleted() {
	// Leave first, or the refresh asks for the deleted job.
	await router.push({ name: "Jobs" });
	refreshAll();
}

const headerActions = computed(() => {
	if (!isNarrow.value || !job.data) return [];
	const page = careers.value?.url;
	return [
		...(page
			? [
					{
						label: "Careers page",
						icon: "lucide-external-link",
						onClick: () => window.open(page, "_blank", "noopener"),
					},
			  ]
			: []),
		...(canEdit ? [{ label: "Edit", icon: "lucide-pencil", onClick: () => edit() }] : []),
	];
});

const moreActions = computed(() => [
	...headerActions.value,
	...(canOpen.value
		? [
				{
					label: openable.value ? "Open job" : "Reopen job",
					icon: "lucide-circle-play",
					onClick: () => setState(JobState.OPEN),
				},
		  ]
		: []),
	...(canClose.value
		? [
				{
					label: "Close job",
					icon: "lucide-circle-stop",
					onClick: () => (confirmingClose.value = true),
				},
		  ]
		: []),
	...(careers.value?.referral_parameter
		? [{ label: "Copy my referral link", icon: "lucide-link-2", onClick: copyReferralLink }]
		: []),
	{
		label: "View in Candidates",
		icon: "lucide-users",
		onClick: () => router.push(candidatesRoute.value),
	},
	{
		label: "Open in Desk",
		icon: "lucide-external-link",
		onClick: () => window.open(deskUrl(DocType.JOB_OPENING, jobName.value), "_blank"),
	},
	...(canDeleteJob
		? [
				{
					label: "Delete job",
					icon: "lucide-trash-2",
					theme: "red" as const,
					onClick: () => (deleteOpen.value = true),
				},
		  ]
		: []),
]);
</script>

<template>
	<PageHeader>
		<PageBreadcrumbs
			:items="[
				{ label: 'Jobs', route: { name: 'Jobs' } },
				{ label: title, route: { name: 'Job', params: { name: jobName } } },
			]"
		/>
		<div v-if="job.data" class="flex shrink-0 items-center gap-2">
			<Button
				v-if="careers && !isNarrow"
				icon-left="lucide-external-link"
				label="Careers page"
				:href="careers.url"
			/>
			<Button
				v-if="canEdit && !isNarrow"
				icon-left="lucide-pencil"
				label="Edit"
				@click="edit()"
			/>
			<Button
				v-if="openable && !isNarrow"
				variant="solid"
				icon-left="lucide-circle-play"
				label="Open job"
				:loading="changingState"
				@click="setState(JobState.OPEN)"
			/>
			<AddCandidateMenu
				v-if="canAddCandidate"
				:job="jobName"
				:icon-only="isPhone"
				@added="refreshAll()"
			/>
			<Dropdown :options="moreActions" align="end">
				<Button
					icon="lucide-ellipsis"
					aria-label="More actions"
					:loading="changingState"
				/>
			</Dropdown>
		</div>
	</PageHeader>

	<div v-if="job.pending" class="flex flex-1 items-center justify-center">
		<Spinner class="size-5 text-ink-gray-5" aria-label="Loading the job" />
	</div>
	<PageMessage
		v-else-if="!job.data"
		icon="lucide-briefcase"
		title="Could not open this job"
		:description="job.error?.message ?? 'The job does not exist, or you cannot see it.'"
	>
		<Button label="Back to Jobs" :route="{ name: 'Jobs' }" />
	</PageMessage>

	<div v-else class="flex min-h-0 flex-1 flex-col max-sm:overflow-y-auto">
		<div class="flex shrink-0 flex-col gap-2 px-5 pt-5">
			<div class="flex min-w-0 flex-wrap items-center gap-2.5">
				<h1 class="truncate text-xl font-semibold text-ink-gray-9">{{ title }}</h1>
				<Badge v-if="job.data.approval?.rejected" theme="red" label="Rejected" />
				<Badge
					v-else
					:theme="JOB_STATES[job.data.state].theme"
					:label="JOB_STATES[job.data.state].label"
				/>
				<button
					v-if="job.data.job_type"
					type="button"
					class="rounded-full"
					:aria-label="`${job.data.job_type} job. Open the Posting tab`"
					@click="tab = 'posting'"
				>
					<JobTypeBadge :type="job.data.job_type" />
				</button>
				<Badge
					v-if="job.data.priority"
					:theme="JOB_PRIORITIES[job.data.priority] ?? 'gray'"
					:label="`${job.data.priority} priority`"
				/>
			</div>
			<p class="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-sm text-ink-gray-6">
				<span v-for="item in meta" :key="item.icon" class="flex items-center gap-1.5">
					<span :class="item.icon" class="size-3.5 text-ink-gray-5" aria-hidden="true" />
					{{ item.text }}
				</span>
				<span v-if="opened" class="flex items-center gap-1.5">
					<span class="lucide-calendar size-3.5 text-ink-gray-5" aria-hidden="true" />
					{{ opened.date }} ·
					<span class="text-ink-gray-8">{{ opened.days }}</span>
				</span>
			</p>
			<ApprovalBanner
				v-if="
					job.data.approval?.enabled &&
					(job.data.state === JobState.DRAFT || job.data.state === JobState.APPROVED)
				"
				class="mt-2"
				:job="job.data"
				:can-edit="canEdit"
				@changed="refreshAll()"
			/>
			<ReviewBanner
				v-if="job.data.approval?.review_due"
				class="mt-2"
				:job="job.data"
				:can-edit="canEdit"
				@changed="refreshAll()"
				@close="confirmingClose = true"
			/>
		</div>

		<Tabs v-model="tab" class="flex min-h-0 flex-1 flex-col max-sm:flex-none">
			<TabList class="mt-2 shrink-0 px-5">
				<TabTrigger value="candidates" label="Candidates">
					<template v-if="job.data.summary.active != null" #suffix>
						<Badge :label="job.data.summary.active" class="tabular-nums" />
					</template>
				</TabTrigger>
				<TabTrigger value="plan" label="Hiring plan" />
				<TabTrigger value="posting" label="Posting" />
				<TabTrigger v-if="job.data.can_write" value="activity" label="Activity" />
			</TabList>

			<TabPanel value="candidates" :class="PANEL">
				<div class="shrink-0 px-5 pt-4">
					<JobSummary :job="job.data" />
				</div>
				<CandidatesTab :job="jobName" :refresh-job="job.reload" />
			</TabPanel>
			<TabPanel value="plan" :class="[PANEL, 'overflow-y-auto']">
				<PlanTab :job="job.data" :can-edit="canEdit" />
			</TabPanel>
			<TabPanel value="posting" :class="[PANEL, 'overflow-y-auto']">
				<PostingTab :job="job.data" :can-edit="canEdit" @edit="edit('description')" />
			</TabPanel>
			<TabPanel
				v-if="job.data.can_write"
				value="activity"
				:class="[PANEL, 'overflow-y-auto']"
			>
				<ActivityTab :job="job.data.name" />
			</TabPanel>
		</Tabs>
	</div>

	<JobFormDialog
		v-if="canEdit && editLoaded"
		v-model:open="editing"
		:job="jobName"
		:initial-tab="editTab"
		:title="title"
		@saved="saved"
	/>
	<Dialog
		v-model:open="confirmingClose"
		title="Close this job?"
		size="sm"
		:dismissible="!changingState"
	>
		<p class="text-p-base text-ink-gray-7">
			{{ title }} stops taking applications. Its candidates stay as they are, and you can
			reopen it later.
		</p>
		<template #actions>
			<div class="flex justify-end gap-2">
				<Button
					label="Cancel"
					:disabled="changingState"
					@click="confirmingClose = false"
				/>
				<Button
					variant="solid"
					theme="red"
					label="Close job"
					:loading="changingState"
					@click="setState(JobState.CLOSED)"
				/>
			</div>
		</template>
	</Dialog>
	<DeleteDialog
		v-if="canDeleteJob"
		v-model:open="deleteOpen"
		:doctype="DocType.JOB_OPENING"
		:names="[jobName]"
		noun="job"
		:label="title"
		:description="JOB_DELETE_NOTE"
		@deleted="deleted"
	/>
</template>
