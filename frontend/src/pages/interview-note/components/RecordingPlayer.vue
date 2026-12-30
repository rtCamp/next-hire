<script setup lang="ts">
defineProps<{ src: string }>();
</script>

<template>
	<div class="relative aspect-video w-full overflow-hidden rounded-3 bg-surface-gray-2">
		<iframe
			:src="src"
			title="Recording"
			width="100%"
			height="100%"
			allow="autoplay; fullscreen"
			allowfullscreen
			class="absolute inset-0 size-full border-0"
		/>
	</div>
</template>
