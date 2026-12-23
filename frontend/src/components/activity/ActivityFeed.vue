<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import {
	Badge,
	Button,
	call,
	Dropdown,
	Spinner,
	TabButtons,
	toast,
	type DropdownOptions,
} from "frappe-ui";
import UserAvatar from "../UserAvatar.vue";
import EmptyState from "../state/EmptyState.vue";
import SkeletonList from "../skeleton/SkeletonList.vue";
import StatusBadge from "../StatusBadge.vue";
import EmailCard from "./EmailCard.vue";
import NoteEditor from "./NoteEditor.vue";
import { DocType } from "../../constants";
import { boot } from "../../data/boot";
import { showError } from "../../data/notify";
import { daysAgo, parseDate, shortDate, timeLabel } from "../../data/format";
import { stripTags } from "../../data/html";
import { useQueryState } from "../../data/query";
import { useCachedCall } from "../../data/call";
import {
	RESULT_THEMES,
	type Activity,
	type ActivityCategories,
	type ActivityItem,
	type Email,
	type EmailReply,
} from "../../data/activity";
import type { DocTypeName } from "../../constants";

const props = withDefaults(
	defineProps<{
		doctype: DocTypeName;
		name: string;
		method: string;
		subjectName: string;
		categories: ActivityCategories;
		emptyDescription?: string;
		refreshKey: number;
		/** Emails show Reply and Reply all. */
		canReply?: boolean;
	}>(),
	{ emptyDescription: undefined, canReply: true }
);
const emit = defineEmits<{ reply: [reply: EmailReply] }>();

const LIMIT = 50;
const category = useQueryState("activity", "all", Object.keys(props.categories));
const categoryOptions = Object.entries(props.categories).map(([value, { label }]) => ({
	label,
	value,
}));

const activity = useCachedCall<Activity>(props.method, () => ({
	name: props.name,
	limit: LIMIT,
	kinds:
		category.value === "all"
			? undefined
			: JSON.stringify(props.categories[category.value].kinds),
}));
watch(
	() => props.refreshKey,
	() => activity.reload()
);

const HIGHLIGHT_MS = 2500;
const linkedNote = useQueryState("note");
const highlightedNote = ref("");
let shownNote = "";
let highlightTimer: ReturnType<typeof setTimeout> | undefined;
watch(
	[linkedNote, () => activity.data],
	([note]) => {
		if (!note || note === shownNote) return;
		const element = document.querySelector(`[data-note="${CSS.escape(note)}"]`);
		if (!element) return;
		shownNote = note;
		element.scrollIntoView({ block: "center", behavior: "smooth" });
		highlightedNote.value = note;
		clearTimeout(highlightTimer);
		highlightTimer = setTimeout(() => (highlightedNote.value = ""), HIGHLIGHT_MS);
	},
	{ flush: "post", immediate: true }
);
onBeforeUnmount(() => clearTimeout(highlightTimer));

const ICONS: Record<ActivityItem["kind"], string> = {
	applied: "lucide-file-text",
	status: "lucide-arrow-right-left",
	stage: "lucide-milestone",
	note: "lucide-sticky-note",
	email: "lucide-mail",
	interview: "lucide-calendar",
	feedback: "lucide-message-square-text",
	offer: "lucide-file-signature",
	created: "lucide-file-plus-2",
	approval: "lucide-badge-check",
	submitted: "lucide-stamp",
	change: "lucide-pencil",
};

const APPROVAL_EVENTS: Record<
	Extract<ActivityItem, { kind: "approval" }>["event"],
	{
		icon: string;
		action: string;
		badge: { label: string; theme: "amber" | "green" | "red" } | null;
	}
> = {
	Requested: {
		icon: "lucide-send",
		action: "sent it for approval",
		badge: { label: "Pending approval", theme: "amber" },
	},
	Approved: {
		icon: "lucide-check",
		action: "approved it",
		badge: { label: "Approved", theme: "green" },
	},
	"Sent back": {
		icon: "lucide-undo-2",
		action: "sent it back",
		badge: { label: "Sent back", theme: "red" },
	},
	Restarted: {
		icon: "lucide-rotate-ccw",
		action: "changed it, so the approval started again",
		badge: null,
	},
	Withdrawn: {
		icon: "lucide-ban",
		action: "withdrew the offer",
		badge: { label: "Withdrawn", theme: "red" },
	},
};
/** "2 added, 1 changed": a table's rows in one save. */
function rowChanges(table: { added: number; removed: number; changed: number }): string {
	return [
		table.added && `${table.added} added`,
		table.removed && `${table.removed} removed`,
		table.changed && `${table.changed} changed`,
	]
		.filter(Boolean)
		.join(", ");
}
function icon(item: ActivityItem): string {
	return item.kind === "approval" ? APPROVAL_EVENTS[item.event].icon : ICONS[item.kind];
}

