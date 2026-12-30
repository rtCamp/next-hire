<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { Button, Dropdown, PageHeader, Spinner, toast } from "frappe-ui";
import AvatarStack from "../../components/AvatarStack.vue";
import CopyButton from "../../components/CopyButton.vue";
import DeleteDialog from "../../components/DeleteDialog.vue";
import PageBreadcrumbs from "../../components/PageBreadcrumbs.vue";
import PageMessage from "../../components/PageMessage.vue";
import StatusBadge from "../../components/StatusBadge.vue";
import NotesThread from "./components/NotesThread.vue";
import RecordingPlayer from "./components/RecordingPlayer.vue";
import TranscriptView from "./components/TranscriptView.vue";
import { clockAt, moments } from "./utils/transcript";
import { DocType, GOOGLE_LOGO, ZOOM_LOGO_PATH } from "../../constants";
import { canDelete } from "../../data/boot";
import { useCachedCall } from "../../data/call";
import { candidateRoute } from "../../data/candidates";
import { relativeTime, shortDate, timeLabel, timeRange } from "../../data/format";
import {
	GET_INTERVIEW_NOTES,
	drivePreview,
	httpLink,
	fetchInterviewNotes,
	saveMeetingNotes,
	type InterviewNotes,
} from "../../data/interviewNotes";
import { readGoogleDoc } from "./utils/googleDocs";
import { showError } from "../../data/notify";
import { useQueryState } from "../../data/query";
import { isPhone } from "../../data/screen";

const route = useRoute();
const interview = computed(() => String(route.params.name));
const page = useCachedCall<InterviewNotes>(GET_INTERVIEW_NOTES, () => ({
	interview: interview.value,
}));

const loadingMeetingNotes = ref(false);
const notesOpen = ref(false);
const notesLong = ref(false);
function measureNotes(element: unknown) {
	if (element instanceof HTMLElement)
		nextTick(() => (notesLong.value = element.scrollHeight > element.clientHeight + 1));
}
async function showMeetingNotes() {
	const link = page.data?.notes?.meeting_notes_link;
	const picker = page.data?.picker;
	if (!link || !picker || loadingMeetingNotes.value) return;
	loadingMeetingNotes.value = true;
	try {
		const html = await readGoogleDoc(link, picker);
		if (html === null) return;
		await saveMeetingNotes(interview.value, html);
		await page.reload();
		toast.success("Meeting notes updated");
	} catch (error) {
		showError(error, "Could not show the meeting notes");
	} finally {
		loadingMeetingNotes.value = false;
	}
}
const info = computed(() => page.data?.interview ?? null);
const notes = computed(() => page.data?.notes ?? null);

const round = computed(() => info.value?.title || info.value?.interview_type || "Interview");
const title = computed(() =>
	info.value ? `${info.value.applicant_name} · ${round.value}` : interview.value
);
const breadcrumbs = computed(() => [
	{ label: DocType.INTERVIEW_NOTES, route: { name: "InterviewNotes", query: route.query } },
	{ label: title.value, route: { name: "InterviewNote", params: { name: interview.value } } },
]);

const when = computed(() => {
	if (!info.value?.date) return "No date";
	const time = timeRange(info.value.from_time, info.value.to_time);
	return time ? `${shortDate(info.value.date)} · ${time}` : shortDate(info.value.date);
});
// When the call really ran, from its first join to its last leave: rejoins included.
const callTime = computed(() => {
	if (!notes.value?.started_on) return null;
	const clock = (value: string) => timeLabel(value.slice(11, 16));
	return notes.value.ended_on
		? `${clock(notes.value.started_on)} – ${clock(notes.value.ended_on)}`
		: clock(notes.value.started_on);
});
const meetingLink = computed(() => httpLink(page.data?.meeting_link));
const preview = computed(() => drivePreview(notes.value?.recording_link ?? null));
const PROVIDER_LOGOS: Record<string, string> = {
	"Google Meet": GOOGLE_LOGO,
	Zoom: `${import.meta.env.BASE_URL}${ZOOM_LOGO_PATH}`,
};

const provider = computed(
	() => notes.value?.provider || (meetingLink.value ? "Google Meet" : null)
);

