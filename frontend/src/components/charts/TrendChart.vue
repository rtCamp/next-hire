<script setup lang="ts">
import { computed, ref, useTemplateRef } from "vue";
import { niceTicks } from "../../data/chart";

export type TrendSeries = {
	key: string;
	label: string;
	color: string;
	values: (number | null)[];
	/** A dashed line, for a target rather than a reading. */
	dashed?: boolean;
};

const props = withDefaults(
	defineProps<{
		labels: string[];
		series: TrendSeries[];
		/** What the chart shows, for screen readers. For example "Applications per month". */
		caption: string;
		/** Fill the area under each line. */
		area?: boolean;
		/** Draw a dot on every point. */
		dots?: boolean;
		/** Key of the series to draw in front. The others fade. */
		focus?: string | null;
		/** Heading of the hover tooltip, per point. Defaults to the x label. */
		tooltipTitle?: (index: number) => string;
		unit?: string;
	}>(),
	{ area: false, dots: false, focus: null, tooltipTitle: undefined, unit: "" }
);

// The plot draws in a 1000 x 200 box. preserveAspectRatio="none" stretches it to the card.
const WIDTH = 1000;
const HEIGHT = 200;

const ticks = computed(() =>
	niceTicks(Math.max(0, ...props.series.flatMap((s) => s.values.map((v) => v ?? 0))))
);
const top = computed(() => ticks.value[ticks.value.length - 1] || 1);

function x(index: number): number {
	const n = props.labels.length;
	return n <= 1 ? WIDTH / 2 : (index / (n - 1)) * WIDTH;
}

function y(value: number): number {
	return HEIGHT - (value / top.value) * HEIGHT;
}

/** A null value breaks the line, so each run of values is its own polyline. */
function segments(values: (number | null)[]): string[] {
	const runs: string[][] = [[]];
	values.forEach((value, index) => {
		if (value == null) runs.push([]);
		else runs[runs.length - 1].push(`${x(index)},${y(value)}`);
	});
	return runs.filter((run) => run.length).map((run) => run.join(" "));
}

/** A value with no neighbour is a line of one point, which draws nothing: it gets a dot. */
function alone(values: (number | null)[], index: number): boolean {
	return values[index - 1] == null && values[index + 1] == null;
}

function areaPoints(segment: string): string {
	const points = segment.split(" ");
	const first = points[0].split(",")[0];
	const last = points[points.length - 1].split(",")[0];
	return `${segment} ${last},${HEIGHT} ${first},${HEIGHT}`;
}

const plot = useTemplateRef("plot");
const hovered = ref<number | null>(null);

function onMove(event: { clientX: number }) {
	const box = plot.value?.getBoundingClientRect();
	if (!box || !props.labels.length) return;
	const ratio = Math.min(Math.max((event.clientX - box.left) / box.width, 0), 1);
	hovered.value = Math.round(ratio * (props.labels.length - 1));
}

const hoverItems = computed(() => {
	if (hovered.value == null) return [];
	const index = hovered.value;
	return props.series
		.filter((s) => s.values[index] != null && (!props.focus || s.key === props.focus))
		.map((s) => ({ ...s, value: s.values[index] as number }))
		.sort((a, b) => b.value - a.value);
});

function opacity(key: string): number {
	return props.focus && props.focus !== key ? 0.22 : 1;
}

const percent = (value: number, total: number) => `${(value / total) * 100}%`;

function onKey(event: { key: string; preventDefault: () => void }) {
	const last = props.labels.length - 1;
	if (last < 0) return;
	const current = hovered.value ?? last;
	const next = {
		ArrowLeft: Math.max(current - 1, 0),
		ArrowRight: Math.min(current + 1, last),
		Home: 0,
		End: last,
	}[event.key];
	if (next === undefined) return;
	event.preventDefault();
	hovered.value = next;
}

function title(index: number): string {
	return props.tooltipTitle ? props.tooltipTitle(index) : props.labels[index];
}

const reading = computed(() =>
	hovered.value == null
		? ""
		: `${title(hovered.value)}: ${hoverItems.value
				.map((item) => `${item.label} ${item.value}${props.unit}`)
				.join(", ")}`
);
</script>

