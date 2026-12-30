<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Alert, Badge, Button, Spinner, Switch, TextInput, toast } from "frappe-ui";
import CopyButton from "../CopyButton.vue";
import SettingsPage from "./SettingsPage.vue";
import SettingsSection from "./SettingsSection.vue";
import {
	connectGoogleCalendar,
	disconnectGoogleCalendar,
	GOOGLE_SETTINGS_DESK,
	googleCalendarDesk,
	googleResult,
	needsMeetAccess,
	syncGoogleCalendar,
	updateGoogleCalendar,
	useGoogle,
	type GoogleResult,
} from "../../data/integrations";
import { errorMessage, showError } from "../../data/notify";
import {
	DocType,
	FRAPPE_APPOINTMENT_LOGO_PATH,
	FRAPPE_APPOINTMENT_REPO,
	FRAPPE_COMMENT_XT_LOGO_PATH,
	FRAPPE_COMMENT_XT_REPO,
	GOOGLE_LOGO,
} from "../../constants";
import { boot, canCreate, canRead } from "../../data/boot";
import { openRecord } from "../../data/recordDialog";
import { settingsOpen } from "../../data/settingsDialog";
import { useRouter } from "vue-router";

/**
 * Integrations, the canvas "Settings · Integrations" board. Google Calendar: one Connect
 * button makes the user's Frappe Google Calendar record and signs them in with Google;
 * the row opens its details (what syncs, Sync now, Disconnect). The site's Google
 * Settings are set up in Desk; until then the row links there. Frappe Appointment, when
 * installed, opens the steps of a booking page, each with its Setup page. Optional apps the
 * site does not have are listed under Available with a link to their repository.
 */
// frappe_appointment, the optional app for appointment groups (booking pages): candidates book their own
// interview time and it creates the meeting link (Google Meet or Zoom) itself.
const appointment = boot.frappeAppointment;
const appointmentOpen = ref(false);
// The steps of a booking page, each with the Setup page it is made on, for the user who
// may open that page.
const appointmentSteps = [
	{
		text: "Each interviewer sets their working hours and connects their Google Calendar.",
		label: "Availability",
		route: "AppointmentAvailability",
		shown: canRead(DocType.USER_APPOINTMENT_AVAILABILITY),
	},
	{
		text: "An appointment group is the booking page: its members, the interview length and the meeting link.",
		label: "Appointment groups",
		route: "AppointmentGroups",
		shown: canRead(DocType.APPOINTMENT_GROUP),
	},
	{
		text: "An Interview Type's Scheduler Link picks the group. The stage emails send candidates its link.",
		label: "Interview types",
		route: "InterviewTypes",
		shown: canRead(DocType.INTERVIEW_TYPE),
	},
];
const canCreateGroup = canCreate(DocType.APPOINTMENT_GROUP);
const FRAPPE_APPOINTMENT_LOGO = `${import.meta.env.BASE_URL}${FRAPPE_APPOINTMENT_LOGO_PATH}`;
const FRAPPE_COMMENT_XT_LOGO = `${import.meta.env.BASE_URL}${FRAPPE_COMMENT_XT_LOGO_PATH}`;
const commentXt = boot.frappeCommentXt;

const available = [
	{
		name: "Frappe Appointment",
		installed: appointment,
		logo: FRAPPE_APPOINTMENT_LOGO,
		text: "Candidates book their own interview time from a booking page, and the Google Meet or Zoom link is created for them.",
		repo: FRAPPE_APPOINTMENT_REPO,
	},
	{
		name: "Frappe Comment Xt",
		installed: commentXt,
		logo: FRAPPE_COMMENT_XT_LOGO,
		text: "Reply to notes in a thread, and keep a note visible only to the people you mention or to yourself.",
		repo: FRAPPE_COMMENT_XT_REPO,
	},
].filter((item) => !item.installed);

