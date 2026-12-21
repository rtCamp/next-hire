<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { Button } from "frappe-ui";
import { useCachedCall } from "../../../data/call";
import { GET_OFFER_LETTER, letterPdfUrl, type OfferLetter } from "../utils/api";

const props = withDefaults(
	defineProps<{
		offer: string;
		compact?: boolean;
	}>(),
	{ compact: false }
);
const emit = defineEmits<{ open: [] }>();

const letter = useCachedCall<OfferLetter>(GET_OFFER_LETTER, () => ({ name: props.offer }));
const PAGE_WIDTH = 820;
const THUMB_HEIGHT = 240;
const thumb = ref<HTMLElement | null>(null);
const width = ref(0);
let observer: ResizeObserver | null = null;
watch(thumb, (element) => {
	observer?.disconnect();
	if (!element) return;
	width.value = element.clientWidth;
	observer = new ResizeObserver(() => (width.value = element.clientWidth));
	observer.observe(element);
});
onBeforeUnmount(() => observer?.disconnect());
const scale = computed(() => (width.value ? width.value / PAGE_WIDTH : 0.42));
const frameStyle = computed(() =>
	props.compact
		? {
				width: `${PAGE_WIDTH}px`,
				height: `${Math.ceil(THUMB_HEIGHT / scale.value)}px`,
				transform: `scale(${scale.value})`,
				transformOrigin: "top left",
		  }
		: { width: "100%", height: "70vh" }
);
</script>

<template>
	<div class="flex flex-col gap-2">
		<div
			v-if="letter.pending"
			class="rounded-4 bg-surface-gray-2 motion-safe:animate-pulse"
			:class="compact ? 'h-60' : 'h-[70vh]'"
		/>
		<p
			v-else-if="letter.error || !letter.data?.html"
			class="rounded-4 border border-dashed border-outline-gray-2 px-3 py-6 text-center text-sm text-ink-gray-5"
		>
			{{ letter.error?.message ?? letter.data?.error ?? "The letter cannot be shown." }}
		</p>
		<button
			v-else-if="compact"
			ref="thumb"
			type="button"
			class="block h-60 w-full overflow-hidden rounded-4 border border-outline-gray-1 bg-surface-base text-left hover:border-outline-gray-3"
			aria-label="Open the offer letter"
			@click="emit('open')"
		>
			<iframe
				:srcdoc="letter.data.html"
				sandbox=""
				tabindex="-1"
				title="Offer letter preview"
				class="pointer-events-none border-0"
				:style="frameStyle"
			/>
		</button>
		<iframe
			v-else
			:srcdoc="letter.data.html"
			sandbox=""
			title="Offer letter"
			class="rounded-4 border border-outline-gray-1 bg-surface-base"
			:style="frameStyle"
		/>
		<div class="flex flex-wrap items-center justify-between gap-2">
			<span class="text-sm text-ink-gray-5">{{
				letter.data?.print_format ?? "Print format"
			}}</span>
			<Button
				v-if="letter.data?.html"
				variant="ghost"
				size="sm"
				icon-left="lucide-download"
				label="Download PDF"
				:href="letterPdfUrl(offer)"
			/>
		</div>
	</div>
</template>
