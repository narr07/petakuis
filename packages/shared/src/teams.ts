import type { LeaderboardEntry } from './types'

export const TEAMS = [
	{ label: 'Merah', color: '#ef4444' },
	{ label: 'Biru', color: '#3b82f6' },
	{ label: 'Hijau', color: '#22c55e' },
	{ label: 'Kuning', color: '#eab308' },
	{ label: 'Ungu', color: '#a855f7' },
	{ label: 'Oranye', color: '#f97316' }
] as const

/** Jumlah tim yang sah: 0 (tanpa tim) atau 2 sampai 6. */
export function normalizeTeamCount(value: unknown): number {
	const n = Math.floor(Number(value))
	return n >= 2 && n <= TEAMS.length ? n : 0
}

export interface TeamStanding {
	team: number
	label: string
	color: string
	members: number
	/** Rata-rata skor anggota, supaya tim yang anggotanya lebih banyak tidak otomatis menang. */
	average: number
}

export function teamStandings(
	entries: ReadonlyArray<Pick<LeaderboardEntry, 'team' | 'score'>>,
	teamCount: number
): TeamStanding[] {
	return TEAMS.slice(0, teamCount)
		.map((t, team) => {
			const members = entries.filter((e) => e.team === team)
			const total = members.reduce((sum, e) => sum + e.score, 0)
			return { team, ...t, members: members.length, average: members.length ? Math.round(total / members.length) : 0 }
		})
		.sort((a, b) => b.average - a.average || a.team - b.team)
}
