<script setup lang="ts">
	import { AVATAR_COLORWAYS, type LeaderboardEntry, type TeamStanding } from '@petakuis/shared'

	/** Pengumuman juara di akhir sesi: juara 3, 2, lalu 1 muncul bergantian, disusul peringkat lengkap. */
	const props = defineProps<{
		title: string
		entries: LeaderboardEntry[]
		teams?: TeamStanding[]
	}>()
	const open = defineModel<boolean>('open', { default: false })

	const { prefs } = useGamePrefs()
	const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)')

	const tab = ref('siswa')
	const tabs = [
		{ label: 'Tim', value: 'tim', icon: 'i-lucide-users' },
		{ label: 'Siswa', value: 'siswa', icon: 'i-lucide-user' }
	]

	interface Row { id: string, name: string, score: number, note: string, sprite?: string, color?: string }
	const rows = computed<Row[]>(() => tab.value === 'tim'
		? (props.teams ?? []).filter(t => t.members > 0).map(t => ({
			id: `tim-${t.team}`,
			name: `Tim ${t.label}`,
			score: t.average,
			note: `${t.members} siswa`,
			color: t.color
		}))
		: props.entries.map(e => ({
			id: e.id,
			name: e.nickname,
			score: e.score,
			note: `${e.correctCount}/${e.totalQuestions} benar`,
			sprite: (AVATAR_COLORWAYS.find(c => c.id === e.colorway) ?? AVATAR_COLORWAYS[0]!).spriteUrl
		})))

	/** Susunan panggung: juara 2 di kiri, 1 di tengah, 3 di kanan. */
	const STAGE = [
		{ rank: 2, height: 'h-28 sm:h-40', color: 'bg-slate-400', order: 'order-1' },
		{ rank: 1, height: 'h-40 sm:h-56', color: 'bg-amber-500', order: 'order-2' },
		{ rank: 3, height: 'h-20 sm:h-28', color: 'bg-orange-700', order: 'order-3' }
	] as const

	/** Peringkat terendah yang sudah tampil; 4 = belum ada, 1 = semua sudah tampil. */
	const revealed = ref(4)
	const done = computed(() => revealed.value <= 1)
	let timer: ReturnType<typeof setTimeout> | undefined

	function sound(name: Parameters<typeof playSound>[0]) {
		if (prefs.value.sound) playSound(name)
	}

	function revealNext() {
		revealed.value--
		sound(done.value ? 'finish' : 'open')
		if (!done.value) timer = setTimeout(revealNext, revealed.value === 2 ? 2000 : 1400)
	}

	function start() {
		clearTimeout(timer)
		if (reducedMotion.value) {
			revealed.value = 1
			return
		}
		// Kurang dari tiga peserta: mulai dari peringkat terakhir yang ada.
		revealed.value = Math.min(3, Math.max(1, rows.value.length)) + 1
		timer = setTimeout(revealNext, 900)
	}

	watch(open, (isOpen) => {
		clearTimeout(timer)
		if (!isOpen) return
		tab.value = props.teams?.length ? 'tim' : 'siswa'
		start()
	}, { immediate: true })
	onBeforeUnmount(() => clearTimeout(timer))

	const CONFETTI = ['#ef4444', '#3b82f6', '#22c55e', '#eab308', '#a855f7', '#f97316']
</script>

<template>
	<UModal
		v-model:open="open"
		fullscreen
		title="Peringkat akhir"
		:description="title"
		:ui="{ body: 'relative overflow-x-hidden' }"
	>
		<template #body>
			<div v-if="done && !reducedMotion" aria-hidden="true" class="pointer-events-none absolute inset-0 overflow-hidden">
				<span
					v-for="n in 48"
					:key="n"
					class="konfeti absolute -top-4 h-3 w-2"
					:style="{
						left: `${(n * 37) % 100}%`,
						backgroundColor: CONFETTI[n % CONFETTI.length],
						animationDelay: `${(n % 12) * 0.16}s`,
						animationDuration: `${2.6 + (n % 5) * 0.4}s`
					}"
				/>
			</div>

			<div class="mx-auto flex max-w-3xl flex-col gap-8">
				<UTabs
					v-if="teams?.length"
					v-model="tab"
					:items="tabs"
					:content="false"
					class="mx-auto w-full max-w-xs"
					@update:model-value="start"
				/>

				<div class="flex items-end justify-center gap-2 pt-4 sm:gap-4" aria-live="polite">
					<div
						v-for="s in STAGE"
						:key="`${tab}-${s.rank}`"
						class="flex min-w-0 flex-1 flex-col items-center"
						:class="s.order"
					>
						<template v-if="rows[s.rank - 1]">
							<div
								class="flex w-full flex-col items-center text-center transition duration-500"
								:class="revealed <= s.rank ? 'opacity-100' : 'translate-y-6 opacity-0'"
								:aria-hidden="revealed > s.rank"
								:data-juara="s.rank"
							>
								<UIcon v-if="s.rank === 1" name="i-lucide-crown" class="size-9 text-amber-500" />
								<span
									v-if="rows[s.rank - 1]!.sprite"
									class="block size-16 bg-no-repeat sm:size-20"
									:style="{
										backgroundImage: `url(${rows[s.rank - 1]!.sprite})`,
										backgroundSize: '900% 100%',
										imageRendering: 'pixelated'
									}"
								/>
								<span v-else class="my-2 block size-12 rounded-full" :style="{ backgroundColor: rows[s.rank - 1]!.color }" />
								<p class="w-full truncate text-base font-bold text-highlighted sm:text-xl">
									{{ rows[s.rank - 1]!.name }}
								</p>
								<p class="font-mono text-sm text-muted">
									{{ rows[s.rank - 1]!.score }} poin
								</p>
							</div>
							<div
								class="mt-2 flex w-full origin-bottom items-start justify-center rounded-t-lg pt-3 text-4xl font-black text-white transition-transform duration-500 sm:text-6xl"
								:class="[s.height, s.color, revealed <= s.rank ? 'scale-y-100' : 'scale-y-0']"
							>
								{{ s.rank }}
							</div>
						</template>
					</div>
				</div>

				<ol v-if="done" class="space-y-2" aria-label="Peringkat lengkap">
					<li
						v-for="(row, idx) in rows"
						:key="row.id"
						class="flex items-center justify-between gap-3 rounded-lg border border-default bg-default px-4 py-2.5"
					>
						<span class="flex min-w-0 items-center gap-3">
							<span class="w-8 shrink-0 font-mono font-bold text-muted">#{{ idx + 1 }}</span>
							<span class="truncate font-semibold text-highlighted">{{ row.name }}</span>
						</span>
						<span class="shrink-0 font-mono text-sm text-muted">{{ row.score }} poin · {{ row.note }}</span>
					</li>
				</ol>
			</div>
		</template>
	</UModal>
</template>

<style scoped>
	.konfeti {
		animation: konfeti-jatuh linear forwards;
	}

	@keyframes konfeti-jatuh {
		to {
			transform: translateY(105dvh) rotate(720deg);
		}
	}
</style>
