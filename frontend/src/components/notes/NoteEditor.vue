<script setup lang="ts">
import { CommentKit, Editor, EditorContent, SuggestionExtension } from "frappe-ui/editor";
import MentionList from "./MentionList.vue";
import type { Person } from "../../data/people";
import { searchMentions } from "../../data/mentions";

withDefaults(
	defineProps<{
		label: string;
		placeholder?: string;
		autofocus?: boolean;
	}>(),
	{ placeholder: "", autofocus: false }
);
const emit = defineEmits<{ submit: [] }>();
const value = defineModel<string>({ required: true });

const extensions = [
	// The mention node only: the @ menu below searches users on the server.
	CommentKit.configure({
		heading: false,
		image: false,
		video: false,
		attachment: false,
		emoji: false,
		tag: false,
	}),
	SuggestionExtension.configure<Person>({
		name: "userMention",
		trigger: "@",
		allowedPrefixes: [" ", " ", "("],
		// The menu opens at once and shows the search's progress (`mentionSearch`).
		items: (query: string) => {
			searchMentions(query);
			return [];
		},
		listComponent: MentionList,
		command: ({ editor, item, range }) => {
			editor
				.chain()
				.focus()
				.insertContentAt(range, [
					{ type: "mention", attrs: { id: item.user, label: item.full_name } },
					{ type: "text", text: " " },
				])
				.run();
		},
	}),
];

function onKeydown(event: KeyboardEvent) {
	if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
		event.preventDefault();
		emit("submit");
	}
}
</script>

<template>
	<Editor
		v-model="value"
		:extensions="extensions"
		:placeholder="placeholder"
		:autofocus="autofocus"
	>
		<EditorContent
			role="textbox"
			aria-multiline="true"
			:aria-label="label"
			class="prose prose-sm max-h-64 min-h-16 max-w-none overflow-y-auto"
			@keydown="onKeydown"
		/>
	</Editor>
</template>
