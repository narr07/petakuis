import { randomUUID } from 'node:crypto'
import { and, eq, lt, sql, sum } from 'drizzle-orm'
import { questionImages } from '../db/schema'

/** Browser sudah memperkecil gambar (umumnya di bawah 150 KB); ini batas pengaman di server. */
export const MAX_IMAGE_BYTES = 600 * 1024
/** Jatah penyimpanan gambar per guru. */
const MAX_BYTES_PER_OWNER = 30 * 1024 * 1024
/** Gambar yang belum dipakai kuis mana pun selama ini dihapus (guru batal menyimpan atau mengganti gambar). */
const UNUSED_AFTER_MS = 24 * 60 * 60_000

const IMAGE_URL = /^\/api\/images\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/** Hanya gambar yang diunggah ke Petakuis; alamat luar bisa melacak siswa atau berganti isi. */
export function cleanImageUrl(url: unknown): string | undefined {
	return typeof url === 'string' && IMAGE_URL.test(url) ? url : undefined
}

/** Jenis gambar dari isi berkasnya, bukan dari pengakuan klien. SVG ditolak karena bisa memuat skrip. */
export function sniffImageType(data: Uint8Array): 'image/webp' | 'image/jpeg' | 'image/png' | null {
	const text = (from: number, to: number) => String.fromCharCode(...data.subarray(from, to))
	if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'image/webp'
	if (data[0] === 0xFF && data[1] === 0xD8 && data[2] === 0xFF) return 'image/jpeg'
	if (data[0] === 0x89 && text(1, 4) === 'PNG') return 'image/png'
	return null
}

/** Menyimpan gambar soal; null bila jatah guru ini sudah habis. */
export async function saveQuestionImage(ownerId: string, type: string, data: Buffer): Promise<string | null> {
	const db = await useDb()
	await db.delete(questionImages).where(and(
		eq(questionImages.ownerId, ownerId),
		lt(questionImages.createdAt, new Date(Date.now() - UNUSED_AFTER_MS).toISOString()),
		sql`NOT EXISTS (SELECT 1 FROM quizzes WHERE instr(quizzes.questions, ${questionImages.id}) > 0)`
	))
	const [used] = await db.select({ bytes: sum(questionImages.size) }).from(questionImages).where(eq(questionImages.ownerId, ownerId))
	if (Number(used?.bytes ?? 0) + data.length > MAX_BYTES_PER_OWNER) return null

	const id = randomUUID()
	await db.insert(questionImages).values({ id, ownerId, type, data, size: data.length, createdAt: new Date().toISOString() })
	return `/api/images/${id}`
}

export async function getQuestionImage(id: string) {
	const db = await useDb()
	const [row] = await db
		.select({ type: questionImages.type, data: questionImages.data })
		.from(questionImages)
		.where(eq(questionImages.id, id))
		.limit(1)
	return row
}