// Setup opens behind Settings, so Settings closes first.
const router = useRouter();
function openSetup(route: string) {
	settingsOpen.value = false;
	router.push({ name: route });
}
function newAppointmentGroup() {
	settingsOpen.value = false;
	openRecord(DocType.APPOINTMENT_GROUP, null);
}

const google = useGoogle();
const calendar = computed(() => google.data?.calendar ?? null);
const connected = computed(() => Boolean(calendar.value?.connected));

const open = ref(false);
watch(connected, (value) => (open.value = value && googleResult.value === "connected"), {
	immediate: true,
});

const status = computed(() => {
	if (!google.data?.configured) return { label: "Not set up", theme: "amber" as const };
	if (connected.value) return { label: "Connected", theme: "green" as const };
	return { label: "Not connected", theme: "gray" as const };
});
const sub = computed(() =>
	connected.value
		? `Syncing for ${google.data?.email} · only you can see and change it`
		: "Busy times and interview invites, from your own calendar"
);

// Frappe's records name the main calendar by the user's email; Next Hire's by "primary".
const calendarLabel = computed(() => {
	const id = calendar.value?.google_calendar_id;
	if (!id || id === "primary" || id === google.data?.email) return "Your main Google calendar";
	return id;
});

// A sign-in that did not finish: the last attempt Google sent back, or a record that
// never got its token.
const FAILURES: Record<Exclude<GoogleResult, "connected">, string> = {
	denied: "Google sign-in was cancelled before access was given.",
	expired: "The Google sign-in took too long. Start it again.",
	failed: "Google did not connect your calendar.",
};
const failure = computed(() => {
	if (!google.data?.configured || connected.value) return null;
	if (googleResult.value && googleResult.value !== "connected")
		return FAILURES[googleResult.value];
	if (calendar.value) return "Your Google Calendar is not connected yet.";
	return null;
});

const connecting = ref(false);
async function connect() {
	connecting.value = true;
	try {
		await connectGoogleCalendar();
	} catch (error) {
		showError(error, "Could not start the Google sign-in");
		connecting.value = false;
	}
}

const reauthorizing = ref(false);
async function reauthorize() {
	reauthorizing.value = true;
	try {
		await connectGoogleCalendar(true);
	} catch (error) {
		showError(error, "Could not start the Google sign-in");
		reauthorizing.value = false;
	}
}

const saving = ref(false);
async function setSync(field: "pull" | "push", value: boolean) {
	if (!calendar.value) return;
	saving.value = true;
	try {
		const next = { pull: calendar.value.pull, push: calendar.value.push, [field]: value };
		await updateGoogleCalendar(next.pull, next.push);
		await google.reload();
	} catch (error) {
		showError(error, "Could not change what syncs");
	} finally {
		saving.value = false;
	}
}

const syncing = ref(false);
const syncError = ref<string | null>(null);
async function sync() {
	syncing.value = true;
	syncError.value = null;
	try {
		await syncGoogleCalendar();
		toast.success("Google Calendar synced");
	} catch (error) {
		syncError.value = errorMessage(error) || "Google did not answer for your calendar.";
		showError(error, "Could not sync Google Calendar");
	} finally {
		syncing.value = false;
	}
}

const disconnecting = ref(false);
async function disconnect() {
	disconnecting.value = true;
	try {
		await disconnectGoogleCalendar();
		googleResult.value = null;
		open.value = false;
		toast.success("Google Calendar disconnected");
		await google.reload();
	} catch (error) {
		showError(error, "Could not disconnect Google Calendar");
	} finally {
		disconnecting.value = false;
	}
}

function openLink(url: string) {
	window.open(url, "_blank", "noopener");
}
</script>

