<script setup lang="ts">
import { nextTick, ref, watch } from "vue";
import type { RouteLocationRaw } from "vue-router";
import { call, Checkbox, DatePicker, Select, Spinner, Textarea, TextInput } from "frappe-ui";
import LinkCombobox from "../../../components/LinkCombobox.vue";
import { DocType, MAX_AMOUNT } from "../../../constants";
import { queuedSave } from "../../../data/applicant";
import { showError } from "../../../data/notify";
import type { FieldEdit } from "../utils/api";

const props = defineProps<{
	label: string;
	/** The value as text, for a field the user cannot edit. */
	display: string | null;
	edit?: FieldEdit | null;
	/** The range's second field, beside `edit`. */
	pair?: FieldEdit | null;
	applicant: string;
	/** Opens this page when the value is clicked (a linked record). */
	to?: RouteLocationRaw | null;
}>();
const emit = defineEmits<{ saved: [] }>();

const text = (value: string | number | null | undefined) => (value == null ? "" : String(value));
const draft = ref("");
const draft2 = ref("");
watch(
	() => props.edit?.value,
	(value) => (draft.value = text(value)),
	{ immediate: true }
);
watch(
	() => props.pair?.value,
	(value) => (draft2.value = text(value)),
	{ immediate: true }
);

const saving = ref(false);
function parsed(edit: FieldEdit, typed: string): string | number | null {
	if (typed === "") return null;
	return edit.kind === "number" ? Number(typed) : typed;
}
async function save(edit: FieldEdit | null | undefined) {
	if (!edit || saving.value) return;
	const typed = draft.value.trim();
	if (typed === text(edit.value)) return;
	const value = parsed(edit, typed);
	if (
		typeof value === "number" &&
		(!Number.isFinite(value) || (edit.integer && (!Number.isInteger(value) || value < 0)))
	) {
		showError(
			edit.integer
				? `${props.label} must be a whole number, 0 or more.`
				: `${props.label} must be a number.`,
			`Could not save ${props.label}`
		);
		draft.value = text(edit.value);
		return;
	}
	await commit(edit, value);
}
async function commit(edit: FieldEdit, value: string | number | null) {
	saving.value = true;
	try {
		const own = edit.save;
		if (own) await queuedSave(() => own(value));
		else await setValues({ [edit.field]: value });
		emit("saved");
	} catch (error) {
		showError(error, `Could not save ${props.label}`);
		draft.value = text(edit.value);
	} finally {
		saving.value = false;
	}
}
function setValues(values: Record<string, string | number | null>) {
	return queuedSave(() =>
		call("frappe.client.set_value", {
			doctype: DocType.JOB_APPLICANT,
			name: props.applicant,
			fieldname: values,
		})
	);
}

const GHOST =
	"[&_:is(input,textarea)]:border [&_:is(input,textarea)]:border-transparent [&_:is(input,textarea)]:placeholder-ink-gray-4 [&_:is(input,textarea):hover]:bg-surface-gray-3 [&_:is(input,textarea):focus]:bg-surface-gray-3";

const INPUT_TYPES = { text: "text", email: "email", phone: "tel", number: "text" } as const;
const inputType = (edit: FieldEdit) => INPUT_TYPES[edit.kind as keyof typeof INPUT_TYPES];

// A link, select or date saves as soon as one is picked.
function pick(value: string | null | undefined) {
	draft.value = value ?? "";
	save(props.edit);
}

// A range shows as text (`display`, such as "INR 120,000 – 200,000 / year"); a click
// opens its two fields. Leaving both (or Enter) saves the two bounds together, in one
// call, and shows the text again: a Min saved on its own could pass a Max it is above.
// A Max under the Min is refused with a message under the fields, which stay open.
const editingRange = ref(false);
const rangeError = ref<string | null>(null);
const range = ref<HTMLElement | null>(null);
async function openRange() {
	editingRange.value = true;
	rangeError.value = null;
	await nextTick();
	range.value?.querySelector("input")?.focus();
}
function leaveRange(event: FocusEvent) {
	if (range.value?.contains(event.relatedTarget as Node | null)) return;
	saveRange();
}
function cancelRange() {
	if (saving.value) return;
	draft.value = text(props.edit?.value);
	draft2.value = text(props.pair?.value);
	rangeError.value = null;
	editingRange.value = false;
}
async function saveRange() {
	const edit = props.edit;
	const pair = props.pair;
	if (!edit || !pair || saving.value) return;
	const typed = [draft.value.trim(), draft2.value.trim()];
	const [low, high] = [parsed(edit, typed[0]), parsed(pair, typed[1])];
	if ([low, high].some((value) => typeof value === "number" && !Number.isFinite(value))) {
		rangeError.value = "Min and Max must be numbers.";
		return;
	}
	if ([low, high].some((value) => typeof value === "number" && Math.abs(value) > MAX_AMOUNT)) {
		rangeError.value = `Min and Max can be at most ${MAX_AMOUNT.toLocaleString()}.`;
		return;
	}
	if (typeof low === "number" && typeof high === "number" && high < low) {
		rangeError.value = "Max must be at least Min.";
		return;
	}
	rangeError.value = null;
	if (typed[0] === text(edit.value) && typed[1] === text(pair.value)) {
		editingRange.value = false;
		return;
	}
	saving.value = true;
	try {
		await setValues({ [edit.field]: low, [pair.field]: high });
		emit("saved");
	} catch (error) {
		showError(error, `Could not save ${props.label}`);
		draft.value = text(edit.value);
		draft2.value = text(pair.value);
	} finally {
		saving.value = false;
		editingRange.value = false;
	}
}