const momentsShown = useQueryState("m", "", ["", "1"]);
const showMoments = computed(() => momentsShown.value === "1");
const callMoments = computed(() => moments(notes.value?.transcript ?? []));
function goToMoment(at: number) {
	document
		.querySelector(`[data-at="${at}"]`)
		?.scrollIntoView({ behavior: "smooth", block: "start" });
}
const columns = computed(() => {
	if (!notes.value) return "";
	return showMoments.value
		? "lg:grid-cols-[13rem_minmax(0,1fr)_26rem] xl:grid-cols-[14rem_minmax(0,1fr)_30rem]"
		: "lg:grid-cols-[minmax(0,1fr)_28rem] xl:grid-cols-[minmax(0,1fr)_32rem]";
});

const REPLIES: Record<string, string> = { Yes: "accepted", No: "declined", Maybe: "maybe" };
const panelPeople = computed(() =>
	(info.value?.panel ?? []).map((person) => ({
		key: person.user,
		name: person.full_name,
		image: person.image,
		accepted: person.reply === "Yes",
		note: [REPLIES[person.reply ?? ""] ?? "no reply", person.joined ? "joined the call" : null]
			.filter(Boolean)
			.join(" · "),
	}))
);

const fetching = ref(false);
async function fetchNow() {
	fetching.value = true;
	try {
		const result = await fetchInterviewNotes(interview.value);
		if (result.status === "saved") {
			toast.success(notes.value ? "Notes fetched again" : "Notes fetched");
			await page.reload();
		} else {
			toast.info(result.message || "Nothing to fetch yet");
		}
	} catch (error) {
		showError(error, "Could not fetch the notes");
	} finally {
		fetching.value = false;
	}
}

const router = useRouter();
const canDeleteNotes = canDelete(DocType.INTERVIEW_NOTES);
const deleteOpen = ref(false);
const moreActions = computed(() => [
	...(isPhone.value && info.value
		? [
				{
					label: "Open candidate",
					icon: "lucide-user",
					onClick: () => router.push(candidateRoute(info.value!.job_applicant)),
				},
		  ]
		: []),
	{
		label: "Copy link",
		icon: "lucide-copy",
		onClick: async () => {
			await navigator.clipboard.writeText(window.location.href);
			toast.success("Link copied");
		},
	},
	...(notes.value && canDeleteNotes
		? [
				{
					label: "Delete notes",
					icon: "lucide-trash-2",
					theme: "red" as const,
					onClick: () => (deleteOpen.value = true),
				},
		  ]
		: []),
]);
function afterDelete(deleted: string[]) {
	if (deleted.length) router.push({ name: "InterviewNotes" });
}

const empty = computed(() => {
	if (!page.data?.can_fetch)
		return {
			icon: "lucide-video-off",
			title: "No Google Meet link",
			text: "This interview has no Google Meet link from a connected Google Calendar.",
		};
	return {
		icon: "lucide-captions",
		title: "No notes yet",
		text: "The transcript and recording arrive a few minutes after the call ends.",
	};
});
</script>

