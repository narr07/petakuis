import { randomUUID, timingSafeEqual } from 'node:crypto'
import {
	answerText,
	AVATAR_COLORWAYS,
	buildAssignedObjects,
	calculateScore,
	evaluateAnswer,
	GAME_CONSTANTS,
	isFootBoxWalkable,
	MAP_CATALOG,
	normalizeTeamCount,
	slideMovePlayer,
	teamStandings,
	type AnswerResultPayload,
	type AnswerSubmitPayload,
	type AssignedMapObject,
	type AvatarColorway,
	type CompactPlayerTuple,
	type Direction,
	type HostControlPayload,
	type HostPlayerTuple,
	type JoinedRoomResponse,
	type JoinRoomPayload,
	type LeaderboardEntry,
	type MapTemplate,
	type PublicQuestionPayload,
	type QuizDefinition,
	type ReviewItem,
	type SessionEndPayload,
	type SessionReportData
} from '@petakuis/shared'
import type { Server, Socket } from 'socket.io'
import {
	clampMovementStep,
	isWithinInteractionDistance,
	sanitizeNickname
} from '../antiCheat'
import { logGameEvent } from '../logger'

export interface AnswerRecord {
	playerId: string
	nickname: string
	questionId: string
	value: string[]
	isCorrect: boolean
	responseMs: number
	speedRank: number | null
	points: number
	answeredAt: string
}

/** Room demo menghapus pemain yang sudah keluar selama ini (room demo hidup terus). */
const DEMO_STALE_PLAYER_MS = 10 * 60_000

/** Room tanpa siapa pun selama ini dibuang dari memori; yang belum berakhir disimpan dulu laporannya. */
export const IDLE_ROOM_MS = 24 * 60 * 60_000

const DIRECTIONS: Direction[] = ['down', 'left', 'right', 'up']

/** Membuang room yang sudah lama kosong supaya memori dan timer tidak terus bertambah. */
export function sweepIdleRooms(rooms: Map<string, QuizRoom>, now = Date.now()): void {
	for (const [code, room] of rooms) {
		if (room.dueAt && now >= Date.parse(room.dueAt)) room.endSession()
		const openHomework = room.dueAt && room.status !== 'ended'
		if (room.isDemo || openHomework || room.idleSince === null || now - room.idleSince < IDLE_ROOM_MS) continue
		room.endSession()
		room.destroy()
		rooms.delete(code)
	}
}

/** Waktu menjawab yang dicatat paling lama 10 menit: soal bisa ditinggal terbuka semalaman. */
const MAX_RESPONSE_MS = 10 * 60_000

export interface RoomOptions {
	/** Tugas rumah: batas waktu (ISO). Room tetap hidup dan siswa mengerjakan kapan saja sampai saat itu. */
	dueAt?: string
	/** 0 = tanpa tim. */
	teamCount?: number
}

interface InternalPlayer {
	team?: number
	/** Waktu terputus; kosong selama tersambung. */
	disconnectedAt?: number
	id: string
	socketId: string
	reconnectToken: string
	nickname: string
	avatarId: string
	colorway: AvatarColorway
	x: number
	y: number
	dir: Direction
	score: number
	correctCount: number
	totalTimeMs: number
	isAccessibleMode: boolean
	lastAccessibleActionAt: number
	answeredQuestionIds: Set<string>
	passedQuestionIds: Set<string>
	assignedObjects: AssignedMapObject[]
	firstOpenedAt: Map<string, number>
	connected: boolean
}

type PlayerSnapshot = Omit<InternalPlayer, 'answeredQuestionIds' | 'passedQuestionIds' | 'firstOpenedAt'> & {
	answeredQuestionIds: string[]
	firstOpenedAt: Array<[string, number]>
}

export interface RoomSnapshot extends RoomOptions {
	code: string
	hostToken: string
	quiz: QuizDefinition
	status: QuizRoom['status']
	startedAt: string | null
	endedAt: string | null
	pausedAt: number | null
	mapId: string
	players: PlayerSnapshot[]
	questionCorrectCounts: Array<[string, number]>
	answerRecords: AnswerRecord[]
}

export class QuizRoom {
	public readonly dueAt?: string
	public readonly teamCount: number
	/** Ada perubahan yang belum ditulis ke simpanan (lihat snapshot.ts). */
	public dirty = true
	public readonly code: string
	public readonly hostToken: string
	/** Room demo: layar host boleh dibuka siapa saja untuk memantau, dan peta boleh diganti pemain. */
	public readonly isDemo: boolean
	public readonly quiz: QuizDefinition
	public mapConfig: MapTemplate
	public status: 'lobby' | 'active' | 'paused' | 'ended' = 'lobby'
	public startedAt: string | null = null
	public endedAt: string | null = null

