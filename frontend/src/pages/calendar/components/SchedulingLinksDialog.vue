<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Badge, Button, Dialog, TabButtons, toast } from "frappe-ui";
import ConfirmSend from "../../../components/ConfirmSend.vue";
import CopyButton from "../../../components/CopyButton.vue";
import DialogBody from "../../../components/DialogBody.vue";
import UserAvatar from "../../../components/UserAvatar.vue";
import SkeletonList from "../../../components/skeleton/SkeletonList.vue";
import { canRead } from "../../../data/boot";
import { candidateRoute } from "../../../data/candidates";
import { DocType } from "../../../constants";
import { jobRoute } from "../../../data/jobs";
import { shortDate, timeLabel, timeRange, weekdayDate } from "../../../data/format";
import { showError } from "../../../data/notify";
import MeetingLogo from "./MeetingLogo.vue";
import {
	sendBookingLink,
	useCalendarCall,
	type SchedulingSetup,
	type Tracker,
	type TrackerGroup,
	type TrackerPerson,
	type TrackerRow,
} from "../utils/api";

type Theme = "gray" | "red" | "blue" | "green" | "amber";

const props = defineProps<{
	tracker: Tracker | null;
	loading: boolean;
	canSchedule: boolean;
}>();
const group = defineModel<TrackerGroup>("group", { required: true });
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{
	"view-event": [row: TrackerRow];
	schedule: [row: TrackerRow];
}>();

const GROUPS: { value: TrackerGroup; label: string; theme: Theme; empty: string }[] = [
	{
		value: "needs_time",
		label: "Needs a time",
		theme: "amber",
		empty: "Every interview of the last 30 days has a time.",
	},
	{
		value: "waiting",
		label: "Waiting on panel",
		theme: "blue",
		empty: "No interview in the next 14 days waits on the panel.",
	},
	{
		value: "declined",
		label: "Declined",
		theme: "red",
		empty: "Nobody on a panel declined.",
	},
	{
		value: "confirmed",
		label: "Confirmed",
		theme: "green",
		empty: "No interview in the next 14 days has the whole panel's yes yet.",
	},
];
const REPLIES: Record<string, { label: string; theme: Theme }> = {
	Yes: { label: "Accepted", theme: "green" },
	No: { label: "Declined", theme: "red" },
	Maybe: { label: "Maybe", theme: "amber" },
};

const all = computed(() => props.tracker?.rows ?? []);
const tabs = computed(() =>
	GROUPS.map((item) => ({
		value: item.value,
		label: `${item.label} · ${all.value.filter((row) => row.group === item.value).length}`,
	}))
);
const current = computed(() => GROUPS.find((item) => item.value === group.value) ?? GROUPS[0]);
const rows = computed(() => all.value.filter((row) => row.group === group.value));

const picked = ref("");
watch(rows, (list) => {
	if (!list.some((row) => row.name === picked.value)) picked.value = list[0]?.name ?? "";
});
const row = computed(() => rows.value.find((item) => item.name === picked.value) ?? null);

const canOpenJob = canRead(DocType.JOB_OPENING);
const canOpenCandidate = canRead(DocType.JOB_APPLICANT);

/** "Nov 20, 10:12 AM" from a datetime. */
function stamp(value: string): string {
	return `${shortDate(value.slice(0, 10))}, ${timeLabel(value.slice(11, 16))}`;
}

function when(item: TrackerRow): string {
	if (!item.date) return item.moved_on ? `Since ${shortDate(item.moved_on.slice(0, 10))}` : "";
	return [weekdayDate(item.date), item.from_time && timeLabel(item.from_time)]
		.filter(Boolean)
		.join(" · ");
}

function reply(person: TrackerPerson): { label: string; theme: Theme } {
	return person.reply ? REPLIES[person.reply] : { label: "No reply", theme: "gray" };
}

// Send needs a Booking Link Email in Next Hire Settings, and asks first, naming who
// gets the email.
const setup = useCalendarCall<SchedulingSetup>(
	"get_scheduling_setup",
	undefined,
	() => open.value
);
const canResend = computed(() => props.canSchedule && Boolean(setup.data?.booking_link_email));
const resendOpen = ref(false);
async function resend(): Promise<boolean> {
	if (!row.value) return false;
	try {
		await sendBookingLink(row.value.name);
		toast.success(`Booking link sent to ${row.value.applicant_name}`);
		return true;
	} catch (error) {
		showError(error, "Could not send the booking link");
		return false;
	}
}

// The job's Hiring plan tab, where its stages and their Interview Types (with the
// booking link) are edited.
const jobLink = computed(() =>
	row.value?.job_opening && canOpenJob
		? { ...jobRoute(row.value.job_opening), query: { tab: "plan" } }
		: null
);
</script>

