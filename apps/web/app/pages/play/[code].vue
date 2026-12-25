<script setup lang="ts">
	import {
		MAP_CATALOG,
		TEAMS,
		type AvatarColorway,
		type Direction
	} from '@petakuis/shared'
	import { useSessionStore } from '~/stores/useSessionStore'

	definePageMeta({
		layout: 'game'
	})

	const route = useRoute()
	const store = useSessionStore()
	// Laporan lengkap memuat jawaban semua siswa, jadi tombolnya hanya untuk guru/admin.
	const { role } = useCurrentUser()
	const canSeeReport = computed(() => role.value === 'teacher' || role.value === 'admin')
	const {
		joined,
		joinedOnce,
		fatalMessage,
		connectPlayer,
		sendMove,
		requestOpenQuestion,
		submitAnswer,
		toggleAccessibleMode,
		changeRoomMap,
		chooseTeam
	} = useGameSocket()
	const { prefs, alive } = useGamePrefs()

	const code = computed(() => String(route.params.code || '123456'))
	const nickname = computed(() =>
		String(route.query.nickname || 'Petualang')
	)
	const colorway = computed(
		() => (String(route.query.colorway || 'merah-putih') as AvatarColorway)
	)

	const showLeaderboardDrawer = ref(false)
	const showGameMenu = ref(false)

	// ---- Mode tim: ditanya sekali saat masuk; masih bisa diganti lewat menu sampai soal pertama dijawab.
	const showTeamPicker = ref(false)
	const myTeam = computed(() => (store.team === undefined ? null : TEAMS[store.team] ?? null))
	const canChangeTeam = computed(() => store.teamCount > 0 && answeredCount.value === 0 && store.sessionStatus !== 'ended')

	const dueLabel = computed(() => store.dueAt
		? new Intl.DateTimeFormat('id-ID', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date(store.dueAt))
		: '')

	// ---- Suara
	function sound(name: Parameters<typeof playSound>[0]) {
		if (prefs.value.sound) playSound(name)
	}
	watch(() => store.activeQuestion, q => q && sound('open'))
	watch(() => store.lastAnswerResult, r => r && sound(r.isCorrect ? 'correct' : 'wrong'))

	// Layar selesai: sesi diakhiri guru, atau semua pos soal milik siswa ini sudah dijawab.
	const showFinished = computed(() =>
		store.sessionStatus === 'ended'
		|| (store.assignedObjects.length > 0 && store.unansweredObjects.length === 0 && !store.activeQuestion)
	)

	const finishedAll = computed(() => store.unansweredObjects.length === 0)
	watch(showFinished, done => done && sound('finish'))

	const answeredCount = computed(() => store.assignedObjects.length - store.unansweredObjects.length)

	/** Pemberitahuan yang menutup peta: tidak bisa masuk, sedang menyambung, atau dijeda guru. */
	const blocker = computed(() => {
		if (fatalMessage.value) {
			return { icon: 'i-lucide-circle-alert', title: 'Tidak bisa bermain', description: fatalMessage.value, fatal: true }
		}
		if (!joined.value) {
			if (store.sessionStatus === 'ended' && joinedOnce.value) return null
			return joinedOnce.value
				? { icon: 'i-lucide-wifi-off', title: 'Sambungan terputus', description: 'Sedang menyambung lagi. Skor dan jawabanmu tetap tersimpan, jangan tutup halaman ini.' }
				: { icon: 'i-lucide-loader-circle', title: 'Masuk ke peta...', description: 'Sebentar ya, sedang menghubungi ruangan kelas.' }
		}
		if (store.sessionStatus === 'paused') {
			return { icon: 'i-lucide-pause', title: 'Dijeda guru', description: 'Perhatikan gurumu dulu. Permainan lanjut otomatis dan waktu soal ikut berhenti.' }
		}
		return null
	})

	const showActionPrompt = computed(() =>
		store.sessionStatus === 'active'
		&& !blocker.value
		&& !store.activeQuestion
		&& Boolean(store.nearestInteractableObject || (store.isAccessibleMode && store.nextTargetObject))
	)

	const mapShortLabels: Record<string, string> = {
		'map-pesisir-karang': '1. Pesisir Karang (64×48)',
		'map-desa-sunnyside': '2. Lembah Sunnyside (64×48)',
		'map-kampus-modern': '3. Kampus Modern (48×36)',
		'map-dataran-angin': '4. Dataran Angin (64×48)',
		'map-kota-pasar': '5. Kota Pasar (64×48)',
		'map-desa-tepi-sungai': '6. Desa Tepi Sungai (64×48)',
		'map-kampung-danau': '7. Kampung Danau (64×48)',
		'map-desa-ladang': '8. Desa Ladang (64×48)'
	}

	const demoMapItems = MAP_CATALOG.map(m => ({ label: mapShortLabels[m.id] || m.name, value: m.id }))

	function handleSelectDemoMap(mapId: string) {
		changeRoomMap(mapId)
	}

	function resolveInitialMapId(): string | null {
		const q = String(route.query.map || '').toLowerCase().trim()
		if (q) {
			const exact = MAP_CATALOG.find((m) => m.id === q || m.slug === q)
			if (exact) return exact.id
			if (q.includes('sunnyside') || q.includes('farm') || q === '2') {
				return 'map-desa-sunnyside'
			}
			if (q.includes('modern') || q.includes('kampus') || q === '3') {
				return 'map-kampus-modern'
			}
			if (q.includes('pesisir') || q.includes('pantai') || q === '1') {
				return 'map-pesisir-karang'
			}
		}
		if (code.value === '222222') return 'map-desa-sunnyside'
		if (code.value === '333333') return 'map-kampus-modern'
		if (code.value === '555555') return 'map-dataran-angin'
		if (code.value === '666666') return 'map-kota-pasar'
		return null
	}

	function handleMove(x: number, y: number, dir: Direction) {
		sendMove(x, y, dir)
	}

	function handleOpenObject(objectId: string) {
		requestOpenQuestion(objectId)
	}

	function handleSubmitAnswer(value: string[]) {
		if (!store.activeQuestion) return
		submitAnswer({
			objectId: store.activeQuestion.objectId,
			questionId: store.activeQuestion.questionId,
			value
		})
	}

	// Muat ulang halaman: server mengenali pemain yang sudah selesai lalu memberinya pos soal baru.
	function reloadPage() {
		window.location.reload()
	}

	function handleAccessibleNextQuestion() {
		const target = store.nextTargetObject
		if (!target) return
		requestOpenQuestion(target.objectId)
	}

	useEventListener('pointerdown', () => prefs.value.sound && unlockSound())

	onMounted(() => {
		store.nickname = nickname.value
		store.colorway = colorway.value
		const initialMap = resolveInitialMapId()
		connectPlayer({
			code: code.value,
			nickname: nickname.value,
			colorway: colorway.value,
			// Peta pilihan lewat ?map= hanya berlaku di room demo, setelah bergabung.
			onJoined: (payload) => {
				showTeamPicker.value = payload.teamCount > 0 && payload.score === 0 && payload.assignedObjects.every(o => !o.answered)
				if (initialMap && payload.isDemo && payload.mapConfig.id !== initialMap) {
					handleSelectDemoMap(initialMap)
				}
			}
		})
	})