	/** Sejak kapan tidak ada siswa maupun layar guru yang tersambung; null selama ada. */
	public idleSince: number | null = Date.now()
	private pausedAt: number | null = null
	private io: Server
	private players = new Map<string, InternalPlayer>()
	private reconnectIndex = new Map<string, string>()
	private socketToPlayerId = new Map<string, string>()
	/** Semua socket yang membuka layar host (termasuk yang hanya memantau di room demo). */
	private hostSocketIds = new Set<string>()
	/** Socket host yang tokennya cocok: hanya ini yang boleh mengendalikan sesi. */
	private hostControllerIds = new Set<string>()
	private questionCorrectCounts = new Map<string, number>()
	private answerRecords: AnswerRecord[] = []
	private playerTickTimer: ReturnType<typeof setInterval> | null = null
	private hostTickTimer: ReturnType<typeof setInterval> | null = null
	/** Dipanggil sekali saat sesi berakhir, misalnya untuk menyimpan laporan ke web. */
	public onEnd: ((report: SessionReportData) => void) | null = null

	constructor(io: Server, code: string, quiz: QuizDefinition, hostToken: string, isDemo = false, options: RoomOptions = {}) {
		this.dueAt = options.dueAt
		this.teamCount = normalizeTeamCount(options.teamCount)
		this.io = io
		this.code = code
		this.quiz = quiz
		this.hostToken = hostToken
		this.isDemo = isDemo
		const foundMap = MAP_CATALOG.find((m) => m.id === quiz.mapId)
		this.mapConfig = (foundMap ?? MAP_CATALOG[0]) as MapTemplate
		this.startLoops()
	}

	public toSnapshot(): RoomSnapshot {
		return {
			code: this.code,
			hostToken: this.hostToken,
			quiz: this.quiz,
			dueAt: this.dueAt,
			teamCount: this.teamCount,
			status: this.status,
			startedAt: this.startedAt,
			endedAt: this.endedAt,
			pausedAt: this.pausedAt,
			mapId: this.mapConfig.id,
			players: [...this.players.values()].map(({ passedQuestionIds: _, ...p }) => ({
				...p,
				answeredQuestionIds: [...p.answeredQuestionIds],
				firstOpenedAt: [...p.firstOpenedAt]
			})),
			questionCorrectCounts: [...this.questionCorrectCounts],
			answerRecords: this.answerRecords
		}
	}

	public static fromSnapshot(io: Server, s: RoomSnapshot): QuizRoom {
		const room = new QuizRoom(io, s.code, { ...s.quiz, mapId: s.mapId }, s.hostToken, false, s)
		room.status = s.status
		room.startedAt = s.startedAt
		room.endedAt = s.endedAt
		room.pausedAt = s.pausedAt
		room.questionCorrectCounts = new Map(s.questionCorrectCounts)
		room.answerRecords = s.answerRecords
		for (const p of s.players) {
			room.players.set(p.id, {
				...p,
				connected: false,
				answeredQuestionIds: new Set(p.answeredQuestionIds),
				passedQuestionIds: new Set(),
				firstOpenedAt: new Map(p.firstOpenedAt)
			})
			room.reconnectIndex.set(p.reconnectToken, p.id)
		}
		if (room.status === 'ended') room.destroy()
		return room
	}

	private get effectiveTilePx(): number {
		return this.mapConfig.tileSizePx * this.mapConfig.renderScale
	}

	private get maxMapWidthPx(): number {
		return this.mapConfig.widthTiles * this.effectiveTilePx
	}

	private get maxMapHeightPx(): number {
		return this.mapConfig.heightTiles * this.effectiveTilePx
	}

	private startLoops(): void {
		const playerIntervalMs = Math.round(1000 / GAME_CONSTANTS.TICK_RATE_HZ)
		const hostIntervalMs = Math.round(1000 / GAME_CONSTANTS.HOST_TICK_RATE_HZ)

		this.playerTickTimer = setInterval(() => {
			this.broadcastPlayerStates()
		}, playerIntervalMs)

		this.hostTickTimer = setInterval(() => {
			this.broadcastHostState()
		}, hostIntervalMs)
	}

	public destroy(): void {
		if (this.playerTickTimer) clearInterval(this.playerTickTimer)
		if (this.hostTickTimer) clearInterval(this.hostTickTimer)
	}

	private buildAssignedObjects(playerId: string): AssignedMapObject[] {
		return buildAssignedObjects(this.quiz, this.mapConfig, playerId)
	}

