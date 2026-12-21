<script setup lang="ts">
import { Badge, Tooltip } from "frappe-ui";
import DataTable, { type DataTableColumn } from "../../../components/DataTable.vue";
import TableFooter from "../../../components/TableFooter.vue";
import UserAvatar from "../../../components/UserAvatar.vue";
import { formatMoney, relativeTime, shortDate } from "../../../data/format";
import { useListCount, usePageLength, usePagedCall } from "../../../data/paged";
import {
	approvalLabel,
	bandCheck,
	payRangeLabel,
	COLUMN_BY_KEY,
	GET_OFFERS,
	GET_OFFERS_COUNT,
	offerRoute,
	type OfferRow,
	type Offers,
} from "../utils/api";

const props = defineProps<{
	params: Record<string, unknown>;
	countParams: Record<string, unknown>;
	hasFilters: boolean;
	columns: DataTableColumn[];
	storageKey: string;
	selectable: boolean;
}>();
const selection = defineModel<string[]>("selection", { default: () => [] });

const pageLength = usePageLength();
const offers = usePagedCall<Offers>(GET_OFFERS, () => props.params, pageLength);
const offersCount = useListCount(
	GET_OFFERS_COUNT,
	() => props.countParams,
	() => offers.hasMore && !offers.fetching
);

defineExpose({
	reload: () => Promise.all([offers.reload(), offersCount.reload()]),
	names: () => (offers.data?.rows ?? []).map((row) => row.name),
});

function rowRoute(row: OfferRow) {
	return offerRoute(row.name);
}
</script>

<template>
	<div class="relative flex min-h-0 flex-1 flex-col px-5">
		<DataTable
			v-model:selection="selection"
			:selectable="selectable"
			:columns="columns"
			:rows="offers.data?.rows ?? []"
			:row-route="rowRoute"
			:row-height="56"
			:storage-key="storageKey"
			min-table-width="62rem"
			:loading="offers.pending"
			:refreshing="offers.refreshing"
			:error="offers.error?.message"
			empty-title="No offers"
			:empty-description="
				hasFilters
					? 'No offer matches these filters.'
					: 'Offers made from a candidate show here.'
			"
		>
			<template #cell="{ column: cell, row }">
				<span v-if="cell.key === 'candidate'" class="flex min-w-0 items-center gap-2.5">
					<UserAvatar :label="row.applicant_name" size="md" />
					<span class="flex min-w-0 flex-col">
						<span class="truncate font-medium text-ink-gray-9">{{
							row.applicant_name
						}}</span>
						<span class="truncate text-xs text-ink-gray-5">{{
							[row.designation, row.name].filter(Boolean).join(" · ")
						}}</span>
					</span>
				</span>
				<span v-else-if="cell.key === 'status'" class="flex flex-wrap items-center gap-1">
					<Badge
						:theme="COLUMN_BY_KEY[row.column].theme"
						:label="COLUMN_BY_KEY[row.column].label"
					/>
					<Badge
						v-if="approvalLabel(row)"
						:theme="approvalLabel(row)!.theme"
						:label="approvalLabel(row)!.label"
					/>
				</span>
				<span v-else-if="cell.key === 'ctc'" class="tabular-nums text-ink-gray-8">{{
					formatMoney(row.ctc, row.currency, row.number_format) ?? "—"
				}}</span>
				<span v-else-if="cell.key === 'pay_range'" class="flex min-w-0 flex-col gap-0.5">
					<span class="truncate text-sm tabular-nums text-ink-gray-8">{{
						payRangeLabel(row) ?? "—"
					}}</span>
					<span
						v-if="bandCheck(row)"
						class="text-xs"
						:class="{
							'text-ink-green-7': bandCheck(row)!.theme === 'green',
							'text-ink-amber-7': bandCheck(row)!.theme === 'amber',
							'text-ink-red-7': bandCheck(row)!.theme === 'red',
						}"
						>{{ bandCheck(row)!.label }}</span
					>
				</span>
				<span v-else-if="cell.key === 'joining'" class="text-sm tabular-nums">{{
					row.date_of_joining ? shortDate(row.date_of_joining) : "—"
				}}</span>
				<Tooltip v-else-if="cell.key === 'owner'" :text="row.owner.full_name">
					<span class="flex min-w-0 items-center gap-1.5">
						<UserAvatar
							:label="row.owner.full_name"
							:seed="row.owner.user"
							size="xs"
						/>
						<span class="truncate text-sm text-ink-gray-6">{{
							row.owner.full_name
						}}</span>
					</span>
				</Tooltip>
				<span v-else-if="cell.key === 'updated'" class="whitespace-nowrap text-sm">{{
					relativeTime(row.modified)
				}}</span>
			</template>
		</DataTable>
	</div>
	<TableFooter
		v-if="offers.data?.rows.length"
		v-model="pageLength"
		:row-count="offers.data.rows.length"
		:has-more="offers.hasMore"
		:count="offersCount.count"
		:count-more="offersCount.more"
		:count-loading="offersCount.loading"
		:loading="offers.loadingMore"
		:busy="offers.busy"
		@load-more="offers.loadMore"
		@count-all="offersCount.countAll"
	/>
</template>
