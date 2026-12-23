<script setup lang="ts">
import type { HTMLAttributes } from "vue"
import { Separator, type SeparatorProps } from "reka-ui"
import { cn } from "@/lib/utils"

// Spelled out instead of `SeparatorProps & {…}`: Vue's SFC compiler cannot
// resolve imported prop types with TypeScript 7 (vuejs/core#15997).
interface Props {
	orientation?: SeparatorProps["orientation"]
	decorative?: boolean
	class?: HTMLAttributes["class"]
}

const props = withDefaults(defineProps<Props>(), {
	orientation: "horizontal",
	decorative: true,
})
</script>

<template>
	<Separator
		:decorative="decorative"
		:orientation="orientation"
		:class="
			cn(
				'bg-border shrink-0 data-[orientation=horizontal]:h-px data-[orientation=horizontal]:w-full data-[orientation=vertical]:h-full data-[orientation=vertical]:w-px',
				props.class,
			)
		"
	/>
</template>