	public handleMapChange(socket: Socket, mapIdOrSlug: string): void {
		if (!this.isDemo && !this.hostControllerIds.has(socket.id)) {
			socket.emit('map:denied', { message: 'Hanya guru yang membuat sesi ini yang bisa mengganti peta.' })
			return
		}
		const nextMap = MAP_CATALOG.find(
			(m) => m.id === mapIdOrSlug || m.slug === mapIdOrSlug
		)
		if (!nextMap) return
		this.mapConfig = nextMap
		const tilePx = this.effectiveTilePx
		const spawnX = Math.round(
			nextMap.playerSpawn.tileX * tilePx + tilePx / 2
		)
		const spawnY = Math.round(
			nextMap.playerSpawn.tileY * tilePx + tilePx / 2
		)

		for (const player of this.players.values()) {
			player.x = spawnX
			player.y = spawnY
			const rebuilt = this.buildAssignedObjects(player.id).map((obj) => ({
				...obj,
				answered: player.answeredQuestionIds.has(obj.questionId)
			}))
			player.assignedObjects = rebuilt
			this.io.to(player.socketId).emit('map:changed', {
				mapConfig: this.mapConfig,
				assignedObjects: player.assignedObjects,
				spawnX: player.x,
				spawnY: player.y
			})
		}

		for (const id of this.hostSocketIds) {
			this.emitHostInit(id)
		}
		this.broadcastHostState()
		logGameEvent(
			'info',
			`room:${this.code}`,
			`Room map switched to ${nextMap.name} (${nextMap.id})`
		)
	}

	/** Membandingkan token host tanpa membocorkan panjang kecocokan lewat waktu. */
	private isValidHostToken(token: unknown): boolean {
		if (typeof token !== 'string' || token.length === 0) return false
		const a = Buffer.from(token)
		const b = Buffer.from(this.hostToken)
		return a.length === b.length && timingSafeEqual(a, b)
	}

	private emitHostInit(socketId: string): void {
		this.io.to(socketId).emit('host:init', {
			code: this.code,
			status: this.status,
			quizTitle: this.quiz.title,
			subject: this.quiz.subject,
			schoolLevel: this.quiz.schoolLevel,
			mode: this.quiz.mode,
			mapConfig: this.mapConfig,
			totalQuestions: this.quiz.questions.length,
			leaderboard: this.getLeaderboard(),
			teamCount: this.teamCount,
			dueAt: this.dueAt,
			canControl: this.hostControllerIds.has(socketId),
			isDemo: this.isDemo
		})
	}

