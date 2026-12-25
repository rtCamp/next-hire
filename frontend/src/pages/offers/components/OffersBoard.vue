<script setup lang="ts">
import OfferBoardColumn from "./OfferBoardColumn.vue";
import { OFFER_COLUMNS, type OfferColumnKey } from "../utils/api";

const props = defineProps<{
	params: Record<string, unknown>;
	counts: Record<OfferColumnKey, number> | null;
}>();

const columnRefs: Partial<Record<OfferColumnKey, InstanceType<typeof OfferBoardColumn> | null>> =
	{};

defineExpose({
	reload: () => Promise.all(OFFER_COLUMNS.map((column) => columnRefs[column.key]?.reload())),
});
</script>

<template>
	<div class="min-h-0 flex-1 overflow-x-auto px-5 pb-4 pt-1">
		<div class="flex h-full w-max items-start gap-3">
			<OfferBoardColumn
				v-for="column in OFFER_COLUMNS"
				:key="column.key"
				:ref="(element) => (columnRefs[column.key] = element as InstanceType<typeof OfferBoardColumn> | null)"
				:column="column"
				:count="props.counts?.[column.key] ?? 0"
				:params="params"
			/>
		</div>
	</div>
</template>
