import { io, type Socket } from 'socket.io-client'
import type {
	AnswerResultPayload,
	AnswerSubmitPayload,
	AssignedMapObject,
	AvatarColorway,
	CompactPlayerTuple,
	Direction,
	HostControlPayload,
	JoinedRoomResponse,
	LeaderboardEntry,
	MapTemplate,
	PublicQuestionPayload,
	ReviewItem,
	SessionEndPayload,
	TeamStanding
} from '@petakuis/shared'
import { useSessionStore } from '~/stores/useSessionStore'

export function useGameSocket() {
	const config = useRuntimeConfig()
	const store = useSessionStore()
	const socketRef = shallowRef<Socket | null>(null)
	/** Tersambung DAN sudah diterima server di room; selama false peta tidak boleh dimainkan. */
	const joined = ref(false)
	/** Pernah masuk room: dibedakan antara "sedang masuk" dan "sambungan terputus". */
	const joinedOnce = ref(false)
	/** Alasan tidak bisa masuk atau dikeluarkan; permainan berhenti di sini. */
	const fatalMessage = ref<string | null>(null)

	function connectPlayer(params: {
		code: string
		nickname: string
		colorway: AvatarColorway
		onJoined?: (payload: JoinedRoomResponse) => void
	}) {
		if (socketRef.value) {
			socketRef.value.disconnect()
		}

		const s = io(config.public.gameServerUrl, {
			transports: ['websocket', 'polling']
		})
		socketRef.value = s

		const storageKey = `petakuis_rt_${params.code}`

		s.on('connect', () => {
			s.emit('join', {
				code: params.code,
				nickname: params.nickname,
				avatarId: 'adventurer',
				colorway: params.colorway,
				// Dibaca setiap kali tersambung: tokennya baru ada sesudah masuk pertama kali, dan tanpa
				// token server menganggap siswa yang sambungannya sempat putus sebagai pemain baru.
				reconnectToken: window.localStorage.getItem(storageKey) || undefined,
				role: 'player'
			})
		})

		s.on('disconnect', () => {
			joined.value = false
		})

		s.on('joined', (payload: JoinedRoomResponse) => {
			store.code = params.code
			store.playerId = payload.playerId
			store.reconnectToken = payload.reconnectToken
			store.sessionStatus = payload.sessionStatus
			store.quizTitle = payload.quizTitle
			store.subject = payload.subject
			store.schoolLevel = payload.schoolLevel
			store.mode = payload.mode
			store.mapConfig = payload.mapConfig
			store.assignedObjects = payload.assignedObjects
			store.myScore = payload.score
			store.myX = payload.spawnX
			store.myY = payload.spawnY
			store.isDemoRoom = Boolean(payload.isDemo)
			store.teamCount = payload.teamCount
			store.team = payload.team
			store.dueAt = payload.dueAt
			store.review = null
			store.myRank = null

			window.localStorage.setItem(storageKey, payload.reconnectToken)
			joined.value = true
			joinedOnce.value = true
			params.onJoined?.(payload)
		})

		s.on('state', (payload: { t: number; players: CompactPlayerTuple[] }) => {
			store.nearbyPlayers = payload.players
		})

		s.on('session:status', (payload: { status: 'lobby' | 'active' | 'paused' | 'ended' }) => {
			store.sessionStatus = payload.status
		})

		s.on('question:show', (payload: PublicQuestionPayload) => {
			store.lastAnswerResult = null
			store.activeQuestion = payload
		})

		s.on('answer:result', (payload: AnswerResultPayload) => {
			store.lastAnswerResult = payload
			store.myScore = payload.totalScore
			store.assignedObjects = payload.nextAssignedObjects
		})

		s.on(
			'leaderboard',
			(payload: { top10: LeaderboardEntry[]; totalPlayers: number; teams?: TeamStanding[] }) => {
				store.leaderboard = payload.top10
				const mine = payload.top10.findIndex(e => e.id === store.playerId)
				if (store.myRank && mine >= 0) store.myRank = { rank: mine + 1, total: payload.totalPlayers }
				store.teams = payload.teams ?? []
			}
		)

		s.on('review', (payload: { items: ReviewItem[], rank: number, totalPlayers: number }) => {
			store.review = payload.items
			store.myRank = { rank: payload.rank, total: payload.totalPlayers }
		})

		s.on('team:updated', (payload: { team: number }) => {
			store.team = payload.team
		})

		s.on('accessible:updated', (payload: { isAccessibleMode: boolean }) => {
			store.isAccessibleMode = payload.isAccessibleMode
		})

		s.on('session:end', (payload: SessionEndPayload) => {
			store.sessionStatus = 'ended'
			store.podium = payload.podium
			store.leaderboard = payload.leaderboard
			store.activeQuestion = null
		})

		s.on('room:error', (payload: { message: string }) => {
			if (joined.value) store.showTransientError(payload.message)
			else if (store.sessionStatus !== 'ended' || !joinedOnce.value) {
				fatalMessage.value = payload.message
				store.activeQuestion = null
			}
		})

		s.on('player:kicked', (payload: { reason: string }) => {
			window.localStorage.removeItem(storageKey)
			fatalMessage.value = payload.reason
			store.activeQuestion = null
			s.disconnect()
		})

		s.on('map:denied', (payload: { message: string }) => {
			store.showTransientError(payload.message)
		})

		s.on(
			'map:changed',
			(payload: {
				mapConfig: MapTemplate
				assignedObjects: AssignedMapObject[]
				spawnX: number
				spawnY: number
			}) => {
				store.mapConfig = payload.mapConfig
				store.assignedObjects = payload.assignedObjects
				store.myX = payload.spawnX
				store.myY = payload.spawnY
			}
		)
	}

	// Peta lokal baru berganti saat server mengirim map:changed, supaya tidak berbeda dengan server.
	function changeRoomMap(mapIdOrSlug: string) {
		socketRef.value?.emit('map:change', { mapId: mapIdOrSlug })
	}

	function sendMove(x: number, y: number, dir: Direction) {
		store.myX = x
		store.myY = y
		// volatile: gerakan saat sambungan putus dibuang, tidak menumpuk lalu dikirim sekaligus.
		socketRef.value?.volatile.emit('move', [Math.round(x), Math.round(y), dir])
	}

	function requestOpenQuestion(objectId: string) {
		socketRef.value?.emit('question:open', { objectId })
	}

	function submitAnswer(payload: AnswerSubmitPayload) {
		socketRef.value?.emit('answer:submit', payload)
	}

	function toggleAccessibleMode(enabled: boolean) {
		socketRef.value?.emit('accessible:toggle', { enabled })
	}

	function chooseTeam(team: number) {
		socketRef.value?.emit('team:choose', { team })
	}

	function sendHostControl(payload: HostControlPayload) {
		socketRef.value?.emit('host:control', payload)
	}

	function disconnect() {
		socketRef.value?.disconnect()
		socketRef.value = null
		joined.value = false
	}

	onBeforeUnmount(() => {
		disconnect()
	})

	return {
		socketRef,
		joined,
		joinedOnce,
		fatalMessage,
		connectPlayer,
		changeRoomMap,
		sendMove,
		requestOpenQuestion,
		submitAnswer,
		toggleAccessibleMode,
		chooseTeam,
		sendHostControl,
		disconnect
	}
}
