<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Badge, Button, call, Dialog, Spinner, TextInput, toast } from "frappe-ui";
import RecordFormBody from "../settings/RecordFormBody.vue";
import BookingPanelNote from "../BookingPanelNote.vue";
import { DocType, SCHEDULER_LINK } from "../../constants";
import SettingsField from "../settings/SettingsField.vue";
import { refreshAll } from "../../data/call";
import { showError } from "../../data/notify";
import {
	AMEND_RECORD,
	CANCEL_RECORD,
	fetchFrom,
	SAVE_RECORD,
	SUBMIT_RECORD,
	useRecordEditor,
	useRecordForm,
} from "../../data/records";
import { RECORD_STATES, type RecordState } from "../../data/records";
import { useFormScript } from "../../data/formScripts";

const props = defineProps<{
	doctype: string;
	/** "Staffing plan", for the title and the messages. */
	label: string;
	name: string | null;
	/** The line under the title of a new record. */
	description?: string;
	defaults?: Record<string, unknown>;
	titleField?: string;
}>();
const emit = defineEmits<{ changed: [name: string]; deleted: [] }>();
const open = defineModel<boolean>("open", { default: false });

const current = ref<string | null>(props.name);
watch(
	() => [open.value, props.name] as const,
	([isOpen, name]) => isOpen && (current.value = name)
);

const form = useRecordForm(
	() => props.doctype,
	() => current.value,
	() => open.value,
	() => props.defaults
);
const {
	values,
	toSave,
	newName,
	reset,
	markEdited,
	markSaved,
	editable,
	changed,
	required,
	locked,
	groups,
	missing,
	ready,
} = useRecordEditor(form);
watch(open, (isOpen) => isOpen && reset(), { immediate: true });

async function setField(fieldname: string, value: unknown) {
	values.value[fieldname] = value;
	const fetched = await fetchFrom(form.data?.fields ?? [], fieldname, value, values.value);
	if (values.value[fieldname] === value) Object.assign(values.value, fetched);
}

const script = useFormScript(() => props.doctype, values, {
	isNew: () => !current.value,
	fields: () => form.data?.fields ?? [],
	changed,
	markSaved,
});
const isInterviewType = computed(() => props.doctype === DocType.INTERVIEW_TYPE);
const panelUsers = computed(() =>
	((values.value.interviewers as { user?: string | null }[] | null) ?? [])
		.map((row) => row.user)
		.filter((user): user is string => Boolean(user))
);

const state = computed<RecordState>(() =>
	form.data?.docstatus === 1 ? "submitted" : form.data?.docstatus === 2 ? "cancelled" : "draft"
);
const isNew = computed(() => current.value === null);

const loading = computed(
	() => form.pending || Boolean(form.data && (form.data.name ?? null) !== current.value)
);
const TITLE_LENGTH = 140;
const heading = computed(() => {
	const value = props.titleField ? values.value[props.titleField] : null;
	const text =
		typeof value === "string"
			? (new DOMParser().parseFromString(value, "text/html").body.textContent ?? "")
					.split(/\s+/)
					.join(" ")
					.trim()
			: "";
	if (!text || loading.value) return current.value ?? "";
	return text.length <= TITLE_LENGTH ? text : `${text.slice(0, TITLE_LENGTH - 1)}…`;
});

const busy = ref<"save" | "submit" | "cancel" | "amend" | "delete" | null>(null);
async function run(action: NonNullable<typeof busy.value>, work: () => Promise<void>) {
	busy.value = action;
	try {
		await work();
		// Other pages may show this record (a stage, a type): bring them up to date.
		refreshAll();
	} catch (error) {
		showError(error, `Could not ${action} the ${props.label}`);
	} finally {
		busy.value = null;
	}
}

function save() {
	return run("save", async () => {
		const name = await call<string>(SAVE_RECORD, {
			doctype: props.doctype,
			name: current.value ?? undefined,
			values: toSave(),
			new_name: isNew.value ? newName.value.trim() : undefined,
			modified: form.data?.modified ?? undefined,
		});
		toast.success(isNew.value ? `Created ${name}` : `Saved ${name}`);
		if (isNew.value) current.value = name;
		else {
			markSaved();
			await form.reload();
		}
		emit("changed", name);
	});
}

function submit() {
	if (!current.value) return;
	const name = current.value;
	return run("submit", async () => {
		await call(SUBMIT_RECORD, { doctype: props.doctype, name });
		toast.success(`Submitted ${name}`);
		confirming.value = null;
		await form.reload();
		emit("changed", name);
	});
}

const confirming = ref<"submit" | "cancel" | "delete" | null>(null);
watch(open, () => (confirming.value = null));

const confirmText = computed(() => ({
	submit: `Submit ${current.value}? It can then only be cancelled, not changed.`,
	cancel: `Cancel ${current.value}?`,
	delete: `Delete ${current.value}?`,
}));
const CONFIRM_LABEL = { submit: "Submit", cancel: "Cancel it", delete: "Delete" };
const confirmAction = {
	submit: () => submit(),
	cancel: () => cancelPlan(),
	delete: () => remove(),
};

