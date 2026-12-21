<script setup lang="ts">
import { computed } from "vue";
import { Badge } from "frappe-ui";
import SectionCard from "../../../components/SectionCard.vue";
import { formatCompactMoney, formatMoneyRange } from "../../../data/format";
import { payBand } from "../../../data/pay";
import type { OfferPage } from "../utils/api";

const props = defineProps<{ page: OfferPage }>();

const offer = computed(() => props.page.offer);
const ctc = computed(() => formatCompactMoney(offer.value.ctc, offer.value.currency));

const band = computed(() => {
	const job = props.page.job;
	const value = offer.value.ctc;
	const check =
		job &&
		payBand(value, offer.value.currency, {
			lower: job.lower_range,
			upper: job.upper_range,
			currency: job.currency,
			per: job.salary_per,
		});
	if (!job || !value || !check) return null;
	const { lower, upper } = check;
	const low = Math.min(lower, value);
	const high = Math.max(upper, value);
	const place = (amount: number) => ((amount - low) / (high - low)) * 100;
	const min = formatCompactMoney(lower, job.currency);
	const max = formatCompactMoney(upper, job.currency);
	const at = place(value);
	const labels: { role: string; text: string | null; at: number; current: boolean }[] = [];
	for (const label of [
		{ role: "ctc", text: ctc.value, at, current: true },
		{ role: "min", text: min, at: place(lower), current: false },
		{ role: "max", text: max, at: place(upper), current: false },
	])
		if (labels.every((kept) => Math.abs(kept.at - label.at) >= 12)) labels.push(label);
	const lines = {
		amber: `CTC ${ctc.value} is under the band's ${min} minimum. Raise it, or say why in the offer.`,
		red: `CTC ${ctc.value} is over the band's ${max} maximum. Change the job's pay range, or lower the CTC.`,
		green: `CTC ${ctc.value} fits the ${job.job_title} pay band of ${min} to ${max}.`,
	} as Record<string, string>;
	return {
		from: place(lower),
		to: place(upper),
		at,
		labels,
		label: check.label,
		theme: check.theme,
		line: lines[check.theme],
	};
});

function labelStyle(at: number) {
	if (at < 8) return { left: "0" };
	if (at > 92) return { right: "0" };
	return { left: `${at}%`, transform: "translateX(-50%)" };
}

const jobRange = computed(() => {
	const job = props.page.job;
	return job && !band.value
		? formatMoneyRange(
				job.lower_range,
				job.upper_range,
				job.currency,
				job.number_format,
				job.salary_per
		  )
		: null;
});
</script>

<template>
	<SectionCard title="Compensation">
		<template v-if="band" #actions>
			<Badge :theme="band.theme" :label="band.label" />
		</template>
		<div class="flex flex-col gap-2">
			<div v-if="ctc" class="flex items-baseline gap-2">
				<span class="text-3xl font-semibold tabular-nums text-ink-gray-9">{{ ctc }}</span>
				<span class="text-sm text-ink-gray-5">per year</span>
			</div>
			<p v-else class="text-sm text-ink-gray-5">No CTC on the offer yet.</p>
			<div v-if="band" class="flex flex-col gap-1.5 pt-1">
				<div class="relative h-2 rounded-full bg-surface-gray-3">
					<span
						class="absolute inset-y-0 rounded-full bg-surface-green-3"
						:style="{ left: `${band.from}%`, right: `${100 - band.to}%` }"
						aria-hidden="true"
					/>
					<span
						class="absolute -top-1 size-4 -translate-x-1/2 rounded-full border-2 border-outline-base bg-surface-gray-9 shadow"
						:style="{ left: `${band.at}%` }"
						aria-hidden="true"
					/>
				</div>
				<div class="relative h-4 text-xs tabular-nums text-ink-gray-5">
					<span
						v-for="label in band.labels"
						:key="label.role"
						class="absolute whitespace-nowrap"
						:class="label.current ? 'font-medium text-ink-gray-9' : ''"
						:style="labelStyle(label.at)"
					>
						{{ label.text }}
					</span>
				</div>
			</div>
			<p v-if="band" class="pt-1 text-p-sm text-ink-gray-6">{{ band.line }}</p>
			<p v-else-if="jobRange" class="text-sm text-ink-gray-6">
				Job's pay range: {{ jobRange }}
			</p>
		</div>
	</SectionCard>
</template>
