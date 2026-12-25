<script setup lang="ts">
import { computed } from "vue";
import { NumberCard } from "frappe-ui/charts";
import { JobState } from "../../../constants";
import type { Job } from "../utils/api";
import { plural, shortDate } from "../../../data/format";

const props = defineProps<{ job: Job }>();

type Tile = {
	key: string;
	label: string;
	value: number;
	delta?: number | null;
	caption: string;
};

// A tile whose doctype the user cannot read is left out.
const tiles = computed<Tile[]>(() => {
	const { summary, vacancies } = props.job;
	const tiles: Tile[] = [];
	if (summary.active != null)
		tiles.push({
			key: "active",
			label: "Active candidates",
			value: summary.active,
			delta: summary.new || null,
			caption: summary.new ? "new" : "None new",
		});
	if (summary.in_interviews != null)
		tiles.push({
			key: "interviews",
			label: "In interviews",
			value: summary.in_interviews,
			caption: `${plural(summary.interviews_this_week ?? 0, "interview")} this week`,
		});
	if (summary.filled != null)
		tiles.push({
			key: "filled",
			label: "Openings filled",
			value: summary.filled,
			caption: [
				vacancies ? `of ${plural(vacancies, "opening")}` : "No openings set",
				summary.offers_out != null && `${summary.offers_out} offers out`,
			]
				.filter(Boolean)
				.join(" · "),
		});
	const waiting = props.job.state === JobState.DRAFT || props.job.state === JobState.APPROVED;
	const rejected = Boolean(props.job.approval?.rejected);
	tiles.push({
		key: "days_open",
		label: "Days open",
		value: waiting || rejected ? 0 : props.job.days_open,
		caption: rejected
			? "Rejected, never opened"
			: waiting
			? "Not open yet"
			: props.job.opened_on
			? `Opened ${shortDate(props.job.opened_on)}`
			: "Never opened",
	});
	return tiles;
});
</script>

<template>
	<div
		class="grid grid-cols-[repeat(auto-fit,minmax(10.5rem,1fr))] gap-4 max-sm:grid-cols-2 max-sm:gap-2 max-sm:[&>:last-child:nth-child(odd)]:col-span-2"
	>
		<NumberCard
			v-for="tile in tiles"
			:key="tile.key"
			:title="tile.label"
			:value="tile.value"
			:delta="tile.delta ?? null"
			:delta-caption="tile.caption"
		/>
	</div>
</template>
