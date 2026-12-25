<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { Button, call, Combobox, Dialog, Spinner, TextInput } from "frappe-ui";
import DialogBody from "../../../components/DialogBody.vue";
import FadedScroll from "../../../components/FadedScroll.vue";
import { forgetCalls, refreshAll, useCachedCall } from "../../../data/call";
import { plural } from "../../../data/format";
import { showError } from "../../../data/notify";
import { GET_CANDIDATE, type FieldLayout } from "../utils/api";

const open = defineModel<boolean>("open", { required: true });
defineProps<{
	/** What each field of the panel shows now, by key, for the preview. */
	values: Record<string, string | null>;
}>();

const preview = ref(false);

const API = "next_hire.api.field_layout.";
const layout = useCachedCall<FieldLayout>(
	API + "get_field_layout",
	() => ({}),
	() => open.value
);

type Section = { id: number; label: string; fields: string[] };
const sections = ref<Section[]>([]);
let nextId = 0;
const loaded = ref(false);
function load(saved: FieldLayout["sections"]) {
	sections.value = saved.map((section) => ({
		id: nextId++,
		label: section.label,
		fields: [...section.fields],
	}));
}
const plain = (list: FieldLayout["sections"]) =>
	JSON.stringify(
		list.map((section) => ({ label: section.label.trim(), fields: section.fields }))
	);

const saved = ref("");
const dirty = computed(() => loaded.value && plain(sections.value) !== saved.value);

const showsDefault = computed(
	() => Boolean(layout.data) && plain(sections.value) === plain(layout.data!.default_sections)
);

function resetToDefault() {
	if (layout.data) load(layout.data.default_sections);
}

const labels = computed(
	() => new Map((layout.data?.fields ?? []).map((field) => [field.key, field.label]))
);
const used = computed(() => new Set(sections.value.flatMap((section) => section.fields)));
const unused = computed(() =>
	(layout.data?.fields ?? [])
		.filter((field) => !used.value.has(field.key))
		.map((field) => ({ label: field.label, value: field.key }))
);

function addField(section: Section, key: string | number | null | undefined) {
	if (key) section.fields.push(String(key));
}
function removeField(section: Section, key: string) {
	section.fields = section.fields.filter((field) => field !== key);
}
const renaming = ref<number | null>(null);
async function rename(id: number) {
	renaming.value = id;
	await nextTick();
	list.value?.querySelector<HTMLInputElement>(`[data-section-handle="${id}"] input`)?.select();
}
function addSection() {
	const id = nextId++;
	sections.value.push({ id, label: "New section", fields: [] });
	rename(id);
}

const collapsed = ref(new Set<number>());
function toggle(id: number) {
	const next = new Set(collapsed.value);
	if (!next.delete(id)) next.add(id);
	collapsed.value = next;
}

function removeSection(index: number) {
	sections.value.splice(index, 1);
}
function moveSection(index: number, to: number) {
	const [section] = sections.value.splice(index, 1);
	sections.value.splice(to, 0, section);
}

const draggingSection = ref<number | null>(null);
const overSection = ref<{ index: number; after: boolean } | null>(null);
function onSectionDragStart(event: DragEvent, index: number) {
	draggingSection.value = index;
	const card = (event.currentTarget as HTMLElement).closest<HTMLElement>("[data-section]");
	if (!event.dataTransfer || !card) return;
	event.dataTransfer.effectAllowed = "move";
	event.dataTransfer.setData("text/plain", String(index));
	const box = card.getBoundingClientRect();
	event.dataTransfer.setDragImage(card, event.clientX - box.left, event.clientY - box.top);
}

function onSectionOver(event: DragEvent, index: number) {
	if (draggingSection.value === null) return onDragOver(event, index, null);
	event.preventDefault();
	if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
	const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
	overSection.value = { index, after: event.clientY > box.top + box.height / 2 };
}
function onAnyDrop() {
	if (draggingSection.value === null) return onDrop();
	const from = draggingSection.value;
	const target = overSection.value;
	endSectionDrag();
	if (!target) return;
	let to = target.index + (target.after ? 1 : 0);
	if (from < to) to -= 1;
	if (to !== from) moveSection(from, to);
}
function endSectionDrag() {
	draggingSection.value = overSection.value = null;
}
function sectionLine(index: number): "before" | "after" | null {
	const from = draggingSection.value;
	if (from === null || overSection.value?.index !== index || from === index) return null;
	if (overSection.value.after) return from === index + 1 ? null : "after";
	return from === index - 1 ? null : "before";
}
async function onSectionKey(event: KeyboardEvent, index: number, id: number) {
	if (event.key === "ArrowUp" && index > 0) moveSection(index, index - 1);
	else if (event.key === "ArrowDown" && index < sections.value.length - 1)
		moveSection(index, index + 1);
	else return;
	event.preventDefault();
	await nextTick();
	list.value?.querySelector<HTMLElement>(`[data-section-handle="${id}"]`)?.focus();
}