function actor(item: ActivityItem): string {
	if (item.kind === "applied") return props.subjectName;
	if (item.kind === "email" && !item.sent) return item.sender ?? props.subjectName;
	return (item.by && activity.data?.people[item.by]?.full_name) || item.by || "Someone";
}

function actorImage(item: ActivityItem): string | undefined {
	if (item.kind === "applied" || !item.by) return undefined;
	return activity.data?.people[item.by]?.image ?? undefined;
}

function action(item: ActivityItem): string {
	switch (item.kind) {
		case "applied":
			return "applied";
		case "status":
			return "changed the status";
		case "stage":
			return "moved the candidate";
		case "note":
			return "added a note";
		case "email":
			return item.sent ? "sent an email" : "replied by email";
		case "interview":
			return `scheduled ${item.title || "an interview"}`;
		case "feedback":
			return `gave feedback for ${item.title || "an interview"}`;
		case "offer":
			return "created an offer";
		case "created":
			return "made the offer";
		case "change":
			return "changed the offer";
		case "approval":
			return (
				APPROVAL_EVENTS[item.event].action +
				(item.step_name && item.event === "Approved" ? ` as ${item.step_name}` : "") +
				(item.step_name && item.event === "Sent back" ? ` at ${item.step_name}` : "")
			);
		case "submitted":
			return "submitted the offer";
	}
}

function dayLabel(value: string): string {
	const days = daysAgo(value);
	if (days === 0) return "Today";
	if (days === 1) return "Yesterday";
	return shortDate(value);
}

const groups = computed(() => {
	const groups: { label: string; items: ActivityItem[] }[] = [];
	for (const item of activity.data?.items ?? []) {
		const label = dayLabel(item.on);
		const last = groups.at(-1);
		if (last?.label === label) last.items.push(item);
		else groups.push({ label, items: [item] });
	}
	return groups;
});

function emailSender(email: Email): string {
	if (email.sent && email.by)
		return activity.data?.people[email.by]?.full_name ?? email.sender ?? "";
	return email.sender ?? props.subjectName;
}
function emailSenderImage(email: Email): string | undefined {
	return email.sent && email.by
		? activity.data?.people[email.by]?.image ?? undefined
		: undefined;
}
type Note = Extract<ActivityItem, { kind: "note" }>;
const NOTE_API = "next_hire.api.candidate.";
const draft = ref("");
const savingNote = ref(false);
const editing = ref<string | null>(null);
const editDraft = ref("");
const savingEdit = ref(false);
const confirmingDelete = ref<string | null>(null);
const deleting = ref<string | null>(null);

function isBlank(html: string): boolean {
	return !stripTags(html)
		.replace(/&nbsp;/g, "")
		.trim();
}

async function addNote() {
	if (isBlank(draft.value) || savingNote.value) return;
	savingNote.value = true;
	try {
		await call("frappe.desk.form.utils.add_comment", {
			reference_doctype: props.doctype,
			reference_name: props.name,
			content: draft.value,
			// Frappe fills in the author from the session (the API still requires the parameter)
			comment_email: "",
			comment_by: boot.fullName,
		});
		draft.value = "";
		toast.success("Note added");
		await activity.reload();
	} catch (error) {
		showError(error, "Could not add the note");
	} finally {
		savingNote.value = false;
	}
}

function startEdit(note: Note) {
	confirmingDelete.value = null;
	editing.value = note.name;
	editDraft.value = note.html;
}

async function saveEdit(note: Note) {
	if (isBlank(editDraft.value) || savingEdit.value) return;
	savingEdit.value = true;
	try {
		await call(NOTE_API + "update_note", { name: note.name, content: editDraft.value });
		editing.value = null;
		toast.success("Note updated");
		await activity.reload();
	} catch (error) {
		showError(error, "Could not update the note");
	} finally {
		savingEdit.value = false;
	}
}

