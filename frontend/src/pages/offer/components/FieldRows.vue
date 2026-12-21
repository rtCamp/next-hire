<script setup lang="ts">
defineProps<{
	rows: { label: string; value: string | number | null | undefined }[];
}>();
</script>

<template>
	<dl class="grid grid-cols-[9.375rem_minmax(0,1fr)]">
		<template v-for="row in rows" :key="row.label">
			<dt class="border-t border-outline-gray-1 py-2 text-ink-gray-5">{{ row.label }}</dt>
			<dd
				class="min-w-0 break-words border-t border-outline-gray-1 py-2 tabular-nums"
				:class="row.value || row.value === 0 ? 'text-ink-gray-8' : 'text-ink-gray-6'"
			>
				{{ row.value || row.value === 0 ? row.value : "Not set" }}
			</dd>
		</template>
	</dl>
</template>
