<script setup lang="ts">
import { computed, ref } from "vue";
import { Badge, Button, Spinner } from "frappe-ui";
import UserAvatar from "../../../components/UserAvatar.vue";
import { usePagedCall } from "../../../data/paged";
import { THEME_DOTS } from "../../../data/status";
import { formatMoney, shortDate } from "../../../data/format";
import {
	approvalLabel,
	bandCheck,
	payRangeLabel,
	GET_OFFERS,
	offerRoute,
	type OfferColumn,
	type Offers,
} from "../utils/api";

const props = defineProps<{
	column: OfferColumn;
	count: number;
	params: Record<string, unknown>;
}>();

const CARDS = 10;

const cardsPerLoad = ref(CARDS);
const offers = usePagedCall<Offers>(
	GET_OFFERS,
	() => ({ ...props.params, column: props.column.key }),
	cardsPerLoad
);
defineExpose({ reload: () => offers.reload() });

const moreLabel = computed(() => {
	const left = props.count - (offers.data?.rows.length ?? 0);
	return left > 0 ? `Show ${Math.min(CARDS, left)} more` : "Show more";
});
</script>

<template>
	<section
		:aria-label="column.label"
		class="flex max-h-full w-72 shrink-0 flex-col gap-2.5 rounded-4 bg-surface-gray-1 p-2.5"
	>
		<div class="flex flex-col gap-0.5 px-1">
			<div class="flex h-7 items-center gap-2">
				<span class="size-2 shrink-0 rounded-full" :class="THEME_DOTS[column.theme]" />
				<span class="grow truncate text-base font-medium text-ink-gray-8">{{
					column.label
				}}</span>
				<Spinner
					v-if="offers.refreshing"
					class="size-3.5 text-ink-gray-5"
					aria-label="Updating"
				/>
				<span class="text-xs tabular-nums text-ink-gray-5">{{ count }}</span>
			</div>
			<span class="truncate text-xs text-ink-gray-5">{{ column.description }}</span>
		</div>

		<div
			class="-mx-1 flex min-h-0 flex-col gap-3 overflow-y-auto px-1 pb-1 transition-opacity"
			:class="offers.refreshing ? 'opacity-50' : ''"
		>
			<template v-if="offers.pending">
				<div
					v-for="i in 2"
					:key="i"
					class="h-36 rounded-4 bg-surface-gray-2 motion-safe:animate-pulse"
				/>
			</template>
			<p v-else-if="offers.error" class="px-1 text-sm text-ink-red-7">
				{{ offers.error.message }}
			</p>
			<p
				v-else-if="!offers.data?.rows.length"
				class="rounded-4 border border-dashed border-outline-gray-2 px-3 py-6 text-center text-sm text-ink-gray-4"
			>
				Nothing here
			</p>

			<RouterLink
				v-for="row in offers.data?.rows"
				:key="row.name"
				:to="offerRoute(row.name)"
				class="flex shrink-0 flex-col gap-3 rounded-4 border bg-surface-elevation-2 p-3.5 transition-shadow hover:shadow-sm"
				:class="
					row.my_turn
						? 'border-outline-amber-3'
						: 'border-outline-gray-1 hover:border-outline-gray-2'
				"
			>
				<div class="flex min-w-0 items-center gap-3">
					<UserAvatar :label="row.applicant_name" size="md" />
					<span class="flex min-w-0 flex-1 flex-col gap-0.5">
						<span class="truncate text-base font-medium text-ink-gray-9">{{
							row.applicant_name
						}}</span>
						<span class="truncate text-sm text-ink-gray-5">{{
							row.designation ?? row.job ?? row.name
						}}</span>
					</span>
				</div>
				<div class="flex items-end justify-between gap-2">
					<span class="flex flex-col gap-0.5">
						<span class="text-xs text-ink-gray-5">CTC / yr</span>
						<span class="text-base font-medium tabular-nums text-ink-gray-9">{{
							formatMoney(row.ctc, row.currency, row.number_format) ?? "—"
						}}</span>
					</span>
					<span class="flex flex-col items-end gap-0.5">
						<span class="text-xs text-ink-gray-5">Joining</span>
						<span
							class="whitespace-nowrap text-sm font-medium tabular-nums text-ink-gray-9"
							>{{ row.date_of_joining ? shortDate(row.date_of_joining) : "—" }}</span
						>
					</span>
				</div>
				<div
					v-if="payRangeLabel(row)"
					class="flex items-center justify-between gap-2 rounded-4 bg-surface-gray-1 px-2.5 py-1.5"
				>
					<span class="flex min-w-0 flex-col">
						<span class="text-xs text-ink-gray-5">Job pay range</span>
						<span class="truncate text-sm tabular-nums text-ink-gray-8">{{
							payRangeLabel(row)
						}}</span>
					</span>
					<Badge
						v-if="bandCheck(row)"
						size="sm"
						:theme="bandCheck(row)!.theme"
						:label="bandCheck(row)!.label"
					/>
				</div>
				<div v-if="approvalLabel(row)" class="flex">
					<Badge
						size="sm"
						:theme="approvalLabel(row)!.theme"
						:label="approvalLabel(row)!.label"
					/>
				</div>
			</RouterLink>

			<Button
				v-if="offers.hasMore"
				variant="ghost"
				:label="moreLabel"
				:loading="offers.loadingMore"
				@click="offers.loadMore"
			/>
		</div>
	</section>
</template>