async function deleteNote(note: Note) {
	deleting.value = note.name;
	try {
		await call(NOTE_API + "delete_note", { name: note.name });
		confirmingDelete.value = null;
		toast.success("Note deleted");
		await activity.reload();
	} catch (error) {
		showError(error, "Could not delete the note");
	} finally {
		deleting.value = null;
	}
}

function noteActions(note: Note): DropdownOptions {
	const actions: DropdownOptions = [];
	if (note.can_edit) {
		actions.push({ label: "Edit", icon: "lucide-pencil", onClick: () => startEdit(note) });
	}
	if (note.can_delete) {
		actions.push({
			label: "Delete",
			icon: "lucide-trash-2",
			theme: "red",
			onClick: () => {
				editing.value = null;
				confirmingDelete.value = note.name;
			},
		});
	}
	return actions;
}

function time(value: string): string {
	return timeLabel(parseDate(value).toTimeString().slice(0, 5));
}
</script>

<template>
	<div class="flex flex-col gap-4">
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

		<div class="flex flex-col gap-4">
			<div class="flex flex-col gap-2 rounded-4 border border-outline-gray-2 px-3 py-2">
				<NoteEditor
					v-model="draft"
					label="Note"
					placeholder="Add a note for the hiring team. Type @ to mention someone."
					@submit="addNote"
				/>
				<Button
					class="self-end"
					variant="solid"
					label="Save note"
					:loading="savingNote"
					:disabled="isBlank(draft)"
					@click="addNote"
				/>
			</div>

			<div class="flex min-w-0 flex-col gap-4">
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
								: `No ${categories[category].label.toLowerCase()} yet`
						"
						:description="
							category === 'all'
								? emptyDescription ?? 'Notes and emails show here.'
								: 'Pick All to see everything that happened.'
						"
					/>
				</div>

				<div
					v-else
					class="flex flex-col gap-5 transition-opacity"
					:class="activity.refreshing ? 'opacity-50' : ''"
				>
					<section
						v-for="group in groups"
						:key="group.label"
						class="flex flex-col gap-3"
					>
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
									<span :class="icon(item)" class="size-3.5" />
								</span>
								<div class="flex min-w-0 flex-1 flex-col gap-2">
									<p
										v-if="item.kind !== 'email'"
										class="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-ink-gray-6"
									>
										<UserAvatar
											:label="actor(item)"
											:image="actorImage(item)"
											size="xs"
										/>
										<span class="font-medium text-ink-gray-9">{{
											actor(item)
										}}</span>
										{{ action(item) }}
										<template v-if="item.kind === 'status'">
											<StatusBadge
												:doctype="DocType.JOB_APPLICANT"
												:status="item.from"
											/>
											<span
												class="lucide-arrow-right size-3"
												aria-label="to"
											/>
											<StatusBadge
												:doctype="DocType.JOB_APPLICANT"
												:status="item.to"
											/>
										</template>
										<template v-else-if="item.kind === 'stage'">
											<Badge theme="gray" :label="item.from" />
											<span
												class="lucide-arrow-right size-3"
												aria-label="to"
											/>
											<Badge theme="gray" :label="item.to" />
										</template>
										<StatusBadge
											v-else-if="item.kind === 'offer'"
											:doctype="DocType.JOB_OFFER"
											:status="item.status"
										/>
										<Badge
											v-else-if="
												item.kind === 'approval' &&
												APPROVAL_EVENTS[item.event].badge
											"
											:theme="APPROVAL_EVENTS[item.event].badge!.theme"
											:label="APPROVAL_EVENTS[item.event].badge!.label"
										/>
										<span class="text-xs text-ink-gray-5"
											>· {{ time(item.on) }}</span
										>
										<span
											v-if="item.kind === 'note' && item.edited"
											class="text-xs text-ink-gray-5"
											>· Edited</span
										>
										<Dropdown
											v-if="
												item.kind === 'note' &&
												editing !== item.name &&
												noteActions(item).length
											"
											:options="noteActions(item)"
											class="ms-auto"
										>
											<Button
												variant="ghost"
												size="sm"
												icon="lucide-ellipsis"
												aria-label="Note actions"
											/>
										</Dropdown>
									</p>

									<div
										v-if="
											item.kind === 'feedback' && (item.result || item.text)
										"
										class="flex flex-col gap-1.5 rounded-4 bg-surface-gray-1 px-3 py-2"
									>
										<span class="flex items-center gap-2">
											<Badge
												v-if="item.result"
												:theme="RESULT_THEMES[item.result] ?? 'gray'"
												:label="item.result"
											/>
											<span
												v-if="item.rating"
												class="text-sm tabular-nums text-ink-gray-7"
												>{{ item.rating }} / 5</span
											>
										</span>
										<p v-if="item.text" class="text-p-sm text-ink-gray-7">
											{{ item.text }}
										</p>
									</div>

									<EmailCard
										v-else-if="item.kind === 'email'"
										:email="item"
										:sender="emailSender(item)"
										:sender-image="emailSenderImage(item)"
										:can-reply="canReply"
										@reply="(all) => emit('reply', { email: item, all })"
									/>

									<div
										v-else-if="item.kind === 'note' && editing === item.name"
										class="flex flex-col gap-2 rounded-4 border border-outline-gray-2 px-3 py-2"
									>
										<NoteEditor
											v-model="editDraft"
											label="Edit note"
											autofocus
											@submit="saveEdit(item)"
										/>
										<span class="flex justify-end gap-2">
											<Button label="Cancel" @click="editing = null" />
											<Button
												variant="solid"
												label="Save"
												:loading="savingEdit"
												:disabled="isBlank(editDraft)"
												@click="saveEdit(item)"
											/>
										</span>
									</div>

									<template v-else-if="item.kind === 'note'">
										<!-- eslint-disable vue/no-v-html -->
										<div
											:data-note="item.name"
											class="prose prose-sm max-w-none rounded-4 border px-3 py-2 text-ink-gray-7 transition-colors duration-500"
											:class="
												item.name === highlightedNote
													? 'note-blink border-outline-blue-3 bg-surface-blue-1'
													: 'border-outline-gray-1'
											"
											v-html="item.html"
										/>
										<!-- eslint-enable vue/no-v-html -->
										<span
											v-if="confirmingDelete === item.name"
											class="flex items-center justify-end gap-2"
										>
											<span class="text-sm text-ink-gray-7"
												>Delete this note?</span
											>
											<Button
												label="Cancel"
												@click="confirmingDelete = null"
											/>
											<Button
												variant="solid"
												theme="red"
												label="Delete"
												:loading="deleting === item.name"
												@click="deleteNote(item)"
											/>
										</span>
									</template>

									<ul
										v-else-if="item.kind === 'change'"
										class="flex flex-col gap-1 text-sm text-ink-gray-7"
									>
										<li
											v-for="field in item.fields"
											:key="field.label"
											class="flex flex-wrap items-center gap-x-1.5"
										>
											<span class="text-ink-gray-5">{{ field.label }}</span>
											<span>{{ field.from ?? "Not set" }}</span>
											<span
												class="lucide-arrow-right size-3 text-ink-gray-5"
												aria-label="to"
											/>
											<span class="font-medium text-ink-gray-9">{{
												field.to ?? "Not set"
											}}</span>
										</li>
										<li v-for="table in item.rows" :key="table.label">
											<span class="text-ink-gray-5">{{ table.label }}</span>
											{{ rowChanges(table) }}
										</li>
									</ul>

									<template v-else-if="item.kind === 'approval'">
										<p v-if="item.changes" class="text-sm text-ink-gray-6">
											Changed: {{ item.changes }}
										</p>
										<p
											v-if="item.note"
											class="rounded-4 border border-outline-gray-1 px-3 py-2 text-p-sm text-ink-gray-7"
										>
											{{ item.note }}
										</p>
									</template>

									<p
										v-else-if="item.kind === 'interview' && item.date"
										class="text-sm text-ink-gray-6"
									>
										On {{ shortDate(item.date)
										}}<template v-if="item.from_time">
											at {{ timeLabel(item.from_time) }}</template
										>
									</p>
								</div>
							</li>
						</ol>
					</section>
					<p
						v-if="(activity.data?.items.length ?? 0) >= LIMIT"
						class="text-sm text-ink-gray-5"
					>
						Showing the latest {{ LIMIT }} items.
					</p>
				</div>
			</div>
		</div>
	</div>
</template>

<style scoped>
.note-blink {
	animation: note-blink 0.6s ease-in-out 0.3s 3;
}
@keyframes note-blink {
	50% {
		box-shadow: 0 0 0 3px var(--outline-blue-2);
		border-color: var(--outline-blue-5);
	}
}
@media (prefers-reduced-motion: reduce) {
	.note-blink {
		animation: none;
	}
}
</style>