	public handleJoin(socket: Socket, payload: JoinRoomPayload): void {
		if (payload.role === 'host') {
			const canControl = this.isValidHostToken(payload.hostToken)
			if (!canControl && !this.isDemo) {
				socket.emit('room:error', {
					message: 'Layar host hanya bisa dibuka dari perangkat guru yang membuat sesi ini.'
				})
				return
			}
			this.idleSince = null
			socket.join(`room:${this.code}`)
			socket.join(`host:${this.code}`)
			this.hostSocketIds.add(socket.id)
			if (canControl) {
				this.hostControllerIds.add(socket.id)
			}
			this.emitHostInit(socket.id)
			this.broadcastHostState()
			return
		}

		if (this.isDemo) this.pruneStalePlayers()

		// Hanya pemain yang sedang tersambung yang dihitung: pemain yang keluar tetap disimpan
		// (nilainya masuk laporan) tetapi tidak boleh membuat kelas terlihat penuh.
		if (
			this.connectedPlayerCount() >= GAME_CONSTANTS.MAX_PLAYERS_PER_ROOM &&
			(!payload.reconnectToken || !this.reconnectIndex.has(payload.reconnectToken))
		) {
			socket.emit('room:error', { message: 'Ruang kelas sudah penuh (maksimal 200 siswa).' })
			return
		}

		let player: InternalPlayer | undefined
		if (payload.reconnectToken && this.reconnectIndex.has(payload.reconnectToken)) {
			const existingId = this.reconnectIndex.get(payload.reconnectToken)!
			player = this.players.get(existingId)
			// Room demo dipakai berulang kali: pemain yang sudah menjawab semua pos mulai dari awal lagi.
			if (this.isDemo && player && player.answeredQuestionIds.size >= this.quiz.questions.length) {
				this.removePlayer(player)
				player = undefined
			}
		}

		if (!player && this.status === 'ended') {
			socket.emit('room:error', { message: 'Sesi ini sudah berakhir. Minta PIN baru ke gurumu.' })
			return
		}
		const colorway = AVATAR_COLORWAYS.find((c) => c.id === payload.colorway)?.id
		this.idleSince = null
		socket.join(`room:${this.code}`)

		if (!player) {
			const playerId = 'p_' + randomUUID().slice(0, 8)
			const reconnectToken = 'rt_' + randomUUID()
			const baseSpawnX = Math.round(
				this.mapConfig.playerSpawn.tileX * this.effectiveTilePx +
					this.effectiveTilePx / 2
			)
			const baseSpawnY = Math.round(
				this.mapConfig.playerSpawn.tileY * this.effectiveTilePx +
					this.effectiveTilePx / 2
			)
			const jitterX = Math.round((Math.random() - 0.5) * 24)
			const jitterY = Math.round((Math.random() - 0.5) * 24)
			const candidateX = baseSpawnX + jitterX
			const candidateY = baseSpawnY + jitterY
			const canJitter = isFootBoxWalkable(
				this.mapConfig,
				candidateX,
				candidateY
			)
			const spawnX = canJitter ? candidateX : baseSpawnX
			const spawnY = canJitter ? candidateY : baseSpawnY

			player = {
				id: playerId,
				team: this.smallestTeam(),
				socketId: socket.id,
				reconnectToken,
				nickname: sanitizeNickname(payload.nickname),
				avatarId: 'adventurer',
				colorway: colorway ?? 'merah-putih',
				x: spawnX,
				y: spawnY,
				dir: 'down',
				score: 0,
				correctCount: 0,
				totalTimeMs: 0,
				isAccessibleMode: false,
				lastAccessibleActionAt: 0,
				answeredQuestionIds: new Set(),
				passedQuestionIds: new Set(),
				assignedObjects: this.buildAssignedObjects(playerId),
				firstOpenedAt: new Map(),
				connected: true
			}

			this.players.set(playerId, player)
			this.reconnectIndex.set(reconnectToken, playerId)
		} else {
			player.socketId = socket.id
			player.connected = true
			player.disconnectedAt = undefined
			if (payload.nickname) {
				player.nickname = sanitizeNickname(payload.nickname)
			}
			if (colorway) {
				player.colorway = colorway
			}
		}

		this.socketToPlayerId.set(socket.id, player.id)

		const response: JoinedRoomResponse = {
			playerId: player.id,
			reconnectToken: player.reconnectToken,
			sessionStatus: this.status,
			quizTitle: this.quiz.title,
			subject: this.quiz.subject,
			schoolLevel: this.quiz.schoolLevel,
			mode: this.quiz.mode,
			mapConfig: this.mapConfig,
			assignedObjects: player.assignedObjects,
			score: player.score,
			answeredQuestionIds: Array.from(player.answeredQuestionIds),
			spawnX: player.x,
			spawnY: player.y,
			isDemo: this.isDemo,
			teamCount: this.teamCount,
			team: player.team,
			dueAt: this.dueAt
		}

		this.dirty = true
		socket.emit('joined', response)
		this.emitReview(player)
		if (player.isAccessibleMode) {
			socket.emit('accessible:updated', { isAccessibleMode: true })
		}
		logGameEvent('info', `room:${this.code}`, `Player joined: ${player.nickname} (${player.id})`, {
			colorway: player.colorway,
			totalPlayers: this.players.size
		})
		this.broadcastLeaderboard()
		this.broadcastHostState()
	}

	/** Pemain baru masuk tim yang anggotanya paling sedikit. */
	private smallestTeam(): number | undefined {
		if (!this.teamCount) return undefined
		const sizes = new Array<number>(this.teamCount).fill(0)
		for (const p of this.players.values()) if (p.team !== undefined) sizes[p.team]!++
		return sizes.indexOf(Math.min(...sizes))
	}

	/** Pindah tim hanya sebelum menjawab soal pertama, supaya skor tidak dibawa-bawa. */
	public handleTeamChoose(socket: Socket, data: { team: number }): void {
		const player = this.players.get(this.socketToPlayerId.get(socket.id) ?? '')
		if (!player || !Number.isInteger(data.team) || data.team < 0 || data.team >= this.teamCount) return
		if (player.answeredQuestionIds.size > 0) {
			socket.emit('room:error', { message: 'Tim tidak bisa diganti setelah menjawab soal.' })
			return
		}
		player.team = data.team
		this.dirty = true
		socket.emit('team:updated', { team: player.team })
		this.broadcastLeaderboard()
		this.broadcastHostState()
	}

