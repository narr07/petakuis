import { afterEach, expect, test } from 'bun:test'
import { STARTER_QUIZZES, type QuizDefinition } from '@petakuis/shared'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Server, Socket } from 'socket.io'
import { loadRooms, saveRooms } from '../snapshot'
import { IDLE_ROOM_MS, QuizRoom, sweepIdleRooms, type RoomOptions } from './QuizRoom'

const TOKEN = 'ht_token_uji'
let room: QuizRoom | undefined
afterEach(() => room?.destroy())

// Socket.IO tiruan: cukup mencatat pesan yang diterima tiap socket.
function siapkan(options: RoomOptions = {}, quiz: QuizDefinition = STARTER_QUIZZES[0]!) {
	const kotak: Record<string, Array<[string, any]>> = {}
	const catat = (id: string) => (event: string, data: unknown) => void (kotak[id] ??= []).push([event, data])
	const io = { to: (id: string) => ({ emit: catat(id) }), in: () => ({ socketsLeave() {} }) } as unknown as Server
	const socket = (id: string) => ({ id, emit: catat(id), join() {} }) as unknown as Socket
	const terakhir = (id: string, event: string) => kotak[id]?.findLast(([e]) => e === event)?.[1]
	room = new QuizRoom(io, '777777', quiz, TOKEN, false, options)
	room.status = 'active'
	return { io, room, socket, terakhir }
}
const siswa = { code: '777777', nickname: 'Budi', avatarId: '', colorway: 'pramuka' as const }

function jawabSatu(room: QuizRoom, s: Socket, terakhir: (id: string, e: string) => any) {
	room.handleToggleAccessibleMode(s, true)
	const obj = terakhir(s.id, 'joined').assignedObjects[0]
	room.handleQuestionOpen(s, { objectId: obj.objectId })
	const q = STARTER_QUIZZES[0]!.questions.find(q => q.id === obj.questionId)!
	room.handleAnswerSubmit(s, { objectId: obj.objectId, questionId: q.id, value: q.answer })
}

test('tersambung lagi dengan token: skor dan jawaban tetap, tidak menjadi pemain baru', () => {
	const { room, socket, terakhir } = siapkan()
	const a = socket('a')
	room.handleJoin(a, siswa)
	jawabSatu(room, a, terakhir)
	const skor = room.getLeaderboard()[0]!.score
	expect(skor).toBeGreaterThan(0)

	const b = socket('b')
	room.handleJoin(b, { ...siswa, reconnectToken: terakhir('a', 'joined').reconnectToken })
	room.handleDisconnect(a) // socket lama baru putus belakangan
	expect(room.getLeaderboard()).toHaveLength(1)
	expect(terakhir('b', 'joined').score).toBe(skor)
	expect(room.idleSince).toBeNull()
})

test('jawaban tanpa membuka soal dan koordinat ngawur diabaikan', () => {
	const { room, socket, terakhir } = siapkan()
	const a = socket('a')
	room.handleJoin(a, siswa)
	const { assignedObjects: [obj], spawnX } = terakhir('a', 'joined')
	const q = STARTER_QUIZZES[0]!.questions.find(q => q.id === obj.questionId)!
	room.handleAnswerSubmit(a, { objectId: obj.objectId, questionId: q.id, value: q.answer })
	expect(room.getLeaderboard()[0]!.answeredCount).toBe(0)
	room.handleMove(a, [Infinity, Number.NaN, 'down'])
	room.handleMove(a, undefined as never)
	const b = socket('b')
	room.handleJoin(b, { ...siswa, reconnectToken: terakhir('a', 'joined').reconnectToken })
	expect(terakhir('b', 'joined').spawnX).toBe(spawnX)
})

test('siswa yang dikeluarkan hilang dari papan skor dan laporan', () => {
	const { room, socket, terakhir } = siapkan()
	const a = socket('a')
	const guru = socket('g')
	room.handleJoin(guru, { ...siswa, role: 'host', hostToken: TOKEN })
	room.handleJoin(a, siswa)
	jawabSatu(room, a, terakhir)
	room.handleHostControl(guru, { action: 'kick', targetPlayerId: terakhir('a', 'joined').playerId })
	expect(terakhir('a', 'player:kicked')).toBeDefined()
	expect(room.getReportData().players).toHaveLength(0)
	expect(room.getReportData().answers).toHaveLength(0)
})

test('sesi yang berakhir menolak pemain baru dan tidak bisa dimulai lagi', () => {
	const { room, socket, terakhir } = siapkan()
	const guru = socket('g')
	room.handleJoin(guru, { ...siswa, role: 'host', hostToken: TOKEN })
	room.endSession()
	room.handleHostControl(guru, { action: 'start' })
	expect(room.status).toBe('ended')
	room.handleJoin(socket('a'), siswa)
	expect(terakhir('a', 'room:error').message).toContain('berakhir')
	expect(room.getLeaderboard()).toHaveLength(0)
})