<template>
	<Dialog v-model:open="open" title="Scheduling links" size="4xl">
		<Dialog.Description class="-mt-2 mb-3 text-p-base text-ink-gray-6">
			Interviews that still need a time, and the next 14 days by the panel's replies.
		</Dialog.Description>
		<DialogBody>
			<div class="mb-3 overflow-x-auto">
				<TabButtons v-model="group" :options="tabs" />
			</div>
			<SkeletonList v-if="loading" :rows="4" lead="avatar" class="min-h-96" />
			<p
				v-else-if="!rows.length"
				class="flex min-h-96 items-center justify-center rounded-4 border border-outline-gray-2 px-4 py-8 text-center text-base text-ink-gray-6"
			>
				{{ current.empty }}
			</p>
			<div
				v-else
				class="grid min-h-96 overflow-hidden rounded-4 border border-outline-gray-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]"
			>
				<ul
					class="flex max-h-[28rem] flex-col gap-0.5 overflow-y-auto border-outline-gray-2 bg-surface-gray-1 p-1.5 max-sm:border-b sm:border-e"
					:aria-label="current.label"
				>
					<li v-for="item in rows" :key="item.name">
						<button
							type="button"
							class="flex w-full items-center gap-2.5 rounded-3 px-2 py-1.5 text-start"
							:class="
								item.name === picked
									? 'bg-surface-base shadow-sm'
									: 'hover:bg-surface-gray-2'
							"
							:aria-pressed="item.name === picked"
							@click="picked = item.name"
						>
							<UserAvatar :label="item.applicant_name" />
							<span class="flex min-w-0 flex-1 flex-col gap-0.5">
								<span class="truncate text-base font-medium text-ink-gray-9">
									{{ item.applicant_name }}
								</span>
								<span class="truncate text-sm text-ink-gray-6">
									{{ [when(item), item.round].filter(Boolean).join(" · ") }}
								</span>
							</span>
						</button>
					</li>
					<li v-if="tracker?.truncated" class="px-2 py-1.5 text-sm text-ink-gray-5">
						Showing the first {{ all.length }}.
					</li>
				</ul>

				<section v-if="row" class="flex min-w-0 flex-col gap-4 p-4">
					<div class="flex items-center gap-2.5">
						<UserAvatar :label="row.applicant_name" size="lg" />
						<span class="flex min-w-0 flex-1 flex-col gap-0.5">
							<span class="flex items-center gap-2">
								<span class="truncate text-lg font-semibold text-ink-gray-9">
									{{ row.applicant_name }}
								</span>
								<Badge :theme="current.theme" :label="current.label" />
							</span>
							<span class="truncate text-sm text-ink-gray-6">
								{{ [row.round, row.job_title].filter(Boolean).join(" · ") }}
							</span>
						</span>
					</div>

					<template v-if="row.group === 'needs_time'">
						<p class="text-p-base text-ink-gray-7">
							<template v-if="row.moved_on">
								Moved to {{ row.round }} on {{ stamp(row.moved_on) }}.
							</template>
							<template v-if="row.scheduler_link">
								Copy or send this booking link, or pick a time for them.
							</template>
							<template v-else>
								This round has no booking link.
								<RouterLink
									v-if="jobLink"
									:to="jobLink"
									class="text-ink-gray-9 underline underline-offset-2"
									>Add it from the job opening</RouterLink
								>
								<template v-else>Pick a time for them.</template>
							</template>
						</p>
						<div
							v-if="row.scheduler_link"
							class="flex items-center gap-2 rounded-4 border border-outline-gray-2 py-1 pe-1 ps-2.5"
						>
							<span
								class="lucide-link size-4 shrink-0 text-ink-gray-5"
								aria-hidden="true"
							/>
							<span class="min-w-0 flex-1 truncate text-base text-ink-gray-7">
								{{ row.scheduler_link }}
							</span>
							<CopyButton :text="row.scheduler_link" label="Copy" variant="subtle" />
							<Button
								v-if="canResend"
								variant="subtle"
								icon-left="lucide-send"
								label="Send"
								@click="resendOpen = true"
							/>
						</div>
					</template>

					<template v-else>
						<div class="flex flex-col gap-1.5">
							<span class="text-sm font-medium text-ink-gray-6">
								{{ row.booked ? "Booked by the candidate" : "Scheduled by HR" }}
							</span>
							<div
								class="flex items-center gap-2 rounded-4 border border-outline-gray-2 px-3 py-2"
							>
								<span class="text-base font-medium text-ink-gray-9">
									{{ row.date && weekdayDate(row.date) }}
								</span>
								<span class="flex-1 text-base text-ink-gray-7">
									{{ timeRange(row.from_time, row.to_time) }}
								</span>
								<MeetingLogo :type="row.meeting_type" />
								<CopyButton
									v-if="row.meeting_link"
									:text="row.meeting_link"
									aria-label="Copy meeting link"
								/>
							</div>
						</div>

						<div class="flex flex-col gap-1.5">
							<span class="text-sm font-medium text-ink-gray-6">Panel</span>
							<p v-if="!row.invited" class="text-sm text-ink-amber-8">
								No calendar invite went out, so the panel's replies cannot come
								back.
							</p>
							<ul class="flex flex-col gap-1.5">
								<li
									v-for="person in row.panel"
									:key="person.user"
									class="flex items-center gap-2"
								>
									<UserAvatar :label="person.full_name" :seed="person.user" />
									<span
										class="min-w-0 flex-1 truncate text-base text-ink-gray-8"
									>
										{{ person.full_name }}
									</span>
									<Badge
										:theme="reply(person).theme"
										:label="reply(person).label"
									/>
								</li>
								<li v-if="!row.panel.length" class="text-sm text-ink-gray-5">
									No panel yet.
								</li>
							</ul>
						</div>
					</template>
				</section>
			</div>
		</DialogBody>

		<template #actions>
			<div class="flex flex-wrap items-center gap-2">
				<span class="ms-auto flex gap-2">
					<Button
						v-if="row && canOpenCandidate"
						label="Open candidate"
						:route="candidateRoute(row.job_applicant)"
					/>
					<Button
						v-if="row?.group === 'needs_time' && canSchedule"
						variant="solid"
						label="Schedule interview"
						@click="emit('schedule', row)"
					/>
					<Button
						v-else-if="row && row.group !== 'needs_time'"
						variant="solid"
						label="View event"
						@click="emit('view-event', row)"
					/>
				</span>
			</div>
		</template>
	</Dialog>
	<ConfirmSend
		v-if="row"
		v-model:open="resendOpen"
		title="Send booking link"
		:message="`${row.applicant_name} gets an email with the ${
			row.round ?? 'interview'
		} booking link.`"
		confirm-label="Send link"
		:send="resend"
	/>
</template>