	/** Pembahasan soal yang salah: dikirim setelah pemain selesai atau sesi berakhir. */
	private emitReview(player: InternalPlayer): void {
		const finished = player.answeredQuestionIds.size >= this.quiz.questions.length
		if (!finished && this.status !== 'ended') return
		const reveal = this.quiz.settings.showIncorrectAnswer
		const items: ReviewItem[] = []
		for (const obj of player.assignedObjects) {
			const question = this.quiz.questions.find((q) => q.id === obj.questionId)
			const record = this.answerRecords.find((r) => r.playerId === player.id && r.questionId === obj.questionId)
			if (!question || record?.isCorrect) continue
			items.push({
				questionId: question.id,
				order: obj.orderIndex,
				prompt: question.prompt,
				imageUrl: question.imageUrl,
				yourAnswer: record ? answerText(question, record.value) : '',
				correctAnswer: reveal ? answerText(question, question.answer) : undefined,
				explanation: reveal ? question.explanation : undefined
			})
		}
		const leaderboard = this.getLeaderboard()
		this.io.to(player.socketId).emit('review', {
			items: items.sort((a, b) => a.order - b.order),
			rank: leaderboard.findIndex((e) => e.id === player.id) + 1,
			totalPlayers: leaderboard.length
		})
	}

	public handleMove(socket: Socket, tuple: [number, number, Direction]): void {
		if (this.status !== 'active' && this.status !== 'lobby') return
		const playerId = this.socketToPlayerId.get(socket.id)
		if (!playerId) return
		const player = this.players.get(playerId)
		if (!player) return

		if (!Array.isArray(tuple)) return
		const [targetX, targetY, dir] = tuple
		if (!Number.isFinite(targetX) || !Number.isFinite(targetY)) return
		const clamped = clampMovementStep(
			player.x,
			player.y,
			targetX,
			targetY,
			this.maxMapWidthPx,
			this.maxMapHeightPx
		)

		if (isFootBoxWalkable(this.mapConfig, clamped.x, clamped.y)) {
			player.x = clamped.x
			player.y = clamped.y
		} else {
			const slid = slideMovePlayer(
				this.mapConfig,
				player.x,
				player.y,
				clamped.x - player.x,
				clamped.y - player.y
			)
			player.x = slid.x
			player.y = slid.y
		}
		player.dir = DIRECTIONS.includes(dir) ? dir : 'down'
	}

	public handleQuestionOpen(socket: Socket, data: { objectId: string }): void {
		if (this.status !== 'active') {
			socket.emit('room:error', { message: 'Sesi belum dimulai atau sedang dijeda.' })
			return
		}

		const playerId = this.socketToPlayerId.get(socket.id)
		if (!playerId) return
		const player = this.players.get(playerId)
		if (!player) return

		const assigned = player.assignedObjects.find((obj) => obj.objectId === data.objectId)
		if (!assigned || assigned.answered) return

		if (this.quiz.mode === 'linear') {
			const nextUnanswered = player.assignedObjects.find((obj) => !obj.answered)
			if (nextUnanswered && nextUnanswered.objectId !== assigned.objectId) {
				socket.emit('room:error', {
					message: `Mode Berurutan: selesaikan Pos Soal #${nextUnanswered.orderIndex} terlebih dahulu.`
				})
				return
			}
		}

		if (player.isAccessibleMode) {
			const now = Date.now()
			const elapsedSinceLast = now - player.lastAccessibleActionAt
			if (elapsedSinceLast < GAME_CONSTANTS.ACCESSIBLE_COOLDOWN_MS) {
				const waitSec = Math.ceil(
					(GAME_CONSTANTS.ACCESSIBLE_COOLDOWN_MS - elapsedSinceLast) / 1000
				)
				socket.emit('room:error', {
					message: `Mode Aksesibel: berpindah ke pos soal berikutnya (${waitSec} dtk)...`
				})
				return
			}
		} else {
			const nearEnough = isWithinInteractionDistance(
				player.x,
				player.y,
				assigned.tileX,
				assigned.tileY,
				this.effectiveTilePx
			)
			if (!nearEnough) {
				socket.emit('room:error', {
					message: 'Dekati objek soal di peta terlebih dahulu untuk membuka pertanyaan.'
				})
				return
			}
		}

		const question = this.quiz.questions.find((q) => q.id === assigned.questionId)
		if (!question) return

		const now = Date.now()
		if (!player.firstOpenedAt.has(question.id)) {
			player.firstOpenedAt.set(question.id, now)
		}
		const openedAt = player.firstOpenedAt.get(question.id)!
		const elapsedSec = Math.floor((now - openedAt) / 1000)
		const remainingTimeS = Math.max(3, question.timeLimitS - elapsedSec)

		let options = [...question.options]
		if (this.quiz.settings.shuffleOptions && question.type === 'multiple') {
			options = options.sort(() => Math.random() - 0.5)
		}

		const payload: PublicQuestionPayload = {
			objectId: assigned.objectId,
			questionId: question.id,
			type: question.type,
			prompt: question.prompt,
			imageUrl: question.imageUrl,
			hint: question.hint,
			options,
			isMultipleAnswer: question.isMultipleAnswer,
			remainingTimeS,
			untimed: Boolean(this.dueAt),
			points: question.points,
			orderIndex: assigned.orderIndex,
			totalQuestions: this.quiz.questions.length,
			npcId: assigned.npcId
		}

		socket.emit('question:show', payload)
	}

