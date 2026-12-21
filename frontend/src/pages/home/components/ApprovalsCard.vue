<script setup lang="ts">
import { Badge } from "frappe-ui";
import UserAvatar from "../../../components/UserAvatar.vue";
import SectionCard from "../../../components/SectionCard.vue";
import DataState from "../../../components/state/DataState.vue";
import { useCachedCall } from "../../../data/call";
import { plural, relativeTime } from "../../../data/format";
import { GET_WAITING_OFFERS, type WaitingOffer } from "../../offer/utils/api";

const offers = useCachedCall<{ total: number; rows: WaitingOffer[] }>(GET_WAITING_OFFERS, () => ({
	limit: 5,
}));
</script>

<template>
	<SectionCard v-if="offers.error || offers.data?.total" title="Waiting for your approval">
		<template v-if="offers.data?.total" #badge>
			<Badge theme="amber" :label="plural(offers.data.total, 'offer')" />
		</template>
		<DataState
			:refreshing="offers.refreshing"
			:error="offers.error?.message"
			:empty="!offers.data?.rows.length"
			title="Nothing to approve"
		>
			<RouterLink
				v-for="row in offers.data?.rows"
				:key="row.name"
				:to="{ name: 'Offer', params: { name: row.name } }"
				class="flex items-center gap-2.5 border-b border-outline-gray-1 py-2.5 last:border-b-0"
			>
				<UserAvatar :label="row.applicant_name" size="lg" />
				<span class="flex min-w-0 grow flex-col gap-1">
					<span class="truncate text-base font-medium text-ink-gray-9">{{
						row.applicant_name
					}}</span>
					<span class="truncate text-xs text-ink-gray-5">
						{{
							[row.designation, row.asked_by && `from ${row.asked_by}`]
								.filter(Boolean)
								.join(" · ")
						}}
					</span>
				</span>
				<span class="flex shrink-0 flex-col items-end gap-1">
					<Badge theme="amber" :label="row.step_name" />
					<span class="text-xs text-ink-gray-5">{{ relativeTime(row.since) }}</span>
				</span>
			</RouterLink>
		</DataState>
	</SectionCard>
</template>
