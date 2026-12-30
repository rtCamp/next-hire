<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { Spinner } from "frappe-ui";
import UserAvatar from "../UserAvatar.vue";
import type { Person } from "../../data/people";
import { mentionSearch } from "../../data/mentions";

const props = defineProps<{
	command: (item: Person) => void;
}>();
const items = computed(() => mentionSearch.people);

const selected = ref(0);
const rows = ref<HTMLElement[]>([]);
watch(items, () => (selected.value = 0));

function pick(index: number) {
	const item = items.value[index];
	if (item) props.command(item);
}

function onKeyDown({ event }: { event: KeyboardEvent }): boolean {
	const count = items.value.length;
	if (!count) return false;
	if (event.key === "ArrowUp" || event.key === "ArrowDown") {
		selected.value = (selected.value + (event.key === "ArrowUp" ? count - 1 : 1)) % count;
		nextTick(() => rows.value[selected.value]?.scrollIntoView({ block: "nearest" }));
		return true;
	}
	if (event.key === "Enter" || event.key === "Tab") {
		pick(selected.value);
		return true;
	}
	return false;
}

defineExpose({ onKeyDown });
</script>

<template>
	<div
		class="max-h-72 w-64 overflow-y-auto rounded-4 border border-outline-gray-2 bg-surface-elevation-2 p-1 text-base shadow-2xl"
		role="listbox"
		aria-label="People to mention"
		:aria-busy="mentionSearch.loading"
	>
		<p
			v-if="mentionSearch.loading"
			class="flex items-center gap-2 px-2 py-1.5 text-sm text-ink-gray-5"
		>
			<Spinner class="size-3.5" />
			Searching…
		</p>
		<button
			v-for="(item, index) in items"
			:key="item.user"
			ref="rows"
			type="button"
			role="option"
			:aria-selected="index === selected"
			class="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left"
			:class="index === selected ? 'bg-surface-gray-3' : ''"
			@mouseenter="selected = index"
			@mousedown.prevent="pick(index)"
		>
			<UserAvatar :label="item.full_name" :seed="item.user" :image="item.image" size="sm" />
			<span class="flex min-w-0 flex-col">
				<span class="truncate text-sm text-ink-gray-8">{{ item.full_name }}</span>
				<span v-if="item.designation" class="truncate text-xs text-ink-gray-5">{{
					item.designation
				}}</span>
			</span>
		</button>
		<p
			v-if="!mentionSearch.loading && !items.length"
			class="px-2 py-1.5 text-sm text-ink-gray-5"
		>
			No one found
		</p>
	</div>
</template>