<template>
	<PageHeader>
		<PageBreadcrumbs :items="breadcrumbs" />
		<div class="flex shrink-0 items-center gap-2">
			<Button
				v-if="info && !isPhone"
				label="Open candidate"
				icon-left="lucide-user"
				:route="candidateRoute(info.job_applicant)"
			/>
			<!-- Before the first fetch, Fetch now sits in the empty page instead. -->
			<Button
				v-if="notes && page.data?.can_fetch"
				variant="subtle"
				:label="isPhone ? undefined : 'Fetch again'"
				:icon="isPhone ? 'lucide-refresh-cw' : undefined"
				:icon-left="isPhone ? undefined : 'lucide-refresh-cw'"
				aria-label="Fetch again"
				:tooltip="isPhone ? 'Fetch again' : undefined"
				:loading="fetching"
				@click="fetchNow"
			/>
			<Dropdown :options="moreActions" align="end">
				<Button icon="lucide-ellipsis" aria-label="More actions" />
			</Dropdown>
		</div>
	</PageHeader>

	<div v-if="page.fetching && !page.data" class="flex flex-1 items-center justify-center">
		<Spinner class="size-5 text-ink-gray-5" aria-label="Loading" />
	</div>

	<PageMessage
		v-else-if="page.error || !info"
		icon="lucide-notebook-pen"
		title="Interview notes not found"
		:description="
			page.error?.message ?? 'The interview does not exist, or you cannot see its notes.'
		"
	/>

	<div v-else class="grid min-h-full grid-cols-1" :class="columns">
		<aside v-if="notes && showMoments" class="border-e border-outline-gray-2 max-lg:hidden">
			<div class="sticky top-0 flex flex-col gap-1 p-3">
				<div class="flex items-center justify-between gap-2 px-2 pb-1">
					<h2 class="text-sm text-ink-gray-5">Moments</h2>
					<Button
						variant="subtle"
						size="sm"
						icon="lucide-chevron-left"
						aria-label="Hide moments"
						tooltip="Hide moments"
						@click="momentsShown = ''"
					/>
				</div>
				<p v-if="!callMoments.length" class="px-2 py-1 text-sm text-ink-gray-5">
					No transcript to find moments in.
				</p>
				<button
					v-for="moment in callMoments"
					:key="moment.at"
					type="button"
					class="flex flex-col items-start gap-0.5 rounded-3 px-2 py-1.5 text-left hover:bg-surface-gray-2"
					@click="goToMoment(moment.at)"
				>
					<span class="flex items-baseline gap-2 text-sm">
						<span class="tabular-nums text-ink-blue-link">{{
							clockAt(notes.started_on, moment.at)
						}}</span>
						<span class="text-ink-gray-9">{{ moment.label }}</span>
					</span>
					<span class="truncate text-xs text-ink-gray-5">{{ moment.detail }}</span>
				</button>
			</div>
		</aside>

		<div class="flex min-w-0 flex-col gap-5 px-5 pb-8 pt-4">
			<div class="flex flex-col gap-2">
				<div class="flex items-center gap-2">
					<Button
						v-if="notes && !showMoments"
						variant="subtle"
						icon="lucide-chevron-right"
						aria-label="Show moments"
						tooltip="Show moments"
						class="max-lg:hidden"
						@click="momentsShown = '1'"
					/>
					<h1 class="text-xl font-semibold text-ink-gray-9">{{ title }}</h1>
				</div>
				<div class="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-ink-gray-6">
					<span class="flex min-w-0 items-center gap-1.5">
						<span
							class="lucide-briefcase size-4 shrink-0 text-ink-gray-5"
							aria-hidden="true"
						/>
						{{ info.job_title || "No job" }}
					</span>
					<span class="flex items-center gap-1.5">
						<span
							class="lucide-calendar size-4 shrink-0 text-ink-gray-5"
							aria-hidden="true"
						/>
						{{ when }}
					</span>
					<span v-if="callTime" class="flex items-center gap-1.5">
						<span
							class="lucide-clock size-4 shrink-0 text-ink-gray-5"
							aria-hidden="true"
						/>
						Call {{ callTime }}
					</span>
					<StatusBadge :doctype="DocType.INTERVIEW" :status="info.status" />
					<template v-if="meetingLink">
						<span class="h-4 border-s border-outline-gray-3" aria-hidden="true" />
						<span class="flex items-center gap-1">
							<Button
								size="sm"
								:href="meetingLink"
								icon-right="lucide-external-link"
							>
								<template #prefix>
									<img
										v-if="provider && PROVIDER_LOGOS[provider]"
										:src="PROVIDER_LOGOS[provider]"
										alt=""
										class="size-3.5"
									/>
								</template>
								{{ provider || "Join call" }}
							</Button>
							<CopyButton :text="meetingLink" aria-label="Copy the meeting link" />
						</span>
					</template>
					<template v-if="info.panel.length">
						<span class="h-4 border-s border-outline-gray-3" aria-hidden="true" />
						<AvatarStack :people="panelPeople" :max="5" />
					</template>
				</div>
			</div>

			<div
				v-if="!notes"
				class="flex min-h-[60vh] flex-1 flex-col items-center justify-center gap-2 text-center"
			>
				<span
					:class="empty.icon"
					class="mb-2 size-16 text-ink-gray-4"
					aria-hidden="true"
				/>
				<h2 class="text-lg font-semibold text-ink-gray-8">{{ empty.title }}</h2>
				<p class="max-w-sm text-p-base text-ink-gray-6">{{ empty.text }}</p>
				<Button
					v-if="page.data?.can_fetch"
					class="mt-2"
					variant="solid"
					label="Fetch now"
					icon-left="lucide-refresh-cw"
					:loading="fetching"
					@click="fetchNow"
				/>
			</div>

			<template v-if="notes">
				<section v-if="notes.recording_link" class="flex flex-col gap-2">
					<RecordingPlayer v-if="preview" :src="preview" />
					<p class="text-xs text-ink-gray-5">
						Plays from where it is stored. If it does not play, you need permission to
						see this file.
						<a
							v-if="httpLink(notes.recording_link)"
							:href="httpLink(notes.recording_link)!"
							target="_blank"
							rel="noopener"
							class="text-ink-gray-7 underline underline-offset-2 hover:text-ink-gray-9"
							>Open the recording</a
						>
					</p>
				</section>

				<section
					v-if="notes.meeting_notes_link"
					class="flex flex-col gap-3 border-t border-outline-gray-2 pt-5"
				>
					<div class="flex items-center justify-between gap-2">
						<span class="flex min-w-0 flex-wrap items-baseline gap-x-2">
							<h2 class="text-md font-semibold text-ink-gray-9">Meeting notes</h2>
							<span
								v-if="notes.meeting_notes && notes.meeting_notes_by"
								class="text-xs text-ink-gray-5"
							>
								Added by {{ notes.meeting_notes_by.full_name }} ·
								{{ relativeTime(notes.meeting_notes_on) }}
							</span>
						</span>
						<div class="flex items-center gap-2">
							<Button
								v-if="page.data?.picker && notes.meeting_notes"
								size="sm"
								variant="subtle"
								icon="lucide-refresh-cw"
								tooltip="Load again from Google Docs"
								aria-label="Load again from Google Docs"
								:loading="loadingMeetingNotes"
								@click="showMeetingNotes"
							/>
							<Button
								v-else-if="page.data?.picker"
								size="sm"
								variant="solid"
								label="Show here"
								icon-left="lucide-file-text"
								:loading="loadingMeetingNotes"
								@click="showMeetingNotes"
							/>
							<Button
								size="sm"
								label="Open"
								icon-right="lucide-external-link"
								:href="httpLink(notes.meeting_notes_link) ?? undefined"
							/>
						</div>
					</div>
					<template v-if="notes.meeting_notes">
						<div class="relative border-s-2 border-outline-gray-2 ps-4">
							<!-- Cleaned and sanitized on the server. -->
							<!-- eslint-disable-next-line vue/no-v-html -->
							<div
								:ref="measureNotes"
								class="prose prose-sm max-w-none text-p-sm text-ink-gray-7 prose-h3:mb-1.5 prose-h3:mt-5 prose-h3:text-base prose-h3:font-semibold prose-h3:text-ink-gray-9 prose-strong:font-medium prose-strong:text-ink-gray-9 [&>h3:first-child]:mt-0"
								:class="notesOpen ? '' : 'max-h-80 overflow-hidden'"
								v-html="notes.meeting_notes"
							/>
							<div
								v-if="notesLong && !notesOpen"
								class="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[var(--surface-base)]"
								aria-hidden="true"
							/>
						</div>
						<Button
							v-if="notesLong"
							class="self-start"
							size="sm"
							variant="ghost"
							:label="notesOpen ? 'Show less' : 'Show more'"
							:icon-right="notesOpen ? 'lucide-chevron-up' : 'lucide-chevron-down'"
							@click="notesOpen = !notesOpen"
						/>
					</template>
					<p v-else-if="page.data?.picker" class="text-p-sm text-ink-gray-6">
						Meeting notes are not added yet. Click Show here to add them once, everyone
						on the panel can then read them.
					</p>
					<p v-else class="text-p-sm text-ink-gray-6">
						Meeting notes are not added yet. HR or the meeting organizer can add them.
					</p>
				</section>

				<section class="flex flex-col gap-3 border-t border-outline-gray-2 pt-5">
					<h2 class="text-md font-semibold text-ink-gray-9">Comments</h2>
					<NotesThread
						:record="interview"
						:notes="notes.team_notes"
						:people="page.data?.people"
						@changed="page.reload()"
					/>
				</section>
			</template>
		</div>

		<aside v-if="notes" class="min-w-0 border-outline-gray-2 max-lg:border-t lg:border-s">
			<TranscriptView
				v-if="notes.transcript.length"
				:lines="notes.transcript"
				:started-on="notes.started_on"
			/>
			<p v-else class="px-4 py-6 text-sm text-ink-gray-5">
				This call has a recording but no transcript.
			</p>
		</aside>
	</div>

	<DeleteDialog
		v-if="notes && canDeleteNotes"
		v-model:open="deleteOpen"
		:doctype="DocType.INTERVIEW_NOTES"
		:names="[interview]"
		noun="interview notes record"
		:label="`the notes of ${title}`"
		description="The transcript, recording link, meeting notes and summary are removed from Next Hire. The recording and the meeting notes document stay in Google Drive. Fetch again brings the call back while Google Meet still has it."
		@deleted="afterDelete"
	/>
</template>
