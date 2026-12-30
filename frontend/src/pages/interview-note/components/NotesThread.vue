<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { Button, call, toast } from "frappe-ui";
import NoteEditor from "../../../components/notes/NoteEditor.vue";
import NoteItem from "../../../components/notes/NoteItem.vue";
import { DocType } from "../../../constants";
import { boot } from "../../../data/boot";
import { stripTags } from "../../../data/html";
import type { Note, NoteTarget } from "../../../data/notes";
import { reopened } from "../../../data/notifications";
import { showError } from "../../../data/notify";
import type { Person } from "../../../data/people";
import { useQueryState } from "../../../data/query";

const props = defineProps<{
	record: string;
	notes: Note[];
	people: Record<string, Person> | undefined;
}>();
const emit = defineEmits<{ changed: [] }>();

const target = computed<NoteTarget>(() => ({
	doctype: DocType.INTERVIEW_NOTES,
	name: props.record,
	api: "next_hire.api.interview_notes.",
	link: (note) => ({ name: "InterviewNote", params: { name: props.record }, query: { note } }),
	noun: "comment",
}));
// A linked note scrolls into view and blinks; reopening its notification shows it again.
const HIGHLIGHT_MS = 2500;
const linkedNote = useQueryState("note");
const highlighted = ref("");
let shownNote = "";
let highlightTimer: ReturnType<typeof setTimeout> | undefined;
function showLinkedNote(note: string) {
	if (!note || note === shownNote) return;
	const element = document.querySelector(`[data-note="${CSS.escape(note)}"]`);
	if (!element) return;
	shownNote = note;
	element.scrollIntoView({ block: "center", behavior: "smooth" });
	highlighted.value = note;
	clearTimeout(highlightTimer);
	highlightTimer = setTimeout(() => (highlighted.value = ""), HIGHLIGHT_MS);
}
// The notes are already loaded when the thread mounts.
onMounted(() => showLinkedNote(linkedNote.value));
watch([linkedNote, () => props.notes], ([note]) => showLinkedNote(note), { flush: "post" });
watch(reopened, () => {
	shownNote = "";
	showLinkedNote(linkedNote.value);
});
onBeforeUnmount(() => clearTimeout(highlightTimer));

const draft = ref("");
const saving = ref(false);

function isBlank(html: string): boolean {
	return !stripTags(html)
		.replace(/&nbsp;/g, "")
		.trim();
}

async function add() {
	if (isBlank(draft.value) || saving.value) return;
	saving.value = true;
	try {
		await call("frappe.desk.form.utils.add_comment", {
			reference_doctype: DocType.INTERVIEW_NOTES,
			reference_name: props.record,
			content: draft.value,
			// Frappe fills in the author from the session (the API still requires the parameter).
			comment_email: "",
			comment_by: boot.fullName,
		});
		draft.value = "";
		toast.success("Comment added");
		emit("changed");
	} catch (error) {
		showError(error, "Could not add the comment");
	} finally {
		saving.value = false;
	}
}
</script>

<template>
	<div class="flex flex-col gap-4">
		<div class="flex flex-col gap-2 rounded-4 border border-outline-gray-2 px-3 py-2">
			<NoteEditor
				v-model="draft"
				label="Comment"
				placeholder="Add a comment about this interview. Type @ to mention someone."
				@submit="add"
			/>
			<Button
				class="self-end"
				variant="solid"
				label="Comment"
				:loading="saving"
				:disabled="isBlank(draft)"
				@click="add"
			/>
		</div>

		<p v-if="!notes.length" class="text-sm text-ink-gray-5">No comments yet.</p>
		<div v-else class="flex flex-col gap-4">
			<NoteItem
				v-for="note in notes"
				:key="note.name"
				:note="note"
				:target="target"
				:people="people"
				:highlighted="highlighted"
				@changed="emit('changed')"
			/>
		</div>
	</div>
</template>
