<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { useColorScheme } from "frappe-ui";

const props = defineProps<{ html: string }>();
const { resolvedColorScheme } = useColorScheme();

const scheme = computed(() => (resolvedColorScheme.value === "dark" ? "dark" : "light"));
const QUOTES = ".gmail_quote, .yahoo_quoted, blockquote[type='cite']";
const MARKERS = "#appendonsend, #divRplyFwdMsg, .reply-to-content";

function fold(doc: Document) {
	const wrap = (nodes: Node[]) => {
		if (!nodes.length || !nodes[0].parentNode) return;
		const details = doc.createElement("details");
		details.className = "nh-quote";
		const summary = doc.createElement("summary");
		summary.textContent = "Show quoted text";
		nodes[0].parentNode.insertBefore(details, nodes[0]);
		details.append(summary, ...nodes);
	};
	doc.querySelectorAll(MARKERS).forEach((marker) => {
		const after: Node[] = [];
		for (let node = marker.nextSibling; node; node = node.nextSibling) after.push(node);
		wrap(after);
	});
	doc.querySelectorAll(QUOTES).forEach((quote) => {
		if (!quote.closest("details.nh-quote")) wrap([quote]);
	});
}

const host = ref<HTMLElement | null>(null);
const muted = ref<HTMLElement | null>(null);
const link = ref<HTMLElement | null>(null);
const chip = ref<HTMLElement | null>(null);
const mounted = ref(false);
onMounted(() => (mounted.value = true));

function styles(dark: boolean): string {
	const base = getComputedStyle(host.value!);
	const gray = getComputedStyle(muted.value!).color;
	const blue = getComputedStyle(link.value!).color;
	const chipStyle = getComputedStyle(chip.value!);
	return `
		:root { color-scheme: ${dark ? "dark" : "light"}; }
		html, body { margin: 0; padding: 0; background: transparent; }
		body { font-family: ${base.fontFamily}; font-size: 14px; line-height: 1.5;
			color: ${base.color}; overflow-wrap: anywhere; }
		img, video { max-width: 100%; height: auto; }
		table { max-width: 100%; }
		a { color: ${blue}; }
		p { margin: 0 0 0.75em; }
		pre { white-space: pre-wrap; }
		blockquote { margin: 0 0 0 0.25em; padding-left: 0.75em;
			border-left: 2px solid ${chipStyle.borderColor}; color: ${gray}; }
		${
			dark
				? `body * { color: inherit !important; background-color: transparent !important;
					border-color: ${chipStyle.borderColor} !important; }
				a, a * { color: ${blue} !important; }`
				: ""
		}
		details.nh-quote > summary { display: inline-block; list-style: none; cursor: pointer;
			margin: 4px 0; padding: 0 6px; border-radius: 4px; font-size: 12px;
			color: ${gray} !important; background: ${chipStyle.backgroundColor} !important; }
		details.nh-quote > summary::-webkit-details-marker { display: none; }
		details.nh-quote[open] > summary { margin-bottom: 8px; }
	`;
}

const srcdoc = computed(() => {
	if (!mounted.value) return "";
	const doc = new DOMParser().parseFromString(props.html, "text/html");
	fold(doc);
	const css = styles(scheme.value === "dark");
	return `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>${css}</style></head><body>${doc.body.innerHTML}</body></html>`;
});

const frame = ref<HTMLIFrameElement | null>(null);
const height = ref(0);
let observer: ResizeObserver | null = null;
function onLoad() {
	observer?.disconnect();
	const doc = frame.value?.contentDocument;
	if (!doc?.body) return;
	const measure = () => {
		// Not scrollHeight: in a frame it is never under the frame's height, so it would not shrink.
		height.value = doc.documentElement.offsetHeight;
	};
	observer = new ResizeObserver(measure);
	observer.observe(doc.body);
	measure();
}
onBeforeUnmount(() => observer?.disconnect());
</script>

<template>
	<div ref="host" class="text-ink-gray-8">
		<span ref="muted" class="hidden text-ink-gray-5" />
		<span ref="link" class="hidden text-ink-blue-link" />
		<span ref="chip" class="hidden border-outline-gray-2 bg-surface-gray-2" />
		<iframe
			v-if="srcdoc"
			ref="frame"
			:srcdoc="srcdoc"
			title="Email"
			sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
			class="block w-full border-0"
			:style="{ height: `${height}px`, colorScheme: scheme }"
			@load="onLoad"
		/>
	</div>
</template>
