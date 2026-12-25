import { expect, test } from 'bun:test'
import { normalizeTeamCount, teamStandings } from './teams'

test('peringkat tim memakai rata-rata, bukan jumlah', () => {
	const r = teamStandings([{ team: 0, score: 100 }, { team: 0, score: 100 }, { team: 0, score: 0 }, { team: 1, score: 90 }], 3)
	expect(r.map((t) => [t.label, t.average, t.members])).toEqual([['Biru', 90, 1], ['Merah', 67, 3], ['Hijau', 0, 0]])
})

test('jumlah tim di luar 2 sampai 6 berarti tanpa tim', () => {
	expect([undefined, 1, 2, 6, 7, 'x', '3'].map(normalizeTeamCount)).toEqual([0, 0, 2, 6, 0, 0, 3])
})