const dragging = ref<{ section: number; key: string } | null>(null);
const over = ref<{ section: number; key: string | null; after: boolean } | null>(null);

function onDragStart(event: DragEvent, section: number, key: string) {
	dragging.value = { section, key };
	const row = (event.currentTarget as HTMLElement).closest<HTMLElement>("[data-field-row]");
	if (!event.dataTransfer || !row) return;
	event.dataTransfer.effectAllowed = "move";
	// Firefox starts a drag only when it carries data.
	event.dataTransfer.setData("text/plain", key);
	const box = row.getBoundingClientRect();
	event.dataTransfer.setDragImage(row, event.clientX - box.left, event.clientY - box.top);
}
function onDragOver(event: DragEvent, section: number, key: string | null) {
	if (!dragging.value) return;
	event.preventDefault();
	event.stopPropagation();
	if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
	const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
	over.value = { section, key, after: key ? event.clientY > box.top + box.height / 2 : true };
}
function onDrop() {
	const from = dragging.value;
	const target = over.value;
	endDrag();
	if (!from || !target || from.key === target.key) return;
	const source = sections.value[from.section];
	source.fields = source.fields.filter((key) => key !== from.key);
	const into = sections.value[target.section];
	let to = target.key ? into.fields.indexOf(target.key) : into.fields.length;
	if (target.key && target.after) to += 1;
	into.fields.splice(to, 0, from.key);
}
function endDrag() {
	dragging.value = over.value = null;
}
function dropLine(section: number, key: string): "before" | "after" | null {
	if (!dragging.value || dragging.value.key === key) return null;
	if (over.value?.section !== section || over.value.key !== key) return null;
	return over.value.after ? "after" : "before";
}

const list = ref<HTMLElement | null>(null);
async function onHandleKey(event: KeyboardEvent, index: number, position: number, key: string) {
	const fields = sections.value[index].fields;
	if (event.key === "ArrowUp" && position > 0) {
		fields.splice(position - 1, 0, ...fields.splice(position, 1));
	} else if (event.key === "ArrowDown" && position < fields.length - 1) {
		fields.splice(position + 1, 0, ...fields.splice(position, 1));
	} else if (event.key === "ArrowUp" && index > 0) {
		fields.splice(position, 1);
		sections.value[index - 1].fields.push(key);
	} else if (event.key === "ArrowDown" && index < sections.value.length - 1) {
		fields.splice(position, 1);
		sections.value[index + 1].fields.unshift(key);
	} else return;
	event.preventDefault();
	await nextTick();
	list.value?.querySelector<HTMLElement>(`[data-field-handle="${key}"]`)?.focus();
}

const error = computed(() => {
	if (!sections.value.length) return "Add at least one section.";
	if (sections.value.some((section) => !section.label.trim()))
		return "Give every section a name.";
	return null;
});

const saving = ref(false);
async function save() {
	saving.value = true;
	try {
		// The default sections need no layout of their own: deleting it keeps the user on
		// the default when it changes later.
		if (showsDefault.value) await call(API + "reset_field_layout");
		else
			await call(API + "save_field_layout", {
				sections: sections.value.map((section) => ({
					label: section.label.trim(),
					fields: section.fields,
				})),
			});
		forgetCalls(GET_CANDIDATE);
		refreshAll();
		open.value = false;
	} catch (failure) {
		showError(failure, "Could not save the layout");
	} finally {
		saving.value = false;
	}
}

async function freshLayout() {
	await nextTick();
	if (!layout.updating) return layout.reload();
	await new Promise<void>((done) => {
		const stop = watch(
			() => layout.updating,
			(busy) => {
				if (busy) return;
				stop();
				done();
			}
		);
	});
}

let opening = 0;
watch(
	open,
	async (now) => {
		if (!now) return;
		const run = ++opening;
		loaded.value = false;
		preview.value = false;
		collapsed.value = new Set();
		renaming.value = null;
		endDrag();
		endSectionDrag();
		await freshLayout();
		if (run !== opening || !open.value || !layout.data || layout.error) return;
		load(layout.data.sections);
		saved.value = plain(sections.value);
		loaded.value = true;
	},
	{ immediate: true }
);
</script>