test('room kosong 24 jam disimpan laporannya lalu dibuang; yang masih dipakai tetap ada', () => {
	const { room, socket } = siapkan()
	const rooms = new Map([['777777', room]])
	let tersimpan = 0
	room.onEnd = () => void tersimpan++
	const nanti = Date.now() + IDLE_ROOM_MS + 1000
	const a = socket('a')
	room.handleJoin(a, siswa)
	sweepIdleRooms(rooms, nanti)
	expect(rooms.size).toBe(1)
	room.handleDisconnect(a)
	sweepIdleRooms(rooms, nanti)
	expect(rooms.size).toBe(0)
	expect(tersimpan).toBe(1)
})

test('tugas rumah: poin penuh tanpa potongan waktu, tidak berakhir saat semua selesai, berakhir di batas waktu', () => {
	const soal = STARTER_QUIZZES[0]!.questions.slice(0, 1)
	const dueAt = new Date(Date.now() + 3 * IDLE_ROOM_MS).toISOString()
	const { room, socket, terakhir } = siapkan({ dueAt }, { ...STARTER_QUIZZES[0]!, questions: soal })
	const a = socket('a')
	room.handleJoin(a, siswa)
	jawabSatu(room, a, terakhir)
	expect(room.getLeaderboard()[0]!.score).toBe(soal[0]!.points)
	expect(room.status).toBe('active')
	expect(terakhir('a', 'review')).toEqual({ items: [], rank: 1, totalPlayers: 1 })
	room.handleDisconnect(a)

	const rooms = new Map([['777777', room]])
	sweepIdleRooms(rooms, Date.now() + 2 * IDLE_ROOM_MS) // kosong dua hari, tetapi tugasnya masih terbuka
	expect(room.status).toBe('active')
	sweepIdleRooms(rooms, Date.parse(dueAt))
	expect(room.status).toBe('ended')
})

test('pembahasan: jawaban siswa dan kunci berupa teks; kunci disembunyikan bila guru memintanya', () => {
	for (const showIncorrectAnswer of [true, false]) {
		const asal = STARTER_QUIZZES[0]!
		const soal = { ...asal.questions.find(q => q.type === 'multiple')!, explanation: 'Karena begitu.' }
		const { room, socket, terakhir } = siapkan({ dueAt: '2099-01-01' }, { ...asal, questions: [soal], settings: { ...asal.settings, showIncorrectAnswer } })
		const a = socket('a')
		room.handleJoin(a, siswa)
		room.handleToggleAccessibleMode(a, true)
		const obj = terakhir('a', 'joined').assignedObjects[0]
		room.handleQuestionOpen(a, { objectId: obj.objectId })
		expect(JSON.stringify(terakhir('a', 'question:show'))).not.toContain('Karena begitu')
		const salah = soal.options.find(o => o.id !== soal.answer[0])!
		room.handleAnswerSubmit(a, { objectId: obj.objectId, questionId: soal.id, value: [salah.id] })
		const [item] = terakhir('a', 'review').items
		expect(item.yourAnswer).toBe(salah.text)
		expect(item.correctAnswer).toBe(showIncorrectAnswer ? soal.options.find(o => o.id === soal.answer[0])!.text : undefined)
		expect(item.explanation).toBe(showIncorrectAnswer ? 'Karena begitu.' : undefined)
		room.destroy()
	}
})

test('mode tim: terbagi rata, boleh pindah sebelum menjawab, terkunci sesudahnya', () => {
	const { room, socket, terakhir } = siapkan({ teamCount: 2 })
	const [a, b] = [socket('a'), socket('b')]
	room.handleJoin(a, siswa)
	room.handleJoin(b, siswa)
	expect(room.getLeaderboard().map(e => e.team).sort()).toEqual([0, 1])
	room.handleTeamChoose(a, { team: 1 })
	expect(terakhir('a', 'team:updated').team).toBe(1)
	room.handleTeamChoose(a, { team: 9 })
	jawabSatu(room, a, terakhir)
	room.handleTeamChoose(a, { team: 0 })
	expect(room.getLeaderboard()[0]!.team).toBe(1)
	expect(terakhir('b', 'leaderboard')?.teams ?? []).toBeArray()
})

test('room selamat dari mulai ulang server lewat berkas simpanan', () => {
	const { io, room, socket, terakhir } = siapkan({ teamCount: 3, dueAt: '2099-01-01' })
	const a = socket('a')
	room.handleJoin(a, siswa)
	jawabSatu(room, a, terakhir)
	const dir = mkdtempSync(join(tmpdir(), 'petakuis-'))
	saveRooms(dir, new Map([['777777', room]]))
	const [pulih] = loadRooms(dir, io)
	expect(pulih!.getReportData()).toEqual(room.getReportData())
	const b = socket('b')
	pulih!.handleJoin(b, { ...siswa, reconnectToken: terakhir('a', 'joined').reconnectToken })
	expect(terakhir('b', 'joined').score).toBe(room.getLeaderboard()[0]!.score)
	expect(pulih!.getLeaderboard()).toHaveLength(1)
	pulih!.destroy()
	expect(loadRooms(join(dir, 'tidak-ada'), io)).toEqual([])
	rmSync(dir, { recursive: true })
})
