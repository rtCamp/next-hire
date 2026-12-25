<script setup lang="ts">
import { computed, ref } from "vue";
import { useRouter } from "vue-router";
import { Button, call, Dropdown, toast, type DropdownOptions } from "frappe-ui";
import UserAvatar from "../UserAvatar.vue";
import NoteEditor from "./NoteEditor.vue";
import { DocType, type DocTypeName } from "../../constants";
import { boot } from "../../data/boot";
import { copyText } from "../../data/clipboard";
import { showError } from "../../data/notify";
import { parseDate, timeLabel } from "../../data/format";
import { stripTags } from "../../data/html";
import type { Person } from "../../data/people";
import type { Note } from "../../data/activity";

// frappe_comment_xt's Desk timeline stops replies at this depth too.
const MAX_DEPTH = 7;
const NOTE_API = "next_hire.api.candidate.";
// The page a note's "Copy link" opens, by the record it is on.
const NOTE_PAGES: Partial<Record<DocTypeName, string>> = {
	[DocType.JOB_APPLICANT]: "Candidate",
	[DocType.JOB_OFFER]: "Offer",
};

const props = withDefaults(
	defineProps<{
		note: Note;
		/** The record the note is on: its replies go there, and its link opens its page. */
		doctype: DocTypeName;
		name: string;
		people: Record<string, Person> | undefined;
		highlighted: string;
		depth?: number;
	}>(),
	{ depth: 0 }
);
const emit = defineEmits<{ changed: [] }>();
const router = useRouter();

const editing = ref(false);
const editDraft = ref("");
const savingEdit = ref(false);
const confirmingDelete = ref(false);
const deleting = ref(false);
const replying = ref(false);
const replyDraft = ref("");
const savingReply = ref(false);

const author = computed(
	() => (props.note.by && props.people?.[props.note.by]?.full_name) || props.note.by || "Someone"
);
const canReply = computed(() => boot.frappeCommentXt && props.depth < MAX_DEPTH);
const replyCount = computed(() => countReplies(props.note));

function countReplies(note: Note): number {
	return (note.replies ?? []).reduce((total, reply) => total + 1 + countReplies(reply), 0);
}

function isBlank(html: string): boolean {
	return !stripTags(html)
		.replace(/&nbsp;/g, "")
		.trim();
}

function time(value: string): string {
	return timeLabel(parseDate(value).toTimeString().slice(0, 5));
}

const actions = computed<DropdownOptions>(() => {
	const options: DropdownOptions = [
		{ label: "Copy link", icon: "lucide-link", onClick: copyLink },
	];
	if (props.note.can_edit) {
		options.push({ label: "Edit", icon: "lucide-pencil", onClick: startEdit });
	}
	if (props.note.can_delete) {
		options.push({
			label: "Delete",
			icon: "lucide-trash-2",
			theme: "red",
			onClick: () => {
				editing.value = false;
				confirmingDelete.value = true;
			},
		});
	}
	return options;
});

async function copyLink() {
	const path = router.resolve({
		name: NOTE_PAGES[props.doctype] ?? "Candidate",
		params: { name: props.name },
		query: { tab: "activity", activity: "notes", note: props.note.name },
	}).href;
	const url = new URL(path, window.location.origin).toString();
	if (await copyText(url)) toast.success("Link copied");
	else showError(`Could not copy. The link is ${url}`, "Could not copy");
}

function startEdit() {
	confirmingDelete.value = false;
	editing.value = true;
	editDraft.value = props.note.html;
}

async function saveEdit() {
	if (isBlank(editDraft.value) || savingEdit.value) return;
	savingEdit.value = true;
	try {
		await call(NOTE_API + "update_note", { name: props.note.name, content: editDraft.value });
		editing.value = false;
		toast.success(props.depth ? "Reply updated" : "Note updated");
		emit("changed");
	} catch (error) {
		showError(error, "Could not update the note");
	} finally {
		savingEdit.value = false;
	}
}

async function deleteNote() {
	deleting.value = true;
	try {
		await call(NOTE_API + "delete_note", { name: props.note.name });
		confirmingDelete.value = false;
		toast.success(props.depth ? "Reply deleted" : "Note deleted");
		emit("changed");
	} catch (error) {
		showError(error, "Could not delete the note");
	} finally {
		deleting.value = false;
	}
}

