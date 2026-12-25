const MAX_SIDE_PX = 1024

/**
 * Memperkecil gambar di browser lalu mengunggahnya; mengembalikan alamatnya.
 * Menggambar ulang di kanvas sekaligus membuang data tersembunyi foto (lokasi, jenis HP).
 */
export async function uploadQuestionImage(file: File): Promise<string> {
	const bitmap = await createImageBitmap(file).catch(() => {
		throw new Error('Gambar tidak bisa dibaca. Pakai JPG, PNG, atau WebP.')
	})
	const scale = Math.min(1, MAX_SIDE_PX / Math.max(bitmap.width, bitmap.height))
	const canvas = document.createElement('canvas')
	canvas.width = Math.max(1, Math.round(bitmap.width * scale))
	canvas.height = Math.max(1, Math.round(bitmap.height * scale))
	const ctx = canvas.getContext('2d')!
	// Alas putih: diagram transparan bergaris hitam tetap terbaca di mode gelap.
	ctx.fillStyle = '#fff'
	ctx.fillRect(0, 0, canvas.width, canvas.height)
	ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
	bitmap.close()

	const encode = (type: string) => new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, 0.82))
	let blob = await encode('image/webp')
	// Safari lama tidak bisa membuat WebP dan diam-diam memberi PNG yang besar.
	if (blob?.type !== 'image/webp') blob = await encode('image/jpeg')
	if (!blob) throw new Error('Gambar tidak bisa diproses di browser ini.')

	try {
		const { url } = await $fetch<{ url: string }>('/api/images', {
			method: 'POST',
			body: blob,
			headers: { 'Content-Type': blob.type }
		})
		return url
	} catch (err: unknown) {
		const e = err as { data?: { statusMessage?: string } }
		throw new Error(e?.data?.statusMessage || 'Periksa koneksi lalu coba lagi.', { cause: err })
	}
}