	public handleAnswerSubmit(socket: Socket, payload: AnswerSubmitPayload): void {
		if (this.status !== 'active') return
		const playerId = this.socketToPlayerId.get(socket.id)
		if (!playerId) return
		const player = this.players.get(playerId)
		if (!player) return

		const assigned = player.assignedObjects.find(
			(obj) => obj.objectId === payload.objectId && obj.questionId === payload.questionId
		)
		if (!assigned || assigned.answered) return

		const question = this.quiz.questions.find((q) => q.id === payload.questionId)
		if (!question) return

		const now = Date.now()
		// Soal yang belum pernah dibuka lewat posnya tidak bisa dijawab.
		const openedAt = player.firstOpenedAt.get(question.id)
		if (openedAt === undefined || !Array.isArray(payload.value)) return
		const value = payload.value.slice(0, 10).map((v) => String(v).slice(0, 200))
		const elapsedMs = Math.min(MAX_RESPONSE_MS, Math.max(250, now - openedAt))

		const isCorrect = evaluateAnswer(question, value)
		let correctOrderRank = 0
		if (isCorrect) {
			const prevCount = this.questionCorrectCounts.get(question.id) ?? 0
			correctOrderRank = prevCount + 1
			this.questionCorrectCounts.set(question.id, correctOrderRank)
		}

		const scoreResult = calculateScore({
			basePoints: question.points,
			timeLimitS: question.timeLimitS,
			// Tugas rumah dikerjakan pada waktu berbeda-beda: tanpa potongan waktu dan bonus tercepat.
			elapsedMs: this.dueAt ? 0 : elapsedMs,
			isCorrect,
			correctOrderRank: this.dueAt ? 0 : correctOrderRank
		})

		this.dirty = true
		assigned.answered = true
		player.answeredQuestionIds.add(question.id)
		player.score += scoreResult.pointsEarned
		player.totalTimeMs += elapsedMs
		player.lastAccessibleActionAt = now
		if (isCorrect) {
			player.correctCount += 1
		}

		this.answerRecords.push({
			playerId: player.id,
			nickname: player.nickname,
			questionId: question.id,
			value,
			isCorrect,
			responseMs: elapsedMs,
			speedRank: scoreResult.speedRank,
			points: scoreResult.pointsEarned,
			answeredAt: new Date(now).toISOString()
		})

		const revealCorrect =
			this.quiz.settings.showIncorrectAnswer &&
			this.quiz.settings.answerRevealMode === 'always'

		const resultPayload: AnswerResultPayload = {
			objectId: assigned.objectId,
			questionId: question.id,
			isCorrect,
			pointsEarned: scoreResult.pointsEarned,
			speedBonus: scoreResult.speedBonus,
			speedRank: scoreResult.speedRank,
			totalScore: player.score,
			correctAnswer: revealCorrect ? question.answer : undefined,
			explanation: revealCorrect ? question.explanation : undefined,
			nextAssignedObjects: player.assignedObjects
		}

		socket.emit('answer:result', resultPayload)
		this.emitReview(player)
		logGameEvent(
			isCorrect ? 'success' : 'info',
			`room:${this.code}`,
			`Answer submitted by ${player.nickname} on ${question.id}: ${isCorrect ? 'BENAR' : 'SALAH'} (+${scoreResult.pointsEarned} pts)`,
			{
				elapsedMs,
				speedRank: scoreResult.speedRank,
				totalScore: player.score
			}
		)
		this.broadcastLeaderboard()
		this.broadcastHostState()

		this.checkAutoEndSession()
	}

	private checkAutoEndSession(): void {
		// Room demo tidak pernah ditutup, dan tugas rumah menunggu batas waktunya: tiap pemain cukup
		// melihat layar selesai miliknya sendiri.
		if (this.isDemo || this.dueAt) return
		if (this.players.size === 0) return
		const totalQuestions = this.quiz.questions.length
		const allFinished = Array.from(this.players.values()).every(
			(p) => p.answeredQuestionIds.size >= totalQuestions
		)
		if (allFinished) {
			this.endSession()
		}
	}

	public handleToggleAccessibleMode(socket: Socket, enabled: boolean): void {
		const playerId = this.socketToPlayerId.get(socket.id)
		if (!playerId) return
		const player = this.players.get(playerId)
		if (!player) return
		player.isAccessibleMode = Boolean(enabled)
		socket.emit('accessible:updated', { isAccessibleMode: player.isAccessibleMode })
	}

