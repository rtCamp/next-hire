<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";

const props = withDefaults(defineProps<{ fade?: number }>(), { fade: 24 });

const box = ref<HTMLElement | null>(null);
const mask = ref("none");

function update() {
	const el = box.value;
	if (!el) return;
	const above = el.scrollTop > 1;
	const below = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
	const top = above ? `transparent, black ${props.fade}px` : "black";
	const bottom = below ? `black calc(100% - ${props.fade}px), transparent` : "black";
	mask.value = above || below ? `linear-gradient(to bottom, ${top}, ${bottom})` : "none";
}

let observer: ResizeObserver | null = null;
onMounted(() => {
	update();
	observer = new ResizeObserver(update);
	if (box.value) {
		observer.observe(box.value);
		Array.from(box.value.children).forEach((child) => observer?.observe(child));
	}
});
onBeforeUnmount(() => observer?.disconnect());
</script>

<template>
	<div
		ref="box"
		class="overflow-y-auto"
		:style="{ maskImage: mask, WebkitMaskImage: mask }"
		@scroll.passive="update"
	>
		<slot />
	</div>
</template>
