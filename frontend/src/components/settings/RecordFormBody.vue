<script setup lang="ts">
import RecordField from "./RecordField.vue";
import SettingsSection from "./SettingsSection.vue";
import { WIDE_TYPES, type RecordField as Field, type RecordValues } from "../../data/records";
import type { FormScript } from "../../data/formScripts";

const props = defineProps<{
	groups: { label: string | null; fields: Field[] }[];
	wide?: boolean;
	script?: FormScript;
	values: RecordValues;
	required: (field: Field) => boolean;
	locked: (field: Field) => boolean;
}>();
function fullWidth(fields: Field[]): Set<string> {
	const full = new Set<string>();
	if (props.wide) {
		fields.forEach(
			(field) => WIDE_TYPES.includes(field.fieldtype) && full.add(field.fieldname!)
		);
		return full;
	}
	let column = 0;
	fields.forEach((field, index) => {
		const wide = WIDE_TYPES.includes(field.fieldtype);
		const next = fields[index + 1];
		if (wide || (column === 0 && (!next || WIDE_TYPES.includes(next.fieldtype)))) {
			full.add(field.fieldname!);
			column = 0;
		} else {
			column = column === 0 ? 1 : 0;
		}
	});
	return full;
}

const emit = defineEmits<{
	edited: [fieldname: string];
	set: [fieldname: string, value: unknown];
}>();
</script>

<template>
	<SettingsSection
		v-for="(group, index) in groups"
		:key="index"
		:title="group.label ?? (index === 0 ? 'Details' : '')"
	>
		<div
			class="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2"
			:class="wide ? 'xl:grid-cols-3' : ''"
		>
			<div
				v-for="field in group.fields"
				:key="field.fieldname"
				:class="[
					fullWidth(group.fields).has(field.fieldname!) ? 'col-span-full' : '',
					field.fieldtype === 'Check' ? 'self-center' : '',
				]"
			>
				<RecordField
					:model-value="values[field.fieldname!]"
					:field="script?.field?.(field) ?? field"
					:required="required(field)"
					:disabled="locked(field)"
					:filters="script?.filters?.(field.fieldname!) ?? null"
					@update:model-value="(value: unknown) => emit('set', field.fieldname!, value)"
					@edited="emit('edited', field.fieldname!)"
				/>
			</div>
		</div>
	</SettingsSection>
</template>
