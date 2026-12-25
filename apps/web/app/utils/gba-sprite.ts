import type { Direction } from '@petakuis/shared'

/** Frame strip berjalan 9 x 16 px (public/avatars, public/warga): diam dan dua langkah per arah. */
export function getGbaSpriteFrame(dir: Direction, moving: boolean, stepPhase: number): { frameIdx: number, flipX: boolean } {
	const still = !moving || stepPhase % 2 === 0
	const pick = (idle: number, stepA: number, stepB: number) => (still ? idle : stepPhase === 1 ? stepA : stepB)
	if (dir === 'down') return { frameIdx: pick(0, 3, 4), flipX: false }
	if (dir === 'up') return { frameIdx: pick(1, 5, 6), flipX: false }
	return { frameIdx: pick(2, 7, 8), flipX: dir === 'right' }
}
