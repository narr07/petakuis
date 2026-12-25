<script setup lang="ts">
	import type { ReviewItem } from '@petakuis/shared'

	defineProps<{ items: ReviewItem[] }>()
</script>

<template>
	<section class="space-y-2">
		<h3 class="text-xs font-semibold uppercase text-muted">
			Pembahasan
		</h3>
		<UAlert
			v-if="items.length === 0"
			icon="i-lucide-party-popper"
			color="success"
			variant="subtle"
			title="Semua jawabanmu benar!"
		/>
		<template v-else>
			<p class="text-sm text-muted">
				{{ items.length }} soal belum tepat. Pelajari lagi, ya.
			</p>
			<ol class="space-y-2">
				<li v-for="item in items" :key="item.questionId" class="space-y-2 rounded-lg border border-default p-3 text-sm">
					<p class="font-medium text-highlighted">
						{{ item.prompt }}
					</p>
					<img
						v-if="item.imageUrl"
						:src="item.imageUrl"
						alt="Gambar soal"
						loading="lazy"
						class="max-h-40 max-w-full rounded-md border border-default bg-white object-contain"
					>
					<p class="flex items-start gap-1.5 text-error">
						<UIcon name="i-lucide-x" class="mt-0.5 size-4 shrink-0" />
						<span>{{ item.yourAnswer ? `Jawabanmu: ${item.yourAnswer}` : 'Belum dijawab' }}</span>
					</p>
					<p v-if="item.correctAnswer" class="flex items-start gap-1.5 text-success">
						<UIcon name="i-lucide-check" class="mt-0.5 size-4 shrink-0" />
						<span>Jawaban benar: {{ item.correctAnswer }}</span>
					</p>
					<p v-if="item.explanation" class="flex items-start gap-1.5 whitespace-pre-line text-toned">
						<UIcon name="i-lucide-lightbulb" class="mt-0.5 size-4 shrink-0 text-warning" />
						<span>{{ item.explanation }}</span>
					</p>
				</li>
			</ol>
		</template>
	</section>
</template>
