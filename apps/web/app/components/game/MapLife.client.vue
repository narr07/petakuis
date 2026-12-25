<script setup lang="ts">
	import {
		findTilePathBFS,
		isFootBoxWalkable,
		type Direction,
		type MapTemplate
	} from '@petakuis/shared'

	/** Hiasan peta: kilau air dan warga yang berjalan-jalan. Hanya di layar ini, tidak lewat server. */
	const props = defineProps<{
		mapConfig: MapTemplate
		tilePx: number
		depth: (worldY: number) => number
	}>()

	const VILLAGERS = ['kakek', 'petani', 'paman', 'peladang']
	const SPEED = 55
	const TICK_MS = 50
	/** Warna air di semua peta Sunnyside. */
	const WATER = [50, 220, 232] as const

	interface Villager {
		sprite: string
		x: number
		y: number
		dir: Direction
		moving: boolean
		step: number
		path: Array<{ x: number, y: number }>
		waitUntil: number
	}

	const villagers = ref<Villager[]>([])
	const canvasEl = ref<HTMLCanvasElement | null>(null)
	let waterTiles: Array<{ x: number, y: number, seed: number }> = []
	let waterFrame = 0
	const timers: Array<ReturnType<typeof setInterval>> = []

	const center = (tile: number) => tile * props.tilePx + props.tilePx / 2

	function randomSpotNear(x: number, y: number, radius: number) {
		for (let i = 0; i < 12; i++) {
			const px = center(Math.floor(x / props.tilePx) + Math.round((Math.random() * 2 - 1) * radius))
			const py = center(Math.floor(y / props.tilePx) + Math.round((Math.random() * 2 - 1) * radius))
			if (isFootBoxWalkable(props.mapConfig, px, py)) return { x: px, y: py }
		}
		return null
	}

	/** Warga mulai di sekitar pos soal, tempat yang pasti dilewati siswa. */
	function placeVillagers() {
		const spots = [...props.mapConfig.spawnPoints].sort(() => Math.random() - 0.5)
		villagers.value = VILLAGERS.flatMap((sprite, i) => {
			const spot = spots[i]
			const at = spot && randomSpotNear(center(spot.tileX), center(spot.tileY), 4)
			return at ? [{ sprite, ...at, dir: 'down' as const, moving: false, step: 0, path: [], waitUntil: 0 }] : []
		})
	}

	function walk() {
		if (document.hidden) return
		const now = performance.now()
		for (const v of villagers.value) {
			const goal = v.path[0]
			if (!goal) {
				if (v.moving) {
					v.moving = false
					v.waitUntil = now + 1500 + Math.random() * 4000
				} else if (now >= v.waitUntil) {
					const target = randomSpotNear(v.x, v.y, 7)
					v.path = target ? findTilePathBFS(props.mapConfig, v.x, v.y, target.x, target.y) : []
					v.moving = v.path.length > 0
					v.waitUntil = now + 1000
				}
				continue
			}
			const dx = goal.x - v.x
			const dy = goal.y - v.y
			const dist = Math.hypot(dx, dy)
			const stepPx = (SPEED * TICK_MS) / 1000
			if (dist <= stepPx) {
				v.x = goal.x
				v.y = goal.y
				v.path.shift()
				continue
			}
			v.x += (dx / dist) * stepPx
			v.y += (dy / dist) * stepPx
			v.dir = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : (dy < 0 ? 'up' : 'down')
			v.step = Math.floor(now / 180) % 4
		}
	}

	/** Petak air dicari dari warna gambar peta, jadi peta baru langsung ikut tanpa data tambahan. */
	async function findWater() {
		waterTiles = []
		const img = new Image()
		img.src = props.mapConfig.mapImageUrl
		try {
			await img.decode()
		} catch {
			return
		}
		const canvas = canvasEl.value
		const size = props.mapConfig.tileSizePx
		if (!canvas) return
		canvas.width = img.naturalWidth
		canvas.height = img.naturalHeight
		const source = document.createElement('canvas')
		source.width = canvas.width
		source.height = canvas.height
		const g = source.getContext('2d', { willReadFrequently: true })!
		g.drawImage(img, 0, 0)
		const { data } = g.getImageData(0, 0, source.width, source.height)
		const isWater = (x: number, y: number) => {
			const i = (y * source.width + x) * 4
			return WATER.every((c, k) => data[i + k] === c)
		}
		for (let y = 0; y + size <= source.height; y += size) {
			for (let x = 0; x + size <= source.width; x += size) {
				let all = true
				for (let k = 0; all && k < size * size; k += 5) all = isWater(x + (k % size), y + Math.floor(k / size))
				if (all) waterTiles.push({ x, y, seed: (x * 7 + y * 13) % 37 })
			}
		}
	}

	function shimmer() {
		const g = canvasEl.value?.getContext('2d')
		if (!g || document.hidden || waterTiles.length === 0) return
		waterFrame++
		g.clearRect(0, 0, g.canvas.width, g.canvas.height)
		g.fillStyle = 'rgba(255, 255, 255, 0.6)'
		for (const { x, y, seed } of waterTiles) {
			// Tiap petak berkilau bergiliran: garis pendek memanjang, bergeser, lalu hilang.
			const phase = (waterFrame + seed) % 14
			if (phase > 4) continue
			const width = [2, 5, 7, 5, 2][phase]!
			g.fillRect(x + 2 + (seed % 4) + phase, y + 3 + (seed % 9), width, 1)
		}
	}

	watch(() => props.mapConfig.id, () => {
		placeVillagers()
		findWater()
	})

	onMounted(() => {
		placeVillagers()
		findWater()
		timers.push(setInterval(walk, TICK_MS), setInterval(shimmer, 180))
	})
	onBeforeUnmount(() => timers.forEach(clearInterval))
</script>

<template>
	<canvas
		ref="canvasEl"
		aria-hidden="true"
		class="pointer-events-none absolute inset-0 h-full w-full"
		style="image-rendering: pixelated"
	/>
	<div
		v-for="v in villagers"
		:key="v.sprite"
		aria-hidden="true"
		data-warga
		class="pointer-events-none absolute size-12 -translate-x-1/2 -translate-y-[80%]"
		:style="{ left: `${v.x}px`, top: `${v.y}px`, zIndex: depth(v.y) }"
	>
		<div
			class="size-12"
			:style="{
				backgroundImage: `url(/warga/${v.sprite}.png)`,
				backgroundSize: '432px 48px',
				backgroundPosition: `-${getGbaSpriteFrame(v.dir, v.moving, v.step).frameIdx * 48}px 0`,
				imageRendering: 'pixelated',
				transform: getGbaSpriteFrame(v.dir, v.moving, v.step).flipX ? 'scaleX(-1)' : 'none'
			}"
		/>
	</div>
</template>
