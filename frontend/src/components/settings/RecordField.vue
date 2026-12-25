<script setup lang="ts">
import { computed, defineAsyncComponent, h } from "vue";
import { Checkbox, DatePicker, Rating, Select, Textarea, TextInput, TimePicker } from "frappe-ui";
import LinkCombobox from "../LinkCombobox.vue";
import RichTextField from "../RichTextField.vue";
import RecordTable from "./RecordTable.vue";
import StagesEditor from "../jobs/StagesEditor.vue";
import AttachField from "./AttachField.vue";
import { JOB_OPENING_STAGE } from "../../constants";
import type { StageRow } from "../../data/jobForm";
import SettingsField from "./SettingsField.vue";
import { showError } from "../../data/notify";
import type { RecordField } from "../../data/records";
import { durationLabel } from "../../data/format";

const props = withDefaults(
	defineProps<{
		field: RecordField;
		disabled?: boolean;
		required?: boolean;
		filters?: string | null;
	}>(),
	{ disabled: false, required: false, filters: null }
);
const value = defineModel<unknown>({ required: true });
const emit = defineEmits<{ edited: [] }>();

const CodeField = defineAsyncComponent({
	loader: () => import("./CodeField.vue"),
	loadingComponent: () =>
		h("div", { class: "h-40 w-full animate-pulse rounded-2 bg-surface-gray-2" }),
	delay: 0,
	onError(error, _retry, fail) {
		showError(error, "Could not load the code editor");
		fail();
	},
});

const TEXT_TYPES = ["Data", "Dynamic Link", "Datetime", "Phone", "Password", "Read Only", "Color"];
const NUMBER_TYPES = ["Int", "Float", "Currency", "Percent"];
const LONG_TEXT_TYPES = ["Small Text", "Text", "Long Text"];
const CODE_TYPES = ["Code", "HTML Editor", "JSON", "Markdown Editor"];
const RICH_TYPES = ["Text Editor"];
// Stars: Desk stores a Rating as a fraction, 0 to 1.
const STARS = 5;

const TIME_INTERVAL = 15;

const DURATION_MINUTES = [5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 480];

const type = computed(() => props.field.fieldtype);
const kind = computed(() => {
	const t = type.value;
	if (t === "Check") return "check";
	if (t === "Select") return "select";
	if (t === "Link") return "link";
	if (t === "Date") return "date";
	if (t === "Time") return "time";
	if (t === "Duration") return "duration";
	if (t === "Rating") return "rating";
	if (t === "HTML") return "html";
	if (t === "Attach" || t === "Attach Image") return "attach";
	if (t === "Table" || t === "Table MultiSelect") return "table";
	if (RICH_TYPES.includes(t)) return "rich";
	if (CODE_TYPES.includes(t)) return "code";
	if (LONG_TEXT_TYPES.includes(t)) return "long";
	if (NUMBER_TYPES.includes(t)) return "number";
	if (TEXT_TYPES.includes(t)) return "text";
	return "unsupported";
});

/** Fields that hold several controls or a large area: named by a group, not a label. */
const isGroup = computed(() => ["rich", "table", "rating", "code"].includes(kind.value));