<template>
	<Dialog v-model:open="open" title="Edit fields layout" size="4xl" :dismissible="!saving">
		<div class="-mt-2 mb-3 flex items-start justify-between gap-3">
			<Dialog.Description class="text-p-base text-ink-gray-6">
				The sections of the candidate side panel, for you only. Drag a field to move it.
			</Dialog.Description>
			<Button
				class="shrink-0"
				:icon-left="preview ? 'lucide-eye-off' : 'lucide-eye'"
				:label="preview ? 'Hide preview' : 'Show preview'"
				:disabled="!loaded"
				@click="preview = !preview"
			/>
		</div>
		<DialogBody>
			<p
				v-if="!loaded && layout.error && !layout.fetching"
				class="flex h-96 items-center justify-center text-base text-ink-red-6"
				role="alert"
			>
				{{ layout.error.message }}
			</p>
			<div v-else-if="!loaded" class="flex h-96 items-center justify-center">
				<Spinner class="size-5 text-ink-gray-5" aria-label="Loading" />
			</div>
			<div v-else class="grid min-h-96 items-start gap-4 md:grid-cols-2">
				<div ref="list" class="flex flex-col gap-3">
					<div
						v-for="(section, index) in sections"
						:key="section.id"
						:data-section="index"
						class="relative flex flex-col gap-1"
						:class="draggingSection === index ? 'opacity-50' : ''"
						@dragover="onSectionOver($event, index)"
						@drop.prevent="onAnyDrop"
					>
						<span
							v-if="sectionLine(index)"
							aria-hidden="true"
							class="pointer-events-none absolute inset-x-0 z-10 h-0.5 rounded-full bg-surface-gray-7"
							:class="sectionLine(index) === 'after' ? '-bottom-2' : '-top-2'"
						/>
						<div
							:draggable="renaming !== section.id"
							:data-section-handle="section.id"
							tabindex="0"
							class="flex h-8 cursor-grab items-center gap-1 rounded-2 bg-surface-gray-2 px-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-outline-gray-4 active:cursor-grabbing"
							:aria-label="`Section ${section.label}. Drag, or press the up and down arrows to move it.`"
							@dragstart="onSectionDragStart($event, index)"
							@dragend="endSectionDrag"
							@keydown.self="onSectionKey($event, index, section.id)"
						>
							<Button
								variant="ghost"
								:icon="
									collapsed.has(section.id)
										? 'lucide-chevron-right'
										: 'lucide-chevron-down'
								"
								:aria-label="`${
									collapsed.has(section.id) ? 'Expand' : 'Collapse'
								} section ${section.label}`"
								:aria-expanded="!collapsed.has(section.id)"
								@click="toggle(section.id)"
							/>
							<TextInput
								v-if="renaming === section.id"
								v-model="section.label"
								class="min-w-0 flex-1"
								placeholder="Section name"
								aria-label="Section name"
								:maxlength="60"
								@blur="renaming = null"
								@keydown.enter="($event.target as HTMLInputElement).blur()"
								@keydown.esc="($event.target as HTMLInputElement).blur()"
							/>
							<span
								v-else
								class="min-w-0 flex-1 truncate text-base font-medium"
								:class="
									section.label.trim() ? 'text-ink-gray-8' : 'text-ink-gray-5'
								"
								>{{ section.label.trim() || "Untitled section" }}</span
							>
							<span
								v-if="collapsed.has(section.id)"
								class="shrink-0 px-1 text-sm text-ink-gray-5"
								>{{ plural(section.fields.length, "field") }}</span
							>
							<Button
								v-if="renaming !== section.id"
								variant="ghost"
								size="sm"
								icon="lucide-square-pen"
								tooltip="Rename section"
								:aria-label="`Rename section ${section.label}`"
								@click="rename(section.id)"
							/>
							<Button
								variant="ghost"
								theme="red"
								icon="lucide-trash-2"
								tooltip="Remove section"
								:aria-label="`Remove section ${section.label}`"
								@click="removeSection(index)"
							/>
						</div>
						<template v-if="!collapsed.has(section.id)">
							<ul
								class="flex flex-col gap-1"
								:aria-label="`Fields of ${section.label}`"
							>
								<li
									v-for="(key, position) in section.fields"
									:key="key"
									data-field-row
									class="relative flex h-8 items-center gap-1 rounded-4 border border-outline-gray-2 bg-surface-modal pr-1 hover:bg-surface-gray-1"
									:class="dragging?.key === key ? 'opacity-50' : ''"
									@dragover="onDragOver($event, index, key)"
									@drop.prevent.stop="onAnyDrop"
								>
									<span
										v-if="dropLine(index, key)"
										aria-hidden="true"
										class="pointer-events-none absolute inset-x-0 z-10 h-0.5 rounded-full bg-surface-gray-7"
										:class="
											dropLine(index, key) === 'after'
												? '-bottom-[3px]'
												: '-top-[3px]'
										"
									/>
									<button
										type="button"
										draggable="true"
										title="Drag to move"
										:data-field-handle="key"
										class="flex size-6 shrink-0 cursor-grab items-center justify-center rounded-2 text-ink-gray-5 hover:text-ink-gray-7 focus-visible:outline focus-visible:outline-2 focus-visible:outline-outline-gray-4 active:cursor-grabbing"
										:aria-label="`Move ${
											labels.get(key) ?? key
										}. Drag, or press the up and down arrows.`"
										@dragstart="onDragStart($event, index, key)"
										@dragend="endDrag"
										@keydown="onHandleKey($event, index, position, key)"
									>
										<span
											class="lucide-grip-vertical size-4"
											aria-hidden="true"
										/>
									</button>
									<span
										class="min-w-0 flex-1 truncate text-base text-ink-gray-8"
										>{{ labels.get(key) ?? key }}</span
									>
									<Button
										variant="ghost"
										icon="lucide-x"
										tooltip="Remove field"
										:aria-label="`Remove ${labels.get(key) ?? key}`"
										@click="removeField(section, key)"
									/>
								</li>
							</ul>
							<p
								v-if="!section.fields.length"
								class="rounded-2 border border-dashed border-outline-gray-2 px-2 py-2 text-sm text-ink-gray-5"
							>
								No fields. Add one, or drag one here.
							</p>
							<Combobox
								:model-value="null"
								:options="unused"
								placeholder="Search fields"
								class="w-full"
								@update:model-value="(key) => addField(section, key)"
							>
								<template #trigger>
									<Button
										variant="outline"
										icon-left="lucide-plus"
										label="Add field"
										class="w-full !bg-transparent hover:!bg-surface-gray-1"
										:disabled="!unused.length"
									/>
								</template>
							</Combobox>
						</template>
					</div>
					<Button
						icon-left="lucide-plus"
						label="Add section"
						class="w-full"
						:disabled="sections.length >= 10"
						@click="addSection"
					/>
				</div>
				<div
					v-if="!preview"
					class="flex min-h-40 items-center justify-center self-stretch rounded-4 max-md:hidden bg-surface-gray-2 text-base text-ink-gray-5"
				>
					Turn on Show preview to see the panel.
				</div>
				<aside
					v-else
					class="flex flex-col gap-4 rounded-4 border border-outline-gray-2 p-4 md:sticky md:top-0"
					aria-label="Preview"
				>
					<p v-if="!sections.length" class="text-sm text-ink-gray-5">No sections.</p>
					<section
						v-for="(section, index) in sections"
						:key="section.id"
						class="flex flex-col gap-3"
						:class="index ? 'border-t border-outline-gray-1 pt-4' : ''"
					>
						<h2 class="text-base font-medium text-ink-gray-9">
							{{ section.label.trim() || "Untitled section" }}
						</h2>
						<p v-if="!section.fields.length" class="text-sm text-ink-gray-5">
							No fields. The panel hides this section.
						</p>
						<FadedScroll v-else class="max-h-72">
							<dl class="grid grid-cols-[8.75rem_minmax(0,1fr)] gap-y-2 text-base">
								<template v-for="key in section.fields" :key="key">
									<dt class="flex min-h-7 items-center text-ink-gray-5">
										{{ labels.get(key) ?? key }}
									</dt>
									<dd
										class="flex min-h-7 min-w-0 items-center break-words"
										:class="
											values[key] ? 'text-ink-gray-8' : 'text-ink-gray-6'
										"
									>
										{{ values[key] || "Not set" }}
									</dd>
								</template>
							</dl>
						</FadedScroll>
					</section>
				</aside>
			</div>
		</DialogBody>

		<template #actions>
			<div class="flex flex-wrap items-center justify-between gap-2">
				<Button
					variant="ghost"
					icon-left="lucide-rotate-ccw"
					label="Reset to default"
					:disabled="!loaded || showsDefault || saving"
					@click="resetToDefault"
				/>
				<div class="flex items-center gap-2">
					<span v-if="loaded && error" class="text-sm text-ink-red-6" role="alert">{{
						error
					}}</span>
					<Button label="Cancel" :disabled="saving" @click="open = false" />
					<Button
						variant="solid"
						label="Save"
						:disabled="!dirty || Boolean(error)"
						:loading="saving"
						@click="save"
					/>
				</div>
			</div>
		</template>
	</Dialog>
</template>
