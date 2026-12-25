/** Efek suara permainan, dibuat langsung oleh browser (WebAudio) tanpa berkas audio. */
type Note = [freq: number, start: number, duration: number]

const SOUNDS = {
	open: [[660, 0, 0.08], [880, 0.07, 0.1]],
	correct: [[523, 0, 0.1], [659, 0.09, 0.1], [784, 0.18, 0.22]],
	wrong: [[262, 0, 0.14], [208, 0.13, 0.24]],
	finish: [[523, 0, 0.12], [523, 0.13, 0.1], [659, 0.24, 0.12], [784, 0.36, 0.14], [1047, 0.5, 0.4]]
} satisfies Record<string, Note[]>

let ctx: AudioContext | null = null

/** Dipanggil saat layar disentuh: Safari hanya membuka suara di dalam sentuhan pengguna. */
export function unlockSound(): void {
	try {
		ctx ??= new AudioContext()
		if (ctx.state === 'suspended') ctx.resume().catch(() => {})
	} catch {
		// Browser tanpa WebAudio: permainan tetap jalan tanpa suara.
	}
}

export function playSound(name: keyof typeof SOUNDS): void {
	unlockSound()
	if (!ctx || ctx.state !== 'running') return
	for (const [freq, start, duration] of SOUNDS[name]) {
		const osc = ctx.createOscillator()
		const gain = ctx.createGain()
		const at = ctx.currentTime + start
		osc.type = name === 'wrong' ? 'triangle' : 'square'
		osc.frequency.value = freq
		gain.gain.setValueAtTime(name === 'wrong' ? 0.16 : 0.06, at)
		gain.gain.exponentialRampToValueAtTime(0.001, at + duration)
		osc.connect(gain).connect(ctx.destination)
		osc.start(at)
		osc.stop(at + duration)
	}
}
