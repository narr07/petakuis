<script setup lang="ts">
	import { io, type Socket } from 'socket.io-client'
	import {
		MAP_CATALOG,
		STARTER_QUIZZES,
		TEAMS,
		type HostPlayerTuple,
		type LeaderboardEntry,
		type MapTemplate,
		type TeamStanding
	} from '@petakuis/shared'

	interface HostInitPayload {
		code: string
		status: 'lobby' | 'active' | 'paused' | 'ended'
		quizTitle: string
		subject: string
		mode: 'free' | 'linear'
		mapConfig: MapTemplate
		totalQuestions: number
		leaderboard?: LeaderboardEntry[]
		/** Hanya guru dengan token host yang boleh mengendalikan sesi. */
		canControl?: boolean
		isDemo?: boolean
		teamCount?: number
		/** Tugas rumah: batas waktu (ISO). */
		dueAt?: string
	}

	interface HostStatePayload {
		status: 'lobby' | 'active' | 'paused' | 'ended'
		players?: HostPlayerTuple[]
		leaderboard?: LeaderboardEntry[]
		teams?: TeamStanding[]
	}

	const route = useRoute()
	const config = useRuntimeConfig()
	const code = computed(() => String(route.params.code || '123456'))

	const status = ref<'lobby' | 'active' | 'paused' | 'ended'>('active')
	const quizTitle = ref(STARTER_QUIZZES[0]!.title)
	const subject = ref(STARTER_QUIZZES[0]!.subject)
	const mode = ref<'free' | 'linear'>(STARTER_QUIZZES[0]!.mode)
	const totalQuestions = ref(STARTER_QUIZZES[0]!.questions.length)
	const mapConfig = ref<MapTemplate | null>(MAP_CATALOG[0]!)
	const players = ref<HostPlayerTuple[]>([])
	const leaderboard = ref<LeaderboardEntry[]>([])
	const canControl = ref(false)
	/** Sambungan terputus setelah sempat masuk: tombol kendali mati sampai server mengenali guru lagi. */
	const offline = ref(false)
	const isDemo = ref(false)
	const teams = ref<TeamStanding[]>([])
	const dueAt = ref<string>()

	// Pengumuman juara terbuka sendiri saat sesi berakhir di depan guru; sesudahnya lewat tombol.
	const showPodium = ref(false)
	const initialized = ref(false)
	watch(status, (now) => {
		if (initialized.value && now === 'ended' && leaderboard.value.length) showPodium.value = true
	})

	const dueLabel = computed(() => dueAt.value
		? new Intl.DateTimeFormat('id-ID', { dateStyle: 'full', timeStyle: 'short' }).format(new Date(dueAt.value))
		: '')
	const finishedCount = computed(() => leaderboard.value.filter(e => e.answeredCount >= e.totalQuestions).length)

	const { copy, copied } = useClipboard({ legacy: true })
	function copyLink() {
		copy(`${window.location.origin}/join?code=${code.value}`)
	}
	const accessError = ref<string | null>(null)
	const toast = useToast()

	const STATUS_LABEL = { lobby: 'Menunggu', active: 'Berjalan', paused: 'Dijeda', ended: 'Selesai' } as const

	// Mengakhiri sesi dan mengeluarkan siswa tidak bisa dibatalkan, jadi ditanya dulu.
	const pending = ref<{ action: 'end' | 'kick', playerId?: string, title: string, description: string, label: string } | null>(null)
	const pendingOpen = computed({
		get: () => pending.value !== null,
		set: (open: boolean) => {
			if (!open) pending.value = null
		}
	})

	function askEnd() {
		pending.value = {
			action: 'end',
			title: 'Akhiri sesi ini?',
			description: 'Semua siswa berhenti bermain dan laporan disimpan. Sesi tidak bisa dilanjutkan lagi.',
			label: 'Akhiri sesi'
		}
	}

	function askKick(entry: LeaderboardEntry) {
		pending.value = {
			action: 'kick',
			playerId: entry.id,
			title: `Keluarkan ${entry.nickname}?`,
			description: 'Skor dan jawabannya di sesi ini ikut terhapus dari laporan.',
			label: 'Keluarkan'
		}
	}

	function confirmPending() {
		if (pending.value) sendControl(pending.value.action, pending.value.playerId)
		pending.value = null
	}

	let socket: Socket | null = null

	function sendControl(
		action: 'start' | 'pause' | 'resume' | 'end' | 'kick' | 'allow_accessible',
		targetPlayerId?: string
	) {
		socket?.emit('host:control', { action, targetPlayerId })
	}

	onMounted(() => {
		socket = io(config.public.gameServerUrl, {
			transports: ['websocket', 'polling']
		})

		socket.on('connect', () => {
			socket?.emit('join', {
				code: code.value,
				nickname: 'Guru Host',
				avatarId: 'host',
				colorway: 'merah-putih',
				role: 'host',
				hostToken: readHostToken(code.value)
			})
		})

		// Perintah yang ditekan saat putus akan terkirim sebelum server mengenali guru, lalu diabaikan.
		socket.on('disconnect', () => {
			offline.value = true
			canControl.value = false
			pending.value = null
		})

		socket.on('room:error', (payload: { message: string }) => {
			accessError.value = payload.message
		})

		for (const event of ['host:denied', 'map:denied']) {
			socket.on(event, (payload: { message: string }) => {
				toast.add({
					title: 'Tidak diizinkan',
					description: payload.message,
					color: 'warning',
					icon: 'i-lucide-lock'
				})
			})
		}

		socket.on('host:init', (payload: HostInitPayload) => {
			status.value = payload.status
			quizTitle.value = payload.quizTitle
			subject.value = payload.subject
			mode.value = payload.mode
			mapConfig.value = payload.mapConfig
			totalQuestions.value = payload.totalQuestions
			leaderboard.value = payload.leaderboard || []
			canControl.value = Boolean(payload.canControl)
			isDemo.value = Boolean(payload.isDemo)
			dueAt.value = payload.dueAt
			accessError.value = null
			offline.value = false
			nextTick(() => {
				initialized.value = true
			})
		})

		socket.on('host:state', (payload: HostStatePayload) => {
			status.value = payload.status
			players.value = payload.players || []
			leaderboard.value = payload.leaderboard || []
			teams.value = payload.teams || []
		})

		socket.on('session:status', (payload: { status: 'lobby' | 'active' | 'paused' | 'ended' }) => {
			status.value = payload.status
		})

		socket.on('map:changed', (payload: { mapConfig: MapTemplate }) => {
			if (payload?.mapConfig) {
				mapConfig.value = payload.mapConfig
			}
		})
	})

	// Peta di layar baru berganti setelah server mengonfirmasi lewat host:init.
	function changeHostMap(mapId: string) {
		socket?.emit('map:change', { mapId })
	}

	onBeforeUnmount(() => {
		socket?.disconnect()
	})
