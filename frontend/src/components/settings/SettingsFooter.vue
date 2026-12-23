<script setup lang="ts">
import { computed } from "vue";
import { Button } from "frappe-ui";

/**
 * The bar under a settings panel: Cancel and Save changes on the right, and on the left
 * "Unsaved changes" while there are edits, or else the optional note.
 */
const props = withDefaults(
	defineProps<{
		note?: string;
		editable?: boolean;
		changed?: boolean;
		ready?: boolean;
		saving?: boolean;
		error?: string | null;
	}>(),
	{ note: "", editable: false, changed: false, ready: true, saving: false, error: null }
);
const emit = defineEmits<{ cancel: []; save: [] }>();

const text = computed(() => (props.editable && props.changed ? "Unsaved changes" : props.note));
</script>

<template>
	<div
		class="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-outline-gray-1 px-4 py-3 sm:px-6"
	>
		<span v-if="error" class="min-w-0 flex-1 text-sm text-ink-red-7" role="alert">{{
			error
		}}</span>
		<span v-else class="text-sm text-ink-gray-5" aria-live="polite">{{ text }}</span>
		<div v-if="editable" class="ml-auto flex gap-2">
			<Button label="Cancel" :disabled="!changed || saving" @click="emit('cancel')" />
			<Button
				variant="solid"
				label="Save changes"
				:loading="saving"
				:disabled="!changed || !ready"
				@click="emit('save')"
			/>
		</div>
	</div>
</template>
