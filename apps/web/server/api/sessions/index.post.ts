import { randomInt, randomUUID } from 'node:crypto'
import { MAX_HOMEWORK_DAYS, type GameMode } from '@petakuis/shared'
import { getQuizRecord, recordGameSession } from '../../utils/store'

const MAX_CODE_ATTEMPTS = 5

export default defineEventHandler(async (event) => {
	const current = await requireUser(event, ['teacher', 'admin'])
	const config = useRuntimeConfig()
	const body = await readBody<{
		quizId: string
		mode?: GameMode
		mapId?: string
		autoStart?: boolean
		/** Tugas rumah: batas waktu (ISO). */
		dueAt?: string
		teamCount?: number
	}>(event)

	const due = body.dueAt === undefined ? null : Date.parse(body.dueAt)
	if (due !== null && !(due > Date.now() && due <= Date.now() + (MAX_HOMEWORK_DAYS + 1) * 86_400_000)) {
		throw createError({
			statusCode: 400,
			statusMessage: `Batas waktu tugas harus di masa depan, paling lama ${MAX_HOMEWORK_DAYS} hari.`
		})
	}
	const started = Boolean(body.autoStart) || due !== null

	const record = await getQuizRecord(body.quizId)
	// Kuis publik boleh dipakai guru mana pun; kuis privat hanya oleh pemiliknya (dan admin).
	if (!record || (record.quiz.visibility !== 'public' && !canManageQuiz(current, record.ownerId))) {
		throw createError({
			statusCode: 404,
			statusMessage: 'Kuis tidak ditemukan.'
		})
	}

	const quiz = record.quiz
	const sessionQuiz = {
		...quiz,
		mode: body.mode || quiz.mode,
		mapId: body.mapId || quiz.mapId
	}

	// Token host hanya dikirim ke guru yang membuat sesi; layar host memakainya untuk mengendalikan sesi.
	const hostToken = 'ht_' + randomUUID()

	for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt++) {
		const code = String(randomInt(100000, 1000000))
		let resp: Response
		try {
			resp = await fetch(`${config.gameServerInternalUrl}/rooms`, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					'x-internal-secret': config.internalSecret
				},
				body: JSON.stringify({
					code,
					quiz: sessionQuiz,
					hostToken,
					autoStart: started,
					dueAt: due === null ? undefined : new Date(due).toISOString(),
					teamCount: body.teamCount
				})
			})
		} catch {
			throw createError({
				statusCode: 503,
				statusMessage: 'Game server belum aktif.'
			})
		}

		if (resp.status === 409) {
			continue // kode sedang dipakai room lain, coba kode baru
		}
		if (!resp.ok) {
			throw createError({
				statusCode: 502,
				statusMessage: `Game server menolak pembuatan sesi (kode ${resp.status}).`
			})
		}

		await recordGameSession({
			code,
			quiz: sessionQuiz,
			status: started ? 'active' : 'lobby',
			ownerId: current.id
		})

		return {
			ok: true,
			code,
			hostToken,
			quizTitle: sessionQuiz.title,
			mode: sessionQuiz.mode
		}
	}

	throw createError({
		statusCode: 503,
		statusMessage: 'Tidak menemukan kode sesi yang kosong. Coba lagi.'
	})
})