function cancelPlan() {
	if (!current.value) return;
	const name = current.value;
	return run("cancel", async () => {
		await call(CANCEL_RECORD, { doctype: props.doctype, name });
		toast.success(`Cancelled ${name}`);
		confirming.value = null;
		await form.reload();
		emit("changed", name);
	});
}

function amend() {
	if (!current.value) return;
	const name = current.value;
	return run("amend", async () => {
		const amended = await call<string>(AMEND_RECORD, { doctype: props.doctype, name });
		toast.success(`Created ${amended} to replace ${name}. Change it, then submit it.`);
		current.value = amended;
		emit("changed", amended);
	});
}

function remove() {
	if (!current.value) return;
	const name = current.value;
	return run("delete", async () => {
		await call("frappe.client.delete", { doctype: props.doctype, name });
		toast.success(`Deleted ${name}`);
		open.value = false;
		emit("deleted");
	});
}
</script>

<template>
	<Dialog
		v-model:open="open"
		:title="isNew ? `New ${label}` : heading"
		size="4xl"
		:dismissible="!busy"
	>
		<Dialog.Description class="-mt-2 mb-2 flex items-center gap-2 text-p-base text-ink-gray-6">
			<template v-if="isNew">{{ description }}</template>
			<template v-else-if="!loading && form.data?.is_submittable">
				<Badge :theme="RECORD_STATES[state].theme" :label="RECORD_STATES[state].label" />
				<span v-if="state === 'draft'">Submit it to put it in use.</span>
				<span v-else-if="state === 'cancelled' && form.data?.can_amend">
					Amend it to make a draft copy that replaces it.
				</span>
			</template>
		</Dialog.Description>

		<div v-if="loading" class="flex h-80 items-center justify-center">
			<Spinner class="size-5 text-ink-gray-5" :aria-label="`Loading the ${label}`" />
		</div>
		<p v-else-if="!form.data" class="py-10 text-center text-p-base text-ink-gray-6">
			{{ form.error?.message ?? `Could not open the ${label}.` }}
		</p>
		<div
			v-else
			class="-m-1 flex max-h-[calc(100dvh-16rem)] flex-col overflow-y-auto p-1 max-sm:max-h-[calc(100dvh-23rem)]"
		>
			<SettingsField v-if="form.data.needs_name" label="Name" required class="mb-2">
				<TextInput v-model="newName" :placeholder="`Name of the new ${label}`" />
			</SettingsField>
			<RecordFormBody
				:groups="groups"
				:values="values"
				:required="required"
				:locked="locked"
				:script="script"
				@set="setField"
				@edited="markEdited"
			/>
			<BookingPanelNote
				v-if="isInterviewType"
				class="mt-3"
				:scheduler-link="(values[SCHEDULER_LINK] as string | null) ?? null"
				:interviewers="panelUsers"
			/>
		</div>

		<template #actions>
			<div class="flex w-full flex-wrap items-center gap-2">
				<template v-if="confirming">
					<span class="text-sm text-ink-gray-7">
						{{ confirmText[confirming] }}
					</span>
					<Button label="Keep it" :disabled="Boolean(busy)" @click="confirming = null" />
					<Button
						variant="solid"
						:theme="confirming === 'submit' ? 'gray' : 'red'"
						:label="CONFIRM_LABEL[confirming]"
						:loading="busy === confirming"
						@click="confirmAction[confirming]()"
					/>
				</template>
				<template v-else>
					<Button
						v-if="!loading && form.data?.can_delete"
						variant="ghost"
						theme="red"
						icon-left="lucide-trash-2"
						label="Delete"
						@click="confirming = 'delete'"
					/>
					<Button
						v-if="!loading && form.data?.can_cancel"
						variant="ghost"
						theme="red"
						:label="`Cancel ${label}`"
						@click="confirming = 'cancel'"
					/>
					<span
						class="ml-auto text-sm text-ink-gray-5 max-sm:order-first max-sm:basis-full max-sm:truncate"
						aria-live="polite"
					>
						{{
							loading
								? ""
								: missing.length && editable
								? `Required: ${missing.map((field) => field.label).join(", ")}`
								: changed
								? "Unsaved changes"
								: ""
						}}
					</span>
					<Button
						label="Close"
						class="max-sm:ml-auto"
						:disabled="Boolean(busy)"
						@click="open = false"
					/>
					<Button
						v-if="
							loading || (editable && (isNew || changed || !form.data?.can_submit))
						"
						variant="solid"
						:label="isNew ? 'Create' : 'Save'"
						:loading="busy === 'save' || form.updating || loading"
						:disabled="!ready || (!isNew && !changed)"
						@click="save"
					/>
					<Button
						v-else-if="form.data?.can_submit"
						variant="solid"
						label="Submit"
						:loading="busy === 'submit'"
						@click="confirming = 'submit'"
					/>
					<Button
						v-else-if="form.data?.can_amend"
						variant="solid"
						label="Amend"
						:loading="busy === 'amend'"
						@click="amend"
					/>
				</template>
			</div>
		</template>
	</Dialog>
</template>
