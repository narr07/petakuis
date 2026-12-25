/** Gambar soal untuk siswa (tanpa akun). Isinya tidak pernah berubah, jadi boleh disimpan browser. */
export default defineEventHandler(async (event) => {
	const image = await getQuestionImage(getRouterParam(event, 'id') || '')
	if (!image) throw createError({ statusCode: 404, statusMessage: 'Gambar tidak ditemukan.' })
	setHeaders(event, {
		'Content-Type': image.type,
		'Cache-Control': 'public, max-age=31536000, immutable',
		'X-Content-Type-Options': 'nosniff'
	})
	return image.data
})
