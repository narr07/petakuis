<script setup lang="ts">
	import type { TeamStanding } from '@petakuis/shared'

	defineProps<{ teams: TeamStanding[], mine?: number }>()
</script>

<template>
	<ol class="space-y-2">
		<li
			v-for="(t, idx) in teams"
			:key="t.team"
			class="flex items-center justify-between gap-3 rounded-lg border border-default px-3 py-2 text-sm"
		>
			<span class="flex min-w-0 items-center gap-2 font-medium text-highlighted">
				<span class="font-mono text-muted">#{{ idx + 1 }}</span>
				<span class="size-3 shrink-0 rounded-full" :style="{ backgroundColor: t.color }" />
				<span class="truncate">Tim {{ t.label }}{{ t.team === mine ? ' (timmu)' : '' }}</span>
			</span>
			<span class="shrink-0 font-mono text-muted">{{ t.average }} poin · {{ t.members }} siswa</span>
		</li>
	</ol>
</template>