<template>
	<div class="flex min-h-0 flex-1 gap-2">
		<div
			class="flex w-6 flex-col justify-between pb-6 text-right text-2xs tabular-nums text-ink-gray-5"
			aria-hidden="true"
		>
			<span v-for="tick in [...ticks].reverse()" :key="tick">{{ tick }}</span>
		</div>
		<div class="flex min-w-0 flex-1 flex-col">
			<div
				ref="plot"
				class="relative flex-1 rounded-1 border-b border-outline-gray-2 outline-none focus-visible:ring-2 focus-visible:ring-outline-gray-3"
				tabindex="0"
				role="group"
				:aria-label="`${caption}. Use the left and right arrow keys to read each point.`"
				:style="{
					backgroundImage: 'linear-gradient(var(--outline-gray-1) 1px, transparent 1px)',
					backgroundSize: `100% ${100 / (ticks.length - 1)}%`,
				}"
				@pointermove="onMove"
				@pointerleave="hovered = null"
				@keydown="onKey"
				@focus="hovered = hovered ?? labels.length - 1"
				@blur="hovered = null"
			>
				<span class="sr-only" aria-live="polite">{{ reading }}</span>
				<svg
					:viewBox="`0 0 ${WIDTH} ${HEIGHT}`"
					preserveAspectRatio="none"
					class="absolute inset-0 size-full overflow-visible"
					aria-hidden="true"
				>
					<g v-for="s in series" :key="s.key" :opacity="opacity(s.key)">
						<template v-for="segment in segments(s.values)" :key="segment">
							<polygon
								v-if="area"
								:points="areaPoints(segment)"
								:fill="s.color"
								fill-opacity="0.12"
							/>
							<polyline
								:points="segment"
								fill="none"
								:stroke="s.color"
								:stroke-width="focus === s.key ? 2.5 : 2"
								:stroke-dasharray="s.dashed ? '6 4' : undefined"
								vector-effect="non-scaling-stroke"
							/>
						</template>
					</g>
					<line
						v-if="hovered != null"
						:x1="x(hovered)"
						:x2="x(hovered)"
						y1="0"
						:y2="HEIGHT"
						stroke="var(--outline-gray-3)"
						vector-effect="non-scaling-stroke"
					/>
				</svg>

				<template v-for="s in series" :key="`dots-${s.key}`">
					<template v-for="(value, index) in s.values" :key="index">
						<span
							v-if="
								value != null &&
								(dots || hovered === index || alone(s.values, index))
							"
							aria-hidden="true"
							class="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-outline-base"
							:style="{
								left: percent(x(index), WIDTH),
								top: percent(y(value), HEIGHT),
								background: s.color,
								opacity: hovered === index ? 1 : opacity(s.key),
							}"
						/>
					</template>
				</template>

				<div
					v-if="hovered != null && hoverItems.length"
					class="pointer-events-none absolute top-[12%] z-10 flex min-w-32 max-w-60 flex-col gap-1 rounded-4 bg-surface-base px-2 py-1.5 text-2xs shadow-lg"
					:style="
						x(hovered) > WIDTH * 0.6
							? { right: `calc(${100 - (x(hovered) / WIDTH) * 100}% + 8px)` }
							: { left: `calc(${(x(hovered) / WIDTH) * 100}% + 8px)` }
					"
				>
					<span class="font-medium text-ink-gray-9">
						{{ title(hovered) }}
					</span>
					<span
						v-for="item in hoverItems"
						:key="item.key"
						class="flex items-center gap-1.5 text-ink-gray-6"
					>
						<span
							class="size-1.5 shrink-0 rounded-full"
							:style="{ background: item.color }"
						/>
						<span class="min-w-0 flex-1 truncate">{{ item.label }}</span>
						<span class="ml-2 tabular-nums text-ink-gray-9"
							>{{ item.value }}{{ unit }}</span
						>
					</span>
				</div>
			</div>
			<div
				class="flex justify-between pt-1.5 text-2xs text-ink-gray-5"
				:class="labels.length === 1 ? 'justify-center' : ''"
				aria-hidden="true"
			>
				<span v-for="(label, index) in labels" :key="index">{{ label }}</span>
			</div>
		</div>
		<div class="sr-only">
			<table>
				<caption>
					{{
						caption
					}}
				</caption>
				<thead>
					<tr>
						<th scope="col">Period</th>
						<th v-for="s in series" :key="s.key" scope="col">{{ s.label }}</th>
					</tr>
				</thead>
				<tbody>
					<tr v-for="(label, index) in labels" :key="index">
						<th scope="row">{{ title(index) }}</th>
						<td v-for="s in series" :key="s.key">
							{{ s.values[index] == null ? "–" : `${s.values[index]}${unit}` }}
						</td>
					</tr>
				</tbody>
			</table>
		</div>
	</div>
</template>