</script>

<template>
	<div class="relative h-dvh w-screen overflow-hidden bg-[#0f172a]">
		<!-- HUD gaya game: tombol menu di kiri atas, skor & sisa pos di kanan atas, mengambang di atas peta -->
		<div class="pointer-events-none absolute inset-x-0 top-0 z-[1000] flex items-start justify-between gap-2 p-3">
			<UButton
				icon="i-lucide-menu"
				color="neutral"
				variant="solid"
				size="lg"
				square
				aria-label="Buka menu permainan"
				class="pointer-events-auto shadow-lg ring-2 ring-white/70"
				@click="showGameMenu = true"
			/>
			<UButton
				:icon="prefs.sound ? 'i-lucide-volume-2' : 'i-lucide-volume-x'"
				color="neutral"
				variant="solid"
				size="lg"
				square
				:aria-label="prefs.sound ? 'Matikan suara' : 'Nyalakan suara'"
				class="pointer-events-auto mr-auto shadow-lg ring-2 ring-white/70"
				@click="prefs.sound = !prefs.sound"
			/>

			<div class="pointer-events-auto flex items-center gap-2">
				<span
					v-if="myTeam"
					data-tim
					class="rounded-md px-2 py-1 text-sm font-bold text-white shadow-lg ring-2 ring-white/70 [text-shadow:0_1px_2px_rgb(0_0_0/0.7)]"
					:style="{ backgroundColor: myTeam.color }"
				>
					{{ myTeam.label }}
				</span>
				<UBadge
					icon="i-lucide-map-pin"
					color="neutral"
					variant="solid"
					size="lg"
					class="font-mono shadow-lg ring-2 ring-white/70"
					:aria-label="`Sisa pos ${store.unansweredObjects.length} dari ${store.assignedObjects.length}`"
				>
					{{ store.unansweredObjects.length }}/{{ store.assignedObjects.length }}
				</UBadge>
				<UBadge
					icon="i-lucide-star"
					color="warning"
					variant="solid"
					size="lg"
					class="font-mono shadow-lg ring-2 ring-white/70"
					:aria-label="`Skor ${store.myScore}`"
				>
					{{ store.myScore }}
				</UBadge>
			</div>
		</div>

		<!-- Menu permainan -->
		<USlideover
			v-model:open="showGameMenu"
			side="left"
			title="Menu Permainan"
			:description="store.quizTitle || 'Memuat peta...'"
			:ui="{ overlay: 'z-[1100]', content: 'max-w-xs z-[1101]' }"
		>
			<template #body>
				<div class="space-y-6">
					<div class="flex flex-wrap gap-2">
						<UBadge :label="`PIN ${code}`" icon="i-lucide-key-round" color="primary" variant="subtle" class="font-mono" />
						<UBadge :label="store.nickname" icon="i-lucide-user" color="neutral" variant="subtle" />
						<UBadge
							:label="`Skor ${store.myScore}`"
							icon="i-lucide-star"
							color="warning"
							variant="subtle"
						/>
					</div>

					<!-- Aksi utama di atas agar tetap terlihat di HP kecil tanpa menggulir -->
					<div class="flex flex-col gap-2">
						<UButton
							label="Lanjutkan bermain"
							icon="i-lucide-play"
							block
							@click="showGameMenu = false"
						/>
						<UButton
							label="Peringkat kelas"
							icon="i-lucide-trophy"
							color="neutral"
							variant="outline"
							block
							@click="showGameMenu = false; showLeaderboardDrawer = true"
						/>
						<UButton
							v-if="canChangeTeam"
							label="Ganti tim"
							icon="i-lucide-users"
							color="neutral"
							variant="outline"
							block
							@click="showGameMenu = false; showTeamPicker = true"
						/>
					</div>

					<USwitch
						:model-value="store.isAccessibleMode"
						label="Mode aksesibel"
						description="Buka soal berikutnya tanpa berjalan ke pos."
						@update:model-value="(on) => toggleAccessibleMode(Boolean(on))"
					/>
					<USwitch v-model="prefs.night" label="Mode malam" description="Peta menjadi gelap dengan cahaya lentera." />
					<USwitch v-model="prefs.alive" label="Peta hidup" description="Air berkilau dan warga berjalan. Matikan bila HP terasa berat." />

					<!-- Ganti peta: hanya di room demo -->
					<div v-if="store.isDemoRoom" class="space-y-2">
						<p class="text-xs font-semibold uppercase text-muted">
							Ganti peta (room demo)
						</p>
						<div class="flex flex-col gap-1.5">
							<UButton
								v-for="m in demoMapItems"
								:key="m.value"
								:label="m.label"
								icon="i-lucide-map"
								:color="store.mapConfig?.id === m.value ? 'primary' : 'neutral'"
								:variant="store.mapConfig?.id === m.value ? 'solid' : 'ghost'"
								block
								class="justify-start"
								@click="handleSelectDemoMap(m.value); showGameMenu = false"
							/>
						</div>
					</div>
				</div>
			</template>

			<template #footer>
				<UButton to="/" label="Keluar dari permainan" icon="i-lucide-log-out" color="error" variant="soft" block />
			</template>
		</USlideover>

		<!-- Pilih tim -->
		<UModal
			v-model:open="showTeamPicker"
			:close="false"
			:title="myTeam ? `Kamu di Tim ${myTeam.label}` : 'Pilih tim'"
			description="Pilih tim sesuai kelompokmu. Tim tidak bisa diganti setelah kamu menjawab soal pertama."
			:ui="{ overlay: 'z-[1100]', content: 'z-[1101]' }"
		>
			<template #body>
				<div class="grid grid-cols-2 gap-2">
					<UButton
						v-for="(t, idx) in TEAMS.slice(0, store.teamCount)"
						:key="t.label"
						:color="store.team === idx ? 'primary' : 'neutral'"
						:variant="store.team === idx ? 'subtle' : 'outline'"
						:aria-pressed="store.team === idx"
						size="lg"
						@click="chooseTeam(idx)"
					>
						<span class="size-4 rounded-full" :style="{ backgroundColor: t.color }" />
						Tim {{ t.label }}
					</UButton>
				</div>
			</template>
			<template #footer>
				<UButton label="Mulai bermain" icon="i-lucide-play" block @click="showTeamPicker = false" />
			</template>
		</UModal>

		<!-- Pesan galat -->
		<UAlert
			v-if="store.errorBanner"
			role="status"
			color="error"
			variant="solid"
			icon="i-lucide-circle-alert"
			:description="store.errorBanner"
			class="fixed left-1/2 top-16 z-[1001] w-auto max-w-md -translate-x-1/2"
		/>

		<!-- Menunggu guru memulai: siswa sudah boleh berjalan-jalan -->
		<UAlert
			v-if="store.sessionStatus === 'lobby' && !blocker"
			role="status"
			color="info"
			variant="solid"
			icon="i-lucide-hourglass"
			title="Menunggu guru memulai"
			description="Kamu boleh berkeliling dulu. Soal baru bisa dibuka setelah guru menekan Mulai."
			class="absolute left-1/2 top-28 z-[1000] w-[calc(100%-1.5rem)] max-w-sm -translate-x-1/2"
		/>

		<!-- Tugas rumah: batas waktu selalu terlihat sampai soal pertama dijawab -->
		<UAlert
			v-if="dueLabel && !blocker && answeredCount === 0 && !store.activeQuestion && store.sessionStatus === 'active'"
			role="status"
			color="info"
			variant="solid"
			icon="i-lucide-calendar-clock"
			:title="`Kerjakan sebelum ${dueLabel}`"
			description="Boleh berhenti dan dilanjutkan lagi dari HP dan browser yang sama."
			class="absolute left-1/2 top-28 z-[1000] w-[calc(100%-1.5rem)] max-w-sm -translate-x-1/2"
		/>

		<!-- Penutup peta: galat, menyambung, atau dijeda. Di body supaya berada di atas jendela soal. -->
		<Teleport to="body">
			<div
				v-if="blocker"
				role="alert"
				class="pointer-events-auto fixed inset-0 z-[100000] flex items-center justify-center bg-elevated/90 p-4 backdrop-blur-sm"
			>
				<UCard class="w-full max-w-sm text-center">
					<UIcon
						:name="blocker.icon"
						class="mx-auto size-10 text-primary"
						:class="{ 'animate-spin': blocker.icon === 'i-lucide-loader-circle' }"
					/>
					<h1 class="mt-3 text-lg font-bold text-highlighted">
						{{ blocker.title }}
					</h1>
					<p class="mt-1 text-sm text-muted">
						{{ blocker.description }}
					</p>
					<div v-if="blocker.fatal" class="mt-5 flex flex-col gap-2">
						<UButton :to="`/join?code=${code}`" label="Kembali ke halaman PIN" icon="i-lucide-key-round" block />
						<UButton label="Coba lagi" icon="i-lucide-rotate-ccw" color="neutral" variant="outline" block @click="reloadPage" />
					</div>
				</UCard>
			</div>
		</Teleport>

		<!-- Peta 2D -->
		<ClientOnly>
			<GameCanvas
				v-if="store.mapConfig"
				:map-config="store.mapConfig"
				:my-x="store.myX"
				:my-y="store.myY"
				:my-nickname="store.nickname"
				:my-colorway="store.colorway"
				:assigned-objects="store.assignedObjects"
				:nearby-players="store.nearbyPlayers"
				:next-target-object="store.nextTargetObject"
				:alive="alive"
				:night="prefs.night"
				:disabled="Boolean(store.activeQuestion) || Boolean(blocker) || store.sessionStatus === 'ended'"
				@move="handleMove"
				@open-object="handleOpenObject"
			/>
		</ClientOnly>

		<!-- Tombol buka soal saat dekat pos (atau mode aksesibel) -->
		<div v-if="showActionPrompt" class="fixed bottom-20 right-4 z-30 lg:bottom-6 lg:right-6">
			<UButton
				size="xl"
				color="warning"
				icon="i-lucide-scroll-text"
				class="shadow-lg"
				:label="store.isAccessibleMode
					? `Buka Soal #${store.nextTargetObject?.orderIndex}`
					: `Buka Soal #${store.nearestInteractableObject?.orderIndex}`"
				@click="store.isAccessibleMode
					? handleAccessibleNextQuestion()
					: handleOpenObject(store.nearestInteractableObject!.objectId)"
			/>
		</div>

		<!-- Peringkat kelas -->
		<USlideover
			v-model:open="showLeaderboardDrawer"
			title="Peringkat Kelas Live"
			description="Diperbarui otomatis selama sesi berjalan."
			:overlay="false"
			:ui="{ content: 'z-[1101]' }"
		>
			<template #body>
				<GameTeamStandings v-if="store.teamCount" :teams="store.teams" :mine="store.team" class="mb-6" />
				<ol class="space-y-2">
					<li
						v-for="(item, idx) in store.leaderboard"
						:key="item.id"
						class="flex items-center justify-between gap-3 rounded-lg border border-default px-3 py-2 text-sm"
					>
						<span class="truncate font-medium text-highlighted">#{{ idx + 1 }} {{ item.nickname }}</span>
						<UBadge :label="`${item.score} poin`" color="success" variant="subtle" class="shrink-0 font-mono" />
					</li>
				</ol>
				<UEmpty
					v-if="!store.leaderboard.length"
					icon="i-lucide-trophy"
					title="Belum ada skor"
					description="Jawab soal pertama untuk masuk papan peringkat."
					variant="naked"
				/>
			</template>
		</USlideover>

		<!-- Jendela soal -->
		<GameQuestionModal
			v-if="store.activeQuestion"
			:question="store.activeQuestion"
			:result="store.lastAnswerResult"
			:paused="Boolean(blocker)"
			@submit="handleSubmitAnswer"
			@close="
				store.activeQuestion = null;
				store.lastAnswerResult = null
			"
		/>

		<!-- Layar selesai -->
		<UModal
			:open="showFinished"
			:dismissible="false"
			:close="false"
			title="Petualangan selesai!"
			:description="finishedAll
				? store.dueAt ? 'Tugasmu sudah terkirim ke guru.' : 'Seluruh pos soal sudah kamu jawab.'
				: `${store.dueAt ? 'Waktu tugas sudah habis.' : 'Guru mengakhiri sesi.'} Kamu menjawab ${answeredCount} dari ${store.assignedObjects.length} soal.`"
		>
			<template #body>
				<div class="space-y-5">
					<div class="text-center">
						<p class="text-sm text-muted">
							Total skor akhirmu
						</p>
						<p class="font-mono text-4xl font-black text-primary">
							{{ store.myScore }} poin
						</p>
						<p v-if="store.myRank" data-peringkat class="mt-2 inline-flex items-center gap-1.5 font-semibold text-highlighted">
							<UIcon :name="store.myRank.rank <= 3 ? 'i-lucide-trophy' : 'i-lucide-medal'" class="size-5 text-warning" />
							Peringkat {{ store.myRank.rank }} dari {{ store.myRank.total }}{{ store.sessionStatus === 'ended' ? '' : ' (sementara)' }}
						</p>
					</div>

					<GameReviewList v-if="store.review" :items="store.review" />

					<div v-if="store.teamCount" class="space-y-2">
						<p class="text-xs font-semibold uppercase text-muted">
							Skor tim
						</p>
						<GameTeamStandings :teams="store.teams" :mine="store.team" />
					</div>

					<div class="space-y-2">
						<p class="text-xs font-semibold uppercase text-muted">
							{{ store.sessionStatus === 'ended' ? 'Peringkat akhir kelas' : 'Peringkat kelas saat ini' }}
						</p>
						<div
							v-for="(entry, idx) in store.leaderboard.slice(0, 5)"
							:key="entry.id"
							class="flex items-center justify-between gap-3 rounded-lg border border-default px-3 py-2 text-sm"
						>
							<span class="truncate font-medium text-highlighted">#{{ idx + 1 }} {{ entry.nickname }}</span>
							<span class="shrink-0 font-mono text-muted">
								{{ entry.score }} poin ({{ entry.correctCount }}/{{ entry.totalQuestions }} benar)
							</span>
						</div>
					</div>
				</div>
			</template>

			<template #footer>
				<div class="flex w-full flex-wrap justify-end gap-2">
					<UButton to="/" label="Kembali ke beranda" color="neutral" variant="outline" />
					<!-- Room demo tidak punya laporan; pemain bisa langsung mengulang dari awal. -->
					<UButton v-if="store.isDemoRoom" icon="i-lucide-rotate-ccw" label="Main lagi" @click="reloadPage" />
					<UButton v-else-if="canSeeReport" :to="`/report/${code}`" icon="i-lucide-file-spreadsheet" label="Lihat laporan lengkap" />
				</div>
			</template>
		</UModal>
	</div>
</template>
