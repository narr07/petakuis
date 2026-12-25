/** Guru mengunggah gambar soal (isi berkas langsung sebagai badan permintaan). */
export default defineEventHandler(async (event) => {
	const current = await requireUser(event, ['teacher', 'admin'])
	const tooBig = () => createError({ statusCode: 413, statusMessage: 'Gambar terlalu besar. Potong atau perkecil dulu.' })
	const length = Number(getHeader(event, 'content-length'))
	if (!(length > 0)) throw createError({ statusCode: 400, statusMessage: 'Gambar tidak terbaca.' })
	if (length > MAX_IMAGE_BYTES) throw tooBig()

	const data = await readRawBody(event, false)
	const type = data ? sniffImageType(data) : null
	if (!data || !type) {
		throw createError({ statusCode: 415, statusMessage: 'Berkas ini bukan gambar JPG, PNG, atau WebP.' })
	}
	if (data.length > MAX_IMAGE_BYTES) throw tooBig()

	const url = await saveQuestionImage(current.id, type, data)
	if (!url) {
		throw createError({ statusCode: 413, statusMessage: 'Jatah gambar (30 MB) sudah penuh. Hapus kuis bergambar yang tidak dipakai.' })
	}
	return { url }
})
