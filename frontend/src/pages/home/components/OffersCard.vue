<script setup lang="ts">
import { computed, ref } from "vue";
import { Badge, Button } from "frappe-ui";
import UserAvatar from "../../../components/UserAvatar.vue";
import ConfirmSend from "../../../components/ConfirmSend.vue";
import SectionCard from "../../../components/SectionCard.vue";
import DataState from "../../../components/state/DataState.vue";
import SkeletonList from "../../../components/skeleton/SkeletonList.vue";
import { sendReminder, useHomeCall, type Offers } from "../utils/api";
import { useRouter } from "vue-router";
import { plural, shortDate } from "../../../data/format";

// Waiting longer than this many days shows in red.
const LATE_REPLY_DAYS = 5;

// An offer that expires within this many days shows in amber.
const EXPIRY_WARNING_DAYS = 3;

const router = useRouter();
const offers = useHomeCall<Offers>("get_offers", () => ({ limit: 3 }));
// Nudge emails the candidate, so it asks first.
const nudgeOpen = ref(false);
const nudgeRow = ref<{ name: string; applicant_name: string } | null>(null);
function askNudge(row: { name: string; applicant_name: string }) {
	nudgeRow.value = row;
	nudgeOpen.value = true;
}

function expiry(days: number): { label: string; theme: "red" | "amber" | "gray" } {
	if (days < 0) return { label: "Expired", theme: "red" };
	if (days === 0) return { label: "Expires today", theme: "red" };
	return {
		label: `Expires in ${plural(days, "day")}`,
		theme: days <= EXPIRY_WARNING_DAYS ? "amber" : "gray",
	};
}

function waiting(days: number | null): { label: string; theme: "gray" | "red" } {
	if (days == null) return { label: "Waiting", theme: "gray" };
	if (days > LATE_REPLY_DAYS) return { label: `No reply · ${days} days`, theme: "red" };
	return { label: days ? `Waiting ${plural(days, "day")}` : "Sent today", theme: "gray" };
}

const history = computed(() => offers.data?.history);
const hasHistory = computed(
	() =>
		history.value &&
		history.value.accepted + history.value.rejected + history.value.waiting > 0
);
</script>

<template>
	<SectionCard title="Offers in flight">
		<template v-if="offers.data?.waiting" #badge>
			<Badge theme="amber" :label="`${offers.data.waiting} waiting`" />
		</template>
		<DataState
			:loading="offers.pending"
			:refreshing="offers.refreshing"
			:error="offers.error?.message"
			:empty="!offers.data?.rows.length && !hasHistory"
			title="No offers waiting"
			description="Offers sent to candidates will show here until they reply."
		>
			<template #skeleton><SkeletonList :rows="3" lead="avatar" /></template>
			<div class="flex grow flex-col">
				<p v-if="!offers.data?.rows.length" class="py-2.5 text-sm text-ink-gray-5">
					No offer is waiting for a reply.
				</p>
				<div
					v-for="row in offers.data?.rows"
					:key="row.name"
					class="relative flex items-center gap-2.5 border-b border-outline-gray-1 py-2.5"
				>
					<button
						type="button"
						class="absolute inset-0"
						:aria-label="`Open the offer to ${row.applicant_name}`"
						@click="router.push({ name: 'Offer', params: { name: row.name } })"
					/>
					<UserAvatar :label="row.applicant_name" size="lg" />
					<span class="flex min-w-0 grow flex-col gap-1">
						<span class="truncate text-base font-medium text-ink-gray-9">{{
							row.applicant_name
						}}</span>
						<span class="truncate text-xs text-ink-gray-5">
							{{
								[
									row.designation,
									row.offer_date && `sent ${shortDate(row.offer_date)}`,
								]
									.filter(Boolean)
									.join(" · ")
							}}
						</span>
					</span>
					<span class="flex shrink-0 flex-col items-end gap-1">
						<Badge
							v-if="row.expires_in != null"
							:theme="expiry(row.expires_in).theme"
							:label="expiry(row.expires_in).label"
						/>
						<Badge
							v-else
							:theme="waiting(row.days_waiting).theme"
							:label="waiting(row.days_waiting).label"
						/>
					</span>
					<Button
						v-if="offers.data?.can_nudge"
						class="relative shrink-0"
						icon-left="lucide-bell-ring"
						:aria-label="`Nudge ${row.applicant_name}`"
						@click="askNudge(row)"
					>
						Nudge
					</Button>
				</div>
				<div v-if="history && hasHistory" class="mt-auto flex flex-col gap-1.5 pt-3">
					<span
						class="flex h-1.5 gap-0.5 overflow-hidden rounded-full"
						aria-hidden="true"
					>
						<span class="bg-surface-green-7" :style="{ flex: history.accepted }" />
						<span class="bg-surface-orange-6" :style="{ flex: history.rejected }" />
						<span class="bg-surface-gray-3" :style="{ flex: history.waiting }" />
					</span>
					<span class="text-xs text-ink-gray-6">
						Last {{ offers.data?.history_days }} days:
						<span class="text-ink-gray-9">{{ history.accepted }} accepted</span>
						· {{ history.rejected }} declined · {{ history.waiting }} waiting
					</span>
				</div>
			</div>
		</DataState>
		<ConfirmSend
			v-if="nudgeRow"
			v-model:open="nudgeOpen"
			:title="`Nudge ${nudgeRow.applicant_name}?`"
			:message="`This emails the job offer reminder to ${nudgeRow.applicant_name}. They can get one a day at most.`"
			:send="() => sendReminder('nudge_offer', { name: nudgeRow!.name })"
		/>
	</SectionCard>
</template>