	public handleHostControl(socket: Socket, payload: HostControlPayload): void {
		if (!this.hostControllerIds.has(socket.id)) {
			socket.emit('host:denied', {
				message: 'Kontrol sesi hanya untuk guru yang membuat sesi ini.'
			})
			return
		}
		if (this.status === 'ended' && payload.action !== 'kick') return
		this.dirty = true
		if (payload.action === 'start') {
			this.resumeClock()
			this.status = 'active'
			if (!this.startedAt) {
				this.startedAt = new Date().toISOString()
			}
			this.io.to(`room:${this.code}`).emit('session:status', {
				status: this.status,
				startedAt: this.startedAt
			})
		} else if (payload.action === 'pause') {
			this.pausedAt ??= Date.now()
			this.status = 'paused'
			this.io.to(`room:${this.code}`).emit('session:status', { status: this.status })
		} else if (payload.action === 'resume') {
			this.resumeClock()
			this.status = 'active'
			this.io.to(`room:${this.code}`).emit('session:status', { status: this.status })
		} else if (payload.action === 'end') {
			this.endSession()
		} else if (payload.action === 'kick' && payload.targetPlayerId) {
			const target = this.players.get(payload.targetPlayerId)
			if (target) {
				this.io.to(target.socketId).emit('player:kicked', {
					reason: 'Kamu dikeluarkan dari sesi oleh Guru.'
				})
				this.io.in(target.socketId).socketsLeave(`room:${this.code}`)
				this.removePlayer(target)
				this.broadcastLeaderboard()
				this.broadcastHostState()
			}
		} else if (payload.action === 'allow_accessible' && payload.targetPlayerId) {
			const target = this.players.get(payload.targetPlayerId)
			if (target) {
				target.isAccessibleMode = !target.isAccessibleMode
				this.io.to(target.socketId).emit('accessible:updated', {
					isAccessibleMode: target.isAccessibleMode
				})
				this.broadcastHostState()
			}
		}
	}

	/** Waktu jeda tidak dihitung sebagai waktu menjawab soal yang sedang terbuka. */
	private resumeClock(): void {
		if (this.pausedAt === null) return
		const pausedMs = Date.now() - this.pausedAt
		this.pausedAt = null
		for (const player of this.players.values()) {
			for (const [id, openedAt] of player.firstOpenedAt) {
				player.firstOpenedAt.set(id, openedAt + pausedMs)
			}
		}
	}

	public endSession(): void {
		if (this.status === 'ended' || this.isDemo) return
		this.status = 'ended'
		this.dirty = true
		this.endedAt = new Date().toISOString()

		const leaderboard = this.getLeaderboard()
		const payload: SessionEndPayload = {
			podium: leaderboard.slice(0, 3),
			leaderboard,
			sessionCode: this.code
		}

		this.io.to(`room:${this.code}`).emit('session:status', { status: 'ended' })
		this.io.to(`room:${this.code}`).emit('session:end', payload)
		for (const player of this.players.values()) if (player.connected) this.emitReview(player)
		this.broadcastHostState()
		this.destroy()
		this.onEnd?.(this.getReportData())
	}

	public handleDisconnect(socket: Socket): void {
		this.hostSocketIds.delete(socket.id)
		this.hostControllerIds.delete(socket.id)
		const playerId = this.socketToPlayerId.get(socket.id)
		if (playerId) {
			const player = this.players.get(playerId)
			// Socket lama bisa putus belakangan, sesudah pemain tersambung lagi lewat socket baru.
			if (player && player.socketId === socket.id) {
				player.connected = false
				player.disconnectedAt = Date.now()
			}
			this.socketToPlayerId.delete(socket.id)
		}
		if (this.hostSocketIds.size === 0 && this.connectedPlayerCount() === 0) {
			this.idleSince = Date.now()
		}
	}

	private connectedPlayerCount(): number {
		let count = 0
		for (const p of this.players.values()) if (p.connected) count++
		return count
	}

	/** Room demo: hapus pemain yang sudah lama keluar supaya memori tidak terus bertambah. */
	private pruneStalePlayers(now = Date.now()): void {
		for (const [id, p] of this.players) {
			if (!p.connected && p.disconnectedAt && now - p.disconnectedAt > DEMO_STALE_PLAYER_MS) {
				this.removePlayer(p)
			}
		}
	}

