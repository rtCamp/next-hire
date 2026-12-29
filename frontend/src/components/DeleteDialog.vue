<script setup lang="ts">
import { computed, ref } from "vue";
import { Button, Dialog, call, toast } from "frappe-ui";
import type { DocTypeName } from "../constants";
import { plural } from "../data/format";
import { showError } from "../data/notify";
import { deleteRecords } from "../data/records";

// Asks, then deletes candidates or jobs. One record goes through `frappe.client.delete`,
// so its error says what still links to it; several through Desk's `delete_items`
// (`deleteRecords`). Both check each record's permission and run its hooks.
const props = defineProps<{
	doctype: DocTypeName;
	names: string[];
	/** One record, for "3 candidates": candidate. */
	noun: string;
	/** What the one record is called, for "Delete Rahul Verma?". */
	label?: string;
	labels?: Record<string, string>;
	/** What else goes with a record, and what keeps it. */
	description: string;
}>();
const open = defineModel<boolean>("open", { required: true });
/** The records deleted, and the ones kept. */
const emit = defineEmits<{ deleted: [deleted: string[], kept: string[]] }>();

const running = ref(false);
const listed = computed(() => props.names.map((name) => props.labels?.[name] || name).join(", "));
const title = computed(() =>
	props.names.length === 1 && props.label
		? `Delete ${props.label}?`
		: `Delete ${plural(props.names.length, props.noun)}?`
);

async function run() {
	const names = [...props.names];
	running.value = true;
	try {
		let kept: string[];
		if (names.length === 1) {
			await call("frappe.client.delete", { doctype: props.doctype, name: names[0] });
			kept = [];
		} else {
			kept = await deleteRecords(props.doctype, names);
		}
		const deleted = names.filter((name) => !kept.includes(name));
		if (deleted.length) toast.success(`Deleted ${plural(deleted.length, props.noun)}`);
		if (kept.length)
			showError(
				`Could not delete ${kept.join(", ")}. A record that others still link to is kept.`,
				`Could not delete some ${props.noun}s`
			);
		open.value = false;
		emit("deleted", deleted, kept);
	} catch (error) {
		showError(error, `Could not delete the ${props.noun}`);
		// A batch can fail after earlier ones went through: the page reloads what is left.
		if (names.length > 1) emit("deleted", [], names);
	} finally {
		running.value = false;
	}
}
</script>

<template>
	<Dialog v-model:open="open" :title="title" :dismissible="!running">
		<Dialog.Description class="-mt-2 text-p-base text-ink-gray-6">
			{{ description }} This action cannot be undone.
		</Dialog.Description>
		<p v-if="names.length > 1" class="mt-2 truncate text-p-sm text-ink-gray-5" :title="listed">
			{{ listed }}
		</p>

		<template #actions>
			<div class="flex justify-end gap-2">
				<Button label="Cancel" :disabled="running" @click="open = false" />
				<Button
					variant="solid"
					theme="red"
					label="Delete"
					:loading="running"
					@click="run"
				/>
			</div>
		</template>
	</Dialog>
</template>
