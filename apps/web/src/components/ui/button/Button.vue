<script setup lang="ts">
import type { HTMLAttributes } from "vue"
import { Primitive, type PrimitiveProps } from "reka-ui"
import { cn } from "@/lib/utils"
import { type ButtonVariants, buttonVariants } from "."

// Spelled out instead of `extends PrimitiveProps`: Vue's SFC compiler cannot
// resolve imported prop types with TypeScript 7 (vuejs/core#15997).
interface Props {
	as?: PrimitiveProps["as"]
	asChild?: boolean
	variant?: ButtonVariants["variant"]
	size?: ButtonVariants["size"]
	class?: HTMLAttributes["class"]
}

const props = withDefaults(defineProps<Props>(), {
	as: "button",
})
</script>

<template>
	<Primitive
		:as="as"
		:as-child="asChild"
		:class="cn(buttonVariants({ variant, size }), props.class)"
	>
		<slot />
	</Primitive>
</template>