	private removePlayer(player: InternalPlayer): void {
		this.players.delete(player.id)
		this.reconnectIndex.delete(player.reconnectToken)
		this.answerRecords = this.answerRecords.filter((r) => r.playerId !== player.id)
		if (this.socketToPlayerId.get(player.socketId) === player.id) {
			this.socketToPlayerId.delete(player.socketId)
		}
	}

	private broadcastPlayerStates(): void {
		if (this.players.size === 0) return
		const now = Date.now()
		const allPlayers = Array.from(this.players.values()).filter((p) => p.connected)

		for (const viewer of allPlayers) {
			const nearby: CompactPlayerTuple[] = []
			for (const other of allPlayers) {
				if (other.id === viewer.id) continue
				const dist = Math.hypot(other.x - viewer.x, other.y - viewer.y)
				if (dist <= GAME_CONSTANTS.AOI_RADIUS_PX) {
					nearby.push([
						other.id,
						other.x,
						other.y,
						other.dir,
						other.nickname,
						other.colorway,
						other.team
					])
					if (nearby.length >= GAME_CONSTANTS.MAX_OTHER_PLAYERS_RENDERED) break
				}
			}
			this.io.to(viewer.socketId).emit('state', {
				t: now,
				players: nearby
			})
		}
	}

	private broadcastHostState(): void {
		if (this.hostSocketIds.size === 0) return
		const tuples: HostPlayerTuple[] = Array.from(this.players.values()).filter((p) => p.connected).map((p) => [
			p.id,
			p.nickname,
			p.colorway,
			p.x,
			p.y,
			p.score,
			p.answeredQuestionIds.size
		])

		this.io.to(`host:${this.code}`).emit('host:state', {
			t: Date.now(),
			status: this.status,
			players: tuples,
			leaderboard: this.getLeaderboard(),
			teams: this.getTeams()
		})
	}

	private getTeams() {
		return teamStandings([...this.players.values()], this.teamCount)
	}

	public getLeaderboard(): LeaderboardEntry[] {
		const totalQuestions = this.quiz.questions.length
		return Array.from(this.players.values())
			.sort((a, b) => {
				if (b.score !== a.score) return b.score - a.score
				return a.totalTimeMs - b.totalTimeMs
			})
			.map((p) => ({
				id: p.id,
				nickname: p.nickname,
				colorway: p.colorway,
				score: p.score,
				correctCount: p.correctCount,
				answeredCount: p.answeredQuestionIds.size,
				totalQuestions,
				team: p.team
			}))
	}

	private broadcastLeaderboard(): void {
		const leaderboard = this.getLeaderboard()
		this.io.to(`room:${this.code}`).emit('leaderboard', {
			top10: leaderboard.slice(0, 10),
			totalPlayers: leaderboard.length,
			teams: this.getTeams()
		})
	}

	public getReportData(): SessionReportData {
		const leaderboard = this.getLeaderboard()
		const questionStats = this.quiz.questions.map((q, idx) => {
			const attempts = this.answerRecords.filter((r) => r.questionId === q.id)
			const correctAttempts = attempts.filter((r) => r.isCorrect)
			const avgTimeMs =
				attempts.length > 0
					? Math.round(
							attempts.reduce((acc, r) => acc + r.responseMs, 0) / attempts.length
						)
					: 0

			return {
				questionId: q.id,
				order: idx + 1,
				prompt: q.prompt,
				type: q.type,
				attemptsCount: attempts.length,
				correctCount: correctAttempts.length,
				accuracyPercent:
					attempts.length > 0
						? Math.round((correctAttempts.length / attempts.length) * 100)
						: 0,
				avgResponseSeconds: Number((avgTimeMs / 1000).toFixed(1))
			}
		})

		return {
			code: this.code,
			status: this.status,
			quizTitle: this.quiz.title,
			subject: this.quiz.subject,
			schoolLevel: this.quiz.schoolLevel,
			gradeLabel: this.quiz.gradeLabel,
			mapName: this.mapConfig.name,
			mode: this.quiz.mode,
			startedAt: this.startedAt ?? undefined,
			endedAt: this.endedAt ?? undefined,
			totalPlayers: leaderboard.length,
			totalQuestions: this.quiz.questions.length,
			teamCount: this.teamCount || undefined,
			dueAt: this.dueAt,
			players: leaderboard.map((entry, idx) => {
				const rawPlayer = this.players.get(entry.id)
				return {
					rank: idx + 1,
					...entry,
					accuracyPercent:
						entry.totalQuestions > 0
							? Math.round((entry.correctCount / entry.totalQuestions) * 100)
							: 0,
					totalTimeSeconds: rawPlayer
						? Number((rawPlayer.totalTimeMs / 1000).toFixed(1))
						: 0
				}
			}),
			questionStats,
			answers: this.answerRecords
		}
	}
}