async function addReply() {
	if (isBlank(replyDraft.value) || savingReply.value) return;
	savingReply.value = true;
	try {
		await call("frappe.desk.form.utils.add_comment", {
			reference_doctype: props.doctype,
			reference_name: props.name,
			content: replyDraft.value,
			custom_reply_to: props.note.name,
			// Frappe fills in the author from the session (the API still requires the parameter)
			comment_email: "",
			comment_by: boot.fullName,
		});
		replyDraft.value = "";
		replying.value = false;
		toast.success("Reply added");
		emit("changed");
	} catch (error) {
		showError(error, "Could not add the reply");
	} finally {
		savingReply.value = false;
	}
}
</script>

<template>
	<div class="flex min-w-0 flex-col gap-2">
		<p class="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-ink-gray-6">
			<UserAvatar :label="author" :image="people?.[note.by]?.image ?? undefined" size="xs" />
			<span class="font-medium text-ink-gray-9">{{ author }}</span>
			{{ depth ? "replied" : "added a note" }}
			<span class="text-xs text-ink-gray-5">· {{ time(note.on) }}</span>
			<span v-if="note.edited" class="text-xs text-ink-gray-5">· Edited</span>
			<span v-if="!editing" class="ms-auto flex items-center gap-1">
				<Button
					v-if="canReply && !replying"
					variant="ghost"
					size="sm"
					icon-left="lucide-reply"
					label="Reply"
					@click="replying = true"
				/>
				<Dropdown :options="actions">
					<Button
						variant="ghost"
						size="sm"
						icon="lucide-ellipsis"
						:aria-label="depth ? 'Reply actions' : 'Note actions'"
					/>
				</Dropdown>
			</span>
		</p>

		<div
			v-if="editing"
			class="flex flex-col gap-2 rounded-4 border border-outline-gray-2 px-3 py-2"
		>
			<NoteEditor
				v-model="editDraft"
				:label="depth ? 'Edit reply' : 'Edit note'"
				autofocus
				@submit="saveEdit"
			/>
			<span class="flex justify-end gap-2">
				<Button label="Cancel" @click="editing = false" />
				<Button
					variant="solid"
					label="Save"
					:loading="savingEdit"
					:disabled="isBlank(editDraft)"
					@click="saveEdit"
				/>
			</span>
		</div>
		<div
			v-else
			:data-note="note.name"
			class="prose prose-sm max-w-none rounded-4 border px-3 py-2 text-ink-gray-7 transition-colors duration-500"
			:class="
				note.name === highlighted
					? 'note-blink border-outline-blue-3 bg-surface-blue-1'
					: 'border-outline-gray-1'
			"
			v-html="note.html"
		/>

		<span v-if="confirmingDelete" class="flex items-center justify-end gap-2">
			<span class="text-sm text-ink-gray-7">
				<template v-if="replyCount">
					Delete this {{ depth ? "reply" : "note" }} and its
					{{ replyCount === 1 ? "reply" : `${replyCount} replies` }}?
				</template>
				<template v-else>Delete this {{ depth ? "reply" : "note" }}?</template>
			</span>
			<Button label="Cancel" @click="confirmingDelete = false" />
			<Button
				variant="solid"
				theme="red"
				label="Delete"
				:loading="deleting"
				@click="deleteNote"
			/>
		</span>

		<div
			v-if="note.replies?.length || replying"
			class="ms-3 flex flex-col gap-3 border-s border-outline-gray-2 ps-3"
		>
			<NoteItem
				v-for="reply in note.replies"
				:key="reply.name"
				:note="reply"
				:doctype="doctype"
				:name="name"
				:people="people"
				:highlighted="highlighted"
				:depth="depth + 1"
				@changed="emit('changed')"
			/>
			<div
				v-if="replying"
				class="flex flex-col gap-2 rounded-4 border border-outline-gray-2 px-3 py-2"
			>
				<NoteEditor
					v-model="replyDraft"
					label="Reply"
					placeholder="Write a reply. Type @ to mention someone."
					autofocus
					@submit="addReply"
				/>
				<span class="flex justify-end gap-2">
					<Button
						label="Cancel"
						@click="
							replying = false;
							replyDraft = '';
						"
					/>
					<Button
						variant="solid"
						label="Reply"
						:loading="savingReply"
						:disabled="isBlank(replyDraft)"
						@click="addReply"
					/>
				</span>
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