</script>

<template>
	<UContainer class="py-8 sm:py-10">
		<UModal v-model:open="pendingOpen" :title="pending?.title" :description="pending?.description">
			<template #footer>
				<div class="flex w-full justify-end gap-2">
					<UButton label="Batal" color="neutral" variant="outline" @click="pendingOpen = false" />
					<UButton :label="pending?.label" color="error" @click="confirmPending" />
				</div>
			</template>
		</UModal>

		<GamePodium v-model:open="showPodium" :title="quizTitle" :entries="leaderboard" :teams="teams" />

		<UEmpty
			v-if="accessError"
			icon="i-lucide-lock"
			title="Layar host tidak bisa dibuka"
			:description="accessError"
			:actions="[{ label: 'Kembali ke Dashboard', to: '/dashboard', icon: 'i-lucide-arrow-left' }]"
			class="py-16"
		/>

		<template v-else>
		<UAlert
			v-if="offline"
			role="status"
			class="mb-6"
			color="warning"
			variant="subtle"
			icon="i-lucide-wifi-off"
			title="Sambungan terputus"
			description="Sedang menyambung lagi. Permainan siswa dan skornya tetap aman di server."
		/>
		<UAlert
			v-else-if="!canControl"
			class="mb-6"
			color="info"
			variant="subtle"
			icon="i-lucide-eye"
			title="Mode pantau"
			:description="isDemo
				? 'Ini room demo bawaan. Kamu bisa memantau dan mencoba ganti peta, tetapi tombol kendali sesi hanya untuk guru yang membuat sesi.'
				: 'Tombol kendali sesi hanya aktif di perangkat guru yang membuat sesi ini.'"
		/>

		<!-- Banner Layar Proyektor Guru -->
		<UCard :ui="{ header: 'border-b border-default', body: 'p-6' }">
			<template #header>
				<div class="flex flex-wrap items-center justify-between gap-3">
					<div class="flex items-center gap-2">
						<UBadge
							:color="status === 'active' ? 'success' : status === 'paused' ? 'warning' : 'neutral'"
							variant="solid"
							size="md"
							icon="i-lucide-projector"
						>
							Layar Host Guru · {{ STATUS_LABEL[status] }}
						</UBadge>
						<UBadge v-if="dueAt" color="info" variant="subtle" size="md" icon="i-lucide-house">
							Tugas rumah
						</UBadge>
						<UBadge color="primary" variant="subtle" size="md">
							{{ subject }} · Mode {{ mode === 'free' ? 'Bebas' : 'Berurutan' }}
						</UBadge>
					</div>

					<div class="flex items-center gap-2">
						<UButton
							:to="`/play/${code}?nickname=SiswaUjiCoba&colorway=batik-biru`"
							target="_blank"
							color="neutral"
							variant="outline"
							size="sm"
							icon="i-lucide-external-link"
							label="Buka Tab Siswa Baru"
						/>
						<UButton
							:to="`/report/${code}`"
							color="primary"
							size="sm"
							icon="i-lucide-file-text"
							label="Laporan & Ekspor CSV"
						/>
					</div>
				</div>
			</template>

			<div class="grid gap-6 md:grid-cols-[1fr_auto] md:items-center">
				<div>
					<h1 class="text-2xl font-black tracking-tight sm:text-3xl text-highlighted">
						{{ quizTitle }}
					</h1>
					<p v-if="dueAt" class="mt-1 text-sm text-muted">
						Bagikan tautan atau PIN ke siswa. Tugas ditutup otomatis <strong class="text-highlighted">{{ dueLabel }}</strong>,
						lalu nilainya tersimpan di laporan. Halaman ini boleh ditutup.
						<span class="mt-1 block">{{ finishedCount }} dari {{ leaderboard.length }} siswa yang masuk sudah selesai.</span>
					</p>
					<p v-else class="mt-1 text-sm text-muted">
						Minta siswa membuka tautan <strong class="text-highlighted">/join</strong> melalui ponsel atau laptop kelas, lalu masukkan kode PIN di samping.
					</p>

					<!-- Tombol Kendali Sesi -->
					<div class="mt-4 flex flex-wrap items-center gap-2">
						<UButton
							v-if="status === 'lobby' || status === 'paused'"
							color="success"
							variant="solid"
							size="md"
							icon="i-lucide-play"
							:label="status === 'paused' ? 'Lanjutkan Sesi' : 'Mulai Sesi'"
							:disabled="!canControl"
							@click="sendControl('start')"
						/>
						<UButton
							v-if="status === 'active' && !dueAt"
							color="warning"
							variant="solid"
							size="md"
							icon="i-lucide-pause"
							label="Jeda Sesi"
							:disabled="!canControl"
							@click="sendControl('pause')"
						/>
						<UButton
							v-if="status === 'ended' && leaderboard.length"
							size="md"
							icon="i-lucide-trophy"
							label="Tampilkan peringkat akhir"
							@click="showPodium = true"
						/>
						<UButton
							v-if="!isDemo && status !== 'ended'"
							color="neutral"
							variant="outline"
							size="md"
							:icon="copied ? 'i-lucide-check' : 'i-lucide-link'"
							:label="copied ? 'Tautan tersalin' : 'Salin tautan'"
							@click="copyLink"
						/>
						<UButton
							color="error"
							variant="outline"
							size="md"
							icon="i-lucide-square"
							:label="dueAt ? 'Tutup Tugas' : 'Akhiri Sesi'"
							:disabled="!canControl || status === 'ended'"
							@click="askEnd"
						/>
					</div>
				</div>

				<!-- Kotak PIN + QR Proyektor -->
				<div class="flex items-center gap-4 rounded-2xl border-2 border-primary bg-default px-5 py-3 shadow-sm">
					<div class="flex flex-col items-center justify-center text-center">
						<span class="text-xs font-black tracking-widest text-primary uppercase">
							PIN Ruangan Kelas
						</span>
						<span class="font-mono text-4xl sm:text-5xl font-black tracking-widest text-highlighted">
							{{ code }}
						</span>
						<span class="mt-1 text-xs font-bold text-muted">
							Klik QR untuk layar penuh
						</span>
					</div>
					<SessionQrCode :code="code" />
				</div>
			</div>
		</UCard>

		<!-- Konten Utama: Mini Map Radar + Papan Skor Siswa -->
		<div class="mt-6 grid gap-6 lg:grid-cols-12">
			<!-- Radar Peta Kelas Live -->
			<UCard class="lg:col-span-7" :class="{ 'lg:row-span-2': teams.length }" :ui="{ header: 'border-b border-default', body: 'p-4 sm:p-5' }">
				<template #header>
					<div class="flex flex-wrap items-center justify-between gap-2">
						<div class="flex items-center gap-2">
							<UIcon name="i-lucide-radar" class="size-5 text-primary" />
							<h2 class="text-base font-bold text-highlighted">
								Peta Radar Kelas ({{ players.length }} Siswa Aktif)
							</h2>
						</div>

						<!-- Pemilihan Peta Aktif -->
						<div class="flex flex-wrap items-center gap-1.5">
							<UButton
								v-for="m in MAP_CATALOG"
								:key="m.id"
								:color="mapConfig?.id === m.id ? 'primary' : 'neutral'"
								:variant="mapConfig?.id === m.id ? 'solid' : 'outline'"
								size="xs"
								:label="m.name.split('(')[0]?.trim()"
								:disabled="!canControl && !isDemo"
								@click="changeHostMap(m.id)"
							/>
						</div>
					</div>
				</template>

				<div
					v-if="mapConfig"
					class="relative h-80 sm:h-96 w-full overflow-hidden rounded-xl border border-default"
					:style="{ backgroundColor: mapConfig.palette.floorPrimary }"
				>
					<img
						:src="mapConfig.mapImageUrl"
						:alt="mapConfig.name"
						class="absolute inset-0 h-full w-full object-cover"
						style="image-rendering: pixelated"
					>

					<!-- Label Rintangan di Mini-Map -->
					<div
						v-for="(obs, idx) in mapConfig.obstacles"
						:key="idx"
						class="pointer-events-none absolute flex items-start justify-center"
						:style="{
							left: `${(obs.tileX / mapConfig.widthTiles) * 100}%`,
							top: `${(obs.tileY / mapConfig.heightTiles) * 100}%`,
							width: `${(obs.width / mapConfig.widthTiles) * 100}%`,
							height: `${(obs.height / mapConfig.heightTiles) * 100}%`
						}"
					>
						<span class="rounded bg-black/75 px-1.5 py-0.5 text-[9px] font-bold text-white shadow-xs">
							{{ obs.label }}
						</span>
					</div>

					<!-- Pos Soal Bawaan Peta -->
					<div
						v-for="sp in mapConfig.spawnPoints"
						:key="sp.id"
						class="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white bg-warning shadow-xs"
						:style="{
							left: `${((sp.tileX + 0.5) / mapConfig.widthTiles) * 100}%`,
							top: `${((sp.tileY + 0.5) / mapConfig.heightTiles) * 100}%`
						}"
					/>

					<!-- Titik Posisi Siswa Live -->
					<div
						v-for="p in players"
						:key="p[0]"
						class="absolute -translate-x-1/2 -translate-y-1/2 transition-all duration-150"
						:style="{
							left: `${(p[3] / (mapConfig.widthTiles * mapConfig.tileSizePx * mapConfig.renderScale)) * 100}%`,
							top: `${(p[4] / (mapConfig.heightTiles * mapConfig.tileSizePx * mapConfig.renderScale)) * 100}%`
						}"
					>
						<div class="flex items-center gap-1 rounded-full border border-default bg-default px-2 py-0.5 text-[10px] font-bold text-highlighted shadow-md">
							<span class="size-2 rounded-full bg-success animate-pulse" />
							<span>{{ p[1] }}</span>
						</div>
					</div>
				</div>
			</UCard>

			<!-- Skor tim -->
			<UCard v-if="teams.length" class="lg:col-span-5 lg:col-start-8" :ui="{ header: 'border-b border-default', body: 'p-4 sm:p-5' }">
				<template #header>
					<div class="flex items-center gap-2">
						<UIcon name="i-lucide-users" class="size-5 text-primary" />
						<h2 class="text-base font-bold text-highlighted">
							Skor Tim (rata-rata)
						</h2>
					</div>
				</template>
				<GameTeamStandings :teams="teams" />
			</UCard>

			<!-- Live Leaderboard & Kelola Siswa -->
			<UCard class="lg:col-span-5" :class="{ 'lg:col-start-8': teams.length }" :ui="{ header: 'border-b border-default', body: 'p-4 sm:p-5' }">
				<template #header>
					<div class="flex items-center justify-between">
						<div class="flex items-center gap-2">
							<UIcon name="i-lucide-trophy" class="size-5 text-warning" />
							<h2 class="text-base font-bold text-highlighted">
								Papan Skor & Progres Siswa
							</h2>
						</div>
						<UBadge color="secondary" variant="subtle" size="sm">
							{{ leaderboard.length }} Siswa
						</UBadge>
					</div>
				</template>

				<div
					v-if="leaderboard.length === 0"
					class="rounded-xl border border-dashed border-default p-8 text-center text-xs text-muted"
				>
					<UIcon name="i-lucide-users" class="mx-auto size-8 text-muted/60" />
					<p class="mt-2 font-semibold">Belum ada siswa di dalam ruangan.</p>
					<p class="mt-1">
						Klik tombol <strong>"Buka Tab Siswa Baru"</strong> di atas untuk menguji coba sesi secara langsung.
					</p>
				</div>

				<div v-else class="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
					<div
						v-for="(entry, idx) in leaderboard"
						:key="entry.id"
						class="flex items-center justify-between rounded-xl border border-default bg-default p-3 shadow-2xs"
					>
						<div>
							<div class="flex items-center gap-2">
								<UBadge
									:color="idx === 0 ? 'warning' : idx < 3 ? 'secondary' : 'neutral'"
									variant="solid"
									size="xs"
								>
									#{{ idx + 1 }}
								</UBadge>
								<span class="text-sm font-bold text-highlighted">
									{{ entry.nickname }}
								</span>
								<span
									v-if="entry.team !== undefined"
									role="img"
									class="size-3 rounded-full"
									:style="{ backgroundColor: TEAMS[entry.team]?.color }"
									:aria-label="`Tim ${TEAMS[entry.team]?.label}`"
									:title="`Tim ${TEAMS[entry.team]?.label}`"
								/>
							</div>
							<p class="mt-0.5 text-xs text-muted">
								Terjawab {{ entry.answeredCount }}/{{ entry.totalQuestions }} soal ({{ entry.correctCount }} benar)
							</p>
						</div>

						<div class="flex items-center gap-2">
							<span class="font-mono text-sm font-black text-primary">
								{{ entry.score }} Poin
							</span>
							<UButton
								color="error"
								variant="ghost"
								size="xs"
								icon="i-lucide-user-x"
								title="Keluarkan dari sesi"
								:disabled="!canControl"
								:aria-label="`Keluarkan ${entry.nickname} dari sesi`"
								@click="askKick(entry)"
							/>
						</div>
					</div>
				</div>
			</UCard>
		</div>
		</template>
	</UContainer>
</template>