<template>
	<SettingsPage title="Integrations" description="Connect the tools you use with Next Hire">
		<SettingsSection title="Installed">
			<div
				class="flex flex-col divide-y divide-outline-gray-2 rounded-4 border border-outline-gray-2"
			>
				<div v-if="google.pending" class="flex justify-center py-6">
					<Spinner class="size-5 text-ink-gray-5" aria-label="Loading" />
				</div>
				<div v-else-if="google.data" class="flex flex-col">
					<div class="flex items-center gap-3 px-3.5 py-3">
						<button
							type="button"
							class="flex min-w-0 flex-1 items-center gap-3 text-left disabled:cursor-default"
							:disabled="!connected"
							:aria-expanded="connected ? open : undefined"
							@click="open = !open"
						>
							<span
								class="flex size-8 shrink-0 items-center justify-center rounded-4 border border-outline-gray-2 bg-surface-base"
								aria-hidden="true"
							>
								<img :src="GOOGLE_LOGO" alt="" class="size-4" />
							</span>
							<span class="flex min-w-0 flex-1 flex-col gap-0.5">
								<span class="flex items-center gap-1.5">
									<span class="text-base font-medium text-ink-gray-9"
										>Google Calendar</span
									>
									<Badge :theme="status.theme" :label="status.label" />
								</span>
								<span class="truncate text-xs text-ink-gray-5">{{ sub }}</span>
							</span>
						</button>
						<Button
							v-if="google.data.configured && !connected"
							variant="solid"
							label="Connect"
							:loading="connecting"
							@click="connect"
						/>
						<Button
							v-else-if="connected"
							variant="ghost"
							:icon="open ? 'lucide-chevron-up' : 'lucide-chevron-down'"
							:aria-label="open ? 'Hide details' : 'Show details'"
							@click="open = !open"
						/>
					</div>

					<div v-if="needsMeetAccess(google.data)" class="px-3.5 pb-3.5">
						<Alert
							class="dark:!bg-surface-gray-2"
							theme="amber"
							title="Reauthorize to download interview transcripts"
							description="Next Hire now saves the Google Meet transcripts of interviews you organize. Sign in to Google again and allow access to Google Meet. What your calendar syncs stays as it is."
						>
							<template #actions>
								<Button
									variant="solid"
									label="Reauthorize"
									:loading="reauthorizing"
									@click="reauthorize"
								/>
							</template>
						</Alert>
					</div>

					<div v-if="!google.data.configured" class="px-3.5 pb-3.5">
						<Alert
							class="dark:!bg-surface-gray-2"
							theme="amber"
							title="Google is not set up for this site"
							:description="
								google.data.can_set_up
									? 'Turn on Google Settings in Desk with the client ID and secret of your Google Cloud project, and add the callback URL below to that OAuth client. Then connect here.'
									: 'Ask your administrator to turn on Google Settings in Desk. Then connect here.'
							"
						>
							<template v-if="google.data.can_set_up" #actions>
								<Button
									label="Set up in Desk"
									icon-right="lucide-external-link"
									@click="openLink(GOOGLE_SETTINGS_DESK)"
								/>
								<Button
									variant="ghost"
									label="Check again"
									@click="google.reload()"
								/>
							</template>
						</Alert>
					</div>

					<div v-else-if="failure" class="px-3.5 pb-3.5">
						<Alert class="dark:!bg-surface-gray-2" theme="red" :title="failure">
							<template #description>
								<template v-if="google.data.can_set_up">
									Connect again. If it is still not working, go to
									<a
										:href="GOOGLE_SETTINGS_DESK"
										target="_blank"
										rel="noopener"
										class="text-ink-gray-8 underline underline-offset-2 hover:text-ink-gray-9"
										>Google Settings</a
									>
									and check the client ID and secret, and that the callback URL
									below is in the OAuth client's Authorized redirect URIs.
								</template>
								<template v-else>
									Connect again. If it is still not working, ask your
									administrator to check Google Settings.
								</template>
							</template>
							<template #actions>
								<Button
									variant="ghost"
									label="Open in Desk"
									icon-right="lucide-external-link"
									@click="openLink(googleCalendarDesk(calendar?.name))"
								/>
							</template>
						</Alert>
					</div>

					<!-- Admins always see it; others until they connect, to send it to their admin. -->
					<div
						v-if="google.data.can_set_up || !connected"
						class="flex flex-col gap-1.5 px-3.5 pb-3.5"
					>
						<span class="flex flex-col gap-0.5">
							<span class="text-sm text-ink-gray-7">Callback URL</span>
							<span class="text-sm text-ink-gray-5">
								{{
									google.data.can_set_up
										? "Add it to the Authorized redirect URIs of your Google OAuth client (Google Cloud › APIs & Services › Credentials)."
										: "Your administrator adds it to the Authorized redirect URIs of the Google OAuth client (Google Cloud › APIs & Services › Credentials). Send it to them if Connect fails."
								}}
								Without it, Google refuses to connect calendars.
							</span>
						</span>
						<div class="flex min-w-0 items-center gap-1.5">
							<TextInput
								:model-value="google.data.redirect_uri"
								readonly
								aria-label="Callback URL"
								@focus="($event.target as HTMLInputElement).select()"
								class="min-w-0 flex-1"
							/>
							<CopyButton
								:text="google.data.redirect_uri"
								aria-label="Copy the callback URL"
							/>
						</div>
					</div>

					<div
						v-if="connected && open && calendar"
						class="flex flex-col gap-4 border-t border-outline-gray-2 px-3.5 py-3"
					>
						<div class="flex flex-col gap-0.5">
							<span class="text-sm text-ink-gray-5">Calendar</span>
							<span class="text-base text-ink-gray-8">{{ calendarLabel }}</span>
						</div>
						<label class="flex items-center justify-between gap-3">
							<span class="flex flex-col gap-0.5">
								<span class="text-base text-ink-gray-8"
									>Bring Google events in</span
								>
								<span class="text-sm text-ink-gray-5"
									>Your Google meetings count as busy when someone schedules an
									interview</span
								>
							</span>
							<Switch
								:model-value="calendar.pull"
								:disabled="saving"
								@update:model-value="setSync('pull', $event)"
							/>
						</label>
						<label class="flex items-center justify-between gap-3">
							<span class="flex flex-col gap-0.5">
								<span class="text-base text-ink-gray-8"
									>Send interviews to Google</span
								>
								<span class="text-sm text-ink-gray-5"
									>Interview invites go out from your calendar</span
								>
							</span>
							<Switch
								:model-value="calendar.push"
								:disabled="saving"
								@update:model-value="setSync('push', $event)"
							/>
						</label>
						<Alert
							v-if="syncError"
							class="dark:!bg-surface-gray-2"
							theme="red"
							:title="syncError"
						>
							<template #description>
								<template v-if="google.data.can_set_up">
									Connect again. If it is still not working, go to
									<a
										:href="GOOGLE_SETTINGS_DESK"
										target="_blank"
										rel="noopener"
										class="text-ink-gray-8 underline underline-offset-2 hover:text-ink-gray-9"
										>Google Settings</a
									>.
								</template>
								<template v-else>
									Connect again. If it is still not working, ask your
									administrator to check Google Settings.
								</template>
							</template>
							<template #actions>
								<Button
									label="Connect again"
									:loading="connecting"
									@click="connect"
								/>
								<Button
									variant="ghost"
									label="Open in Desk"
									icon-right="lucide-external-link"
									@click="openLink(googleCalendarDesk(calendar.name))"
								/>
							</template>
						</Alert>
						<div class="flex flex-wrap items-center gap-2">
							<Button
								label="Sync now"
								icon-left="lucide-refresh-cw"
								:loading="syncing"
								:disabled="!calendar.pull"
								@click="sync"
							/>
							<Button
								variant="ghost"
								label="Open in Desk"
								icon-right="lucide-external-link"
								@click="openLink(googleCalendarDesk(calendar.name))"
							/>
							<Button
								class="ml-auto"
								variant="ghost"
								theme="red"
								label="Disconnect"
								:loading="disconnecting"
								@click="disconnect"
							/>
						</div>
					</div>
				</div>
				<div v-if="appointment" class="flex flex-col">
					<div class="flex items-center gap-3 px-3.5 py-3">
						<button
							type="button"
							class="flex min-w-0 flex-1 items-center gap-3 text-left"
							:aria-expanded="appointmentOpen"
							@click="appointmentOpen = !appointmentOpen"
						>
							<img
								:src="FRAPPE_APPOINTMENT_LOGO"
								alt=""
								class="size-8 shrink-0 rounded-4"
							/>
							<span class="flex min-w-0 flex-1 flex-col gap-0.5">
								<span class="flex items-center gap-1.5">
									<span class="text-base font-medium text-ink-gray-9"
										>Frappe Appointment</span
									>
									<Badge theme="green" label="Installed" />
								</span>
								<span class="text-xs text-ink-gray-5"
									>Candidates book their own interview time through appointment
									groups. Their Google Meet or Zoom link is created
									automatically.</span
								>
							</span>
						</button>

						<Button
							variant="ghost"
							:icon="appointmentOpen ? 'lucide-chevron-up' : 'lucide-chevron-down'"
							:aria-label="appointmentOpen ? 'Hide details' : 'Show details'"
							@click="appointmentOpen = !appointmentOpen"
						/>
					</div>

					<div
						v-if="appointmentOpen"
						class="flex flex-col gap-3 border-t border-outline-gray-2 px-3.5 py-3"
					>
						<ol class="flex flex-col gap-3">
							<li
								v-for="(step, index) in appointmentSteps"
								:key="step.route"
								class="flex items-center gap-3"
							>
								<span
									class="flex size-5 shrink-0 items-center justify-center rounded-full bg-surface-gray-2 text-xs text-ink-gray-7"
									>{{ index + 1 }}</span
								>
								<span class="min-w-0 flex-1 text-sm text-ink-gray-7">{{
									step.text
								}}</span>
								<Button
									v-if="step.shown"
									variant="ghost"
									:label="step.label"
									icon-right="lucide-arrow-right"
									@click="openSetup(step.route)"
								/>
							</li>
						</ol>
						<div v-if="canCreateGroup" class="flex">
							<Button
								label="New appointment group"
								icon-left="lucide-plus"
								@click="newAppointmentGroup"
							/>
						</div>
					</div>
				</div>
				<div v-if="commentXt" class="flex items-center gap-3 px-3.5 py-3">
					<img :src="FRAPPE_COMMENT_XT_LOGO" alt="" class="size-8 shrink-0 rounded-4" />
					<span class="flex min-w-0 flex-1 flex-col gap-0.5">
						<span class="flex items-center gap-1.5">
							<span class="text-base font-medium text-ink-gray-9"
								>Frappe Comment Xt</span
							>
							<Badge theme="green" label="Installed" />
						</span>
						<span class="text-xs text-ink-gray-5"
							>Notes on a candidate take replies, and each note keeps the visibility
							set in Desk: everyone, mentioned users or only the writer.</span
						>
					</span>
				</div>
			</div>
		</SettingsSection>
		<SettingsSection
			v-if="available.length"
			title="Available"
			description="Open-source apps that add more to Next Hire. Install one on your site and it moves to Installed."
		>
			<div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
				<div
					v-for="item in available"
					:key="item.name"
					class="flex flex-col gap-3 rounded-4 border border-dashed border-outline-gray-2 p-3"
				>
					<span class="flex items-center gap-2.5">
						<img :src="item.logo" alt="" class="size-8 shrink-0 rounded-4" />
						<span class="text-base font-medium text-ink-gray-9">{{ item.name }}</span>
					</span>
					<p class="flex-1 text-sm text-ink-gray-6">{{ item.text }}</p>
					<Button
						class="self-start"
						label="Get the app"
						icon-right="lucide-external-link"
						@click="openLink(item.repo)"
					/>
				</div>
			</div>
		</SettingsSection>
	</SettingsPage>
</template>