const text = computed({
	get: () => (value.value == null ? "" : String(value.value)),
	set: (next: string) => (value.value = next === "" ? null : next),
});
const number = computed({
	get: () => (value.value == null ? "" : String(value.value)),
	set: (next: string | number) => {
		if (next === "" || next == null) return (value.value = null);
		const parsed = Number(next);
		value.value = Number.isFinite(parsed)
			? type.value === "Int"
				? Math.trunc(parsed)
				: parsed
			: null;
	},
});
const selectOptions = computed(() => {
	const options = Array.isArray(props.field.options) ? props.field.options : [];
	const choices = options.map((option) => ({ label: option, value: option }));
	return props.required ? choices : [{ label: "Not set", value: NOT_SET }, ...choices];
});
const NOT_SET = "__not_set__";
const selected = computed({
	get: () => (value.value ? String(value.value) : NOT_SET),
	set: (next: string) => (value.value = next === NOT_SET ? null : next),
});
/** "9:5", "09:05" or "09:05:00" as "09:05:00"; null when it is not a time. */
function asClock(text: unknown): string | null {
	const match = /^(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?/.exec(String(text ?? "").trim());
	if (!match) return null;
	const [hours, minutes, seconds = "0"] = match.slice(1);
	if (Number(hours) > 23 || Number(minutes) > 59 || Number(seconds) > 59) return null;
	return [hours, minutes, seconds].map((part) => part.padStart(2, "0")).join(":");
}
/** Desk stores a Time as "HH:mm:ss"; the picker works in "HH:mm". */
const clock = computed({
	get: () => asClock(value.value)?.slice(0, 5),
	set: (next: string | undefined) => (value.value = next ? asClock(next) : null),
});
/** A Duration is stored in seconds and picked from common lengths. */
const durationOptions = computed(() => {
	const seconds = DURATION_MINUTES.map((minutes) => minutes * 60);
	const saved = Number(value.value);
	if (value.value != null && value.value !== "" && !seconds.includes(saved)) seconds.push(saved);
	const choices = seconds
		.sort((a, b) => a - b)
		.map((length) => ({ label: durationLabel(length), value: String(length) }));
	return props.required ? choices : [{ label: "Not set", value: NOT_SET }, ...choices];
});
const duration = computed({
	get: () => (value.value == null || value.value === "" ? NOT_SET : String(Number(value.value))),
	set: (next: string) => (value.value = next === NOT_SET ? null : Number(next)),
});
const stars = computed({
	get: () => Math.round(Number(value.value ?? 0) * STARS),
	set: (next: number) => (value.value = next / STARS),
});
const linkDoctype = computed(() =>
	typeof props.field.options === "string" ? props.field.options : ""
);
const html = computed(() => (typeof props.field.options === "string" ? props.field.options : ""));
</script>

<template>
	<Checkbox
		v-if="kind === 'check'"
		:model-value="Boolean(value)"
		:label="field.label"
		:disabled="disabled"
		@update:model-value="(checked) => (value = checked ? 1 : 0)"
	/>
	<!-- An HTML field is help text from the doctype, such as Email Template's Jinja help. -->
	<!-- eslint-disable vue/no-v-html -->
	<div
		v-else-if="kind === 'html'"
		class="prose prose-sm max-w-none text-ink-gray-6"
		v-html="html"
	/>
	<!-- eslint-enable vue/no-v-html -->
	<SettingsField
		v-else
		:label="field.label"
		:required="required"
		:description="field.description ?? undefined"
		:group="isGroup"
	>
		<TextInput v-if="kind === 'text'" v-model="text" :disabled="disabled" />
		<TextInput
			v-else-if="kind === 'number'"
			v-model="number"
			type="number"
			:disabled="disabled"
		/>
		<Textarea v-else-if="kind === 'long'" v-model="text" :rows="3" :disabled="disabled" />
		<CodeField
			v-else-if="kind === 'code'"
			v-model="text"
			:field="field"
			:disabled="disabled"
		/>
		<RichTextField
			v-else-if="kind === 'rich'"
			v-model="text"
			:label="field.label"
			:disabled="disabled"
			min-height="min-h-40"
			@edited="emit('edited')"
		/>
		<Select
			v-else-if="kind === 'select'"
			v-model="selected"
			:options="selectOptions"
			:disabled="disabled"
		/>
		<LinkCombobox
			v-else-if="kind === 'link'"
			v-model="text"
			:doctype="linkDoctype"
			:filters="filters"
			:required="required"
			placeholder="Not set"
			class="w-full min-w-0"
			:disabled="disabled"
		/>
		<TimePicker
			v-else-if="kind === 'time'"
			v-model="clock"
			:interval="TIME_INTERVAL"
			:disabled="disabled"
		/>
		<Select
			v-else-if="kind === 'duration'"
			v-model="duration"
			:options="durationOptions"
			:disabled="disabled"
		/>
		<DatePicker
			v-else-if="kind === 'date'"
			:model-value="text || undefined"
			:disabled="disabled"
			@update:model-value="(date?: string) => (value = date || null)"
		/>
		<AttachField
			v-else-if="kind === 'attach'"
			:model-value="text || null"
			:file-types="field.fieldtype === 'Attach Image' ? 'image/*' : undefined"
			:disabled="disabled"
			@update:model-value="(url: string | null) => (value = url)"
		/>
		<Rating v-else-if="kind === 'rating'" v-model="stars" :max="STARS" :disabled="disabled" />
		<!-- A list of stages (a pipeline template) uses the job form's stage editor. -->
		<StagesEditor
			v-else-if="kind === 'table' && field.options === JOB_OPENING_STAGE"
			:model-value="(value as StageRow[] | null) ?? []"
			:disabled="disabled"
			@update:model-value="(rows: StageRow[]) => (value = rows)"
		/>
		<RecordTable
			v-else-if="kind === 'table'"
			v-model="value as Record<string, unknown>[]"
			:field="field"
			:disabled="disabled"
		/>
		<p v-else class="text-sm text-ink-gray-5">
			{{ value == null || value === "" ? "Not set" : String(value) }}
		</p>
	</SettingsField>
</template>