function check(on: boolean) {
	if (props.edit && !saving.value) commit(props.edit, on ? 1 : 0);
}

function enterBlurs(event: KeyboardEvent) {
	(event.target as HTMLInputElement).blur();
}
</script>

<template>
	<dt class="flex min-h-7 items-center text-ink-gray-5">{{ label }}</dt>
	<dd class="min-w-0">
		<LinkCombobox
			v-if="edit?.kind === 'link' && edit.doctype"
			:model-value="draft || null"
			:doctype="edit.doctype"
			:value-label="edit.valueLabel"
			:value-image="edit.valueImage"
			:hiring-first="edit.hiringFirst"
			:disabled="saving"
			variant="ghost"
			placeholder="Not set"
			:aria-label="label"
			@update:model-value="pick"
		/>
		<Select
			v-else-if="edit?.kind === 'select'"
			:model-value="draft"
			:options="(edit.options ?? []).filter(Boolean)"
			:disabled="saving"
			variant="ghost"
			placeholder="Not set"
			:aria-label="label"
			@update:model-value="(value) => pick(String(value ?? ''))"
		/>
		<DatePicker
			v-else-if="edit?.kind === 'date'"
			:model-value="draft || undefined"
			:disabled="saving"
			variant="ghost"
			:class="GHOST"
			placeholder="Not set"
			:aria-label="label"
			@update:model-value="(date?: string) => pick(date || null)"
		/>
		<span v-else-if="edit?.kind === 'check'" class="flex min-h-7 items-center gap-2">
			<Checkbox
				:model-value="Boolean(edit.value)"
				:disabled="saving"
				:aria-label="label"
				@update:model-value="(on) => check(Boolean(on))"
			/>
			<Spinner v-if="saving" class="size-3.5 text-ink-gray-5" aria-label="Saving" />
		</span>
		<Textarea
			v-else-if="edit?.kind === 'textarea'"
			v-model="draft"
			:rows="2"
			:disabled="saving"
			variant="ghost"
			:class="GHOST"
			placeholder="Not set"
			:aria-label="label"
			@blur="save(edit)"
		/>
		<button
			v-else-if="edit && pair && !editingRange"
			type="button"
			class="flex min-h-7 w-full items-center rounded-3 border border-transparent px-2 py-1 text-left hover:bg-surface-gray-3 focus-visible:ring-2 focus-visible:ring-outline-gray-3"
			:class="display ? 'text-ink-gray-8' : 'text-ink-gray-6'"
			:aria-label="`${label}: ${display || 'Not set'}. Edit`"
			@click="openRange"
		>
			<span class="min-w-0 break-words">{{ display || "Not set" }}</span>
		</button>
		<span
			v-else-if="edit && pair"
			ref="range"
			class="flex min-w-0 flex-col gap-1"
			@focusout="leaveRange"
			@keydown.esc="cancelRange"
		>
			<span class="flex min-w-0 items-center gap-1.5">
				<TextInput
					v-model="draft"
					class="min-w-0 flex-1"
					:type="inputType(edit)"
					:inputmode="edit.kind === 'number' ? 'decimal' : undefined"
					:disabled="saving"
					placeholder="Min"
					:aria-label="`${label}, minimum`"
					:aria-invalid="rangeError ? true : undefined"
					@input="rangeError = null"
					@keydown.enter="enterBlurs"
				/>
				<span class="text-ink-gray-5" aria-hidden="true">–</span>
				<TextInput
					v-model="draft2"
					class="min-w-0 flex-1"
					:type="inputType(pair)"
					inputmode="decimal"
					:disabled="saving"
					placeholder="Max"
					:aria-label="`${label}, maximum`"
					:aria-invalid="rangeError ? true : undefined"
					@input="rangeError = null"
					@keydown.enter="enterBlurs"
				/>
				<Spinner
					v-if="saving"
					class="size-3.5 shrink-0 text-ink-gray-5"
					aria-label="Saving"
				/>
			</span>
			<span v-if="rangeError" class="text-xs text-ink-red-6" role="alert">{{
				rangeError
			}}</span>
		</span>
		<TextInput
			v-else-if="edit"
			v-model="draft"
			:type="inputType(edit)"
			:inputmode="
				edit.kind === 'number' ? (edit.integer ? 'numeric' : 'decimal') : undefined
			"
			:disabled="saving"
			variant="ghost"
			:class="GHOST"
			placeholder="Not set"
			:aria-label="edit.unit ? `${label}, in ${edit.unit}` : label"
			@blur="save(edit)"
			@keydown.enter="enterBlurs"
		>
			<template v-if="saving || (edit.unit && draft)" #suffix>
				<Spinner v-if="saving" class="size-3.5 text-ink-gray-5" aria-label="Saving" />
				<span v-else class="text-sm text-ink-gray-5">{{ edit.unit }}</span>
			</template>
		</TextInput>
		<RouterLink
			v-else-if="to && display"
			:to="to"
			class="flex min-h-7 items-center break-words text-ink-gray-8 underline decoration-outline-gray-3 underline-offset-2 hover:decoration-ink-gray-5"
			>{{ display }}</RouterLink
		>
		<span
			v-else
			class="flex min-h-7 items-center break-words"
			:class="display ? 'text-ink-gray-8' : 'text-ink-gray-6'"
			>{{ display || "Not set" }}</span
		>
	</dd>
</template>
