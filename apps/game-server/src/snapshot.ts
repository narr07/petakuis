import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Server } from 'socket.io'
import { logGameEvent } from './logger'
import { QuizRoom, type RoomSnapshot } from './rooms/QuizRoom'

const FILE = 'rooms.json'

/**
 * Menyimpan semua room (kecuali demo) ke satu berkas, supaya tugas rumah dan kelas yang sedang
 * berjalan tetap ada setelah server dimulai ulang. Ditulis ke berkas sementara lalu diganti
 * namanya: berkas lama tidak pernah tersisa setengah jadi.
 * ponytail: semua room ditulis ulang tiap ada perubahan; pisah per room bila berkasnya sudah puluhan MB.
 */
export function saveRooms(dir: string, rooms: Map<string, QuizRoom>): void {
	mkdirSync(dir, { recursive: true })
	const data = [...rooms.values()].filter((r) => !r.isDemo).map((r) => r.toSnapshot())
	const target = join(dir, FILE)
	writeFileSync(`${target}.tmp`, JSON.stringify(data))
	renameSync(`${target}.tmp`, target)
	for (const room of rooms.values()) room.dirty = false
}

export function loadRooms(dir: string, io: Server): QuizRoom[] {
	let raw: string
	try {
		raw = readFileSync(join(dir, FILE), 'utf8')
	} catch {
		return [] // belum pernah ada simpanan
	}
	try {
		return (JSON.parse(raw) as RoomSnapshot[]).map((s) => QuizRoom.fromSnapshot(io, s))
	} catch (err) {
		// Jangan ditimpa: berkas rusak disisihkan supaya masih bisa diselamatkan.
		renameSync(join(dir, FILE), join(dir, `rooms-rusak-${Date.now()}.json`))
		logGameEvent('warn', 'boot', `Simpanan room tidak terbaca: ${String(err)}`)
		return []
	}
}
