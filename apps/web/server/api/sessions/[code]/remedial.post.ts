import { randomUUID } from 'node:crypto'
import { remedialQuestionIds } from '@petakuis/shared'
import { createQuiz, getQuizRecord } from '../../../utils/store'

/** Membuat kuis baru berisi soal yang paling banyak salah di sesi ini. */
export default defineEventHandler(async (event) => {
	const { current, session, report } = await requireSessionReport(event)

	const record = session && await getQuizRecord(session.quizId)
	if (!record) {
		throw createError({ statusCode: 404, statusMessage: 'Kuis asal sesi ini sudah dihapus.' })
	}
	const questions = remedialQuestionIds(report.questionStats)
		.flatMap(id => record.quiz.questions.find(q => q.id === id) ?? [])
		.map((q, idx) => ({ ...q, order: idx + 1, placement: undefined }))
	if (questions.length === 0) {
		throw createError({ statusCode: 400, statusMessage: 'Tidak ada soal yang perlu diulang dari sesi ini.' })
	}

	const now = new Date().toISOString()
	const quiz = await createQuiz({
		...record.quiz,
		id: 'quiz-' + randomUUID(),
		title: `Remedial: ${record.quiz.title.replace(/^Remedial: /, '')}`,
		description: `${questions.length} soal yang paling banyak salah di sesi ${report.code}.`,
		visibility: 'private',
		questions,
		ownerName: current.name,
		createdAt: now,
		updatedAt: now
	}, current.id)
	return { ok: true, id: quiz.id, count: questions.length }
})
