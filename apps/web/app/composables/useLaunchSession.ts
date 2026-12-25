import { SessionLaunchModal } from '#components'

export interface LaunchOptions {
	/** Tugas rumah: batas waktu (ISO). */
	dueAt?: string
	teamCount?: number
}

/**
 * Membuka sesi untuk sebuah kuis (kelas langsung atau tugas rumah) lalu mengarahkan guru ke
 * layar host. Dipakai bersama oleh beranda, halaman jelajah, dashboard, dan penyusun kuis.
 */
export function useLaunchSession() {
	const router = useRouter()
	const toast = useToast()
	const modal = useOverlay().create(SessionLaunchModal, { destroyOnClose: true })
	const launchingId = ref<string | null>(null)

	/** Menanyakan cara main; null bila guru membatalkan. */
	async function askOptions(): Promise<LaunchOptions | null> {
		return (await modal.open()) ?? null
	}

	async function launch(quizId: string, given?: LaunchOptions): Promise<boolean> {
		const options = given ?? await askOptions()
		if (!options) return false
		launchingId.value = quizId
		try {
			const res = await $fetch<{ ok: boolean, code: string, hostToken: string }>('/api/sessions', {
				method: 'POST',
				body: { quizId, autoStart: true, ...options }
			})
			rememberHostToken(res.code, res.hostToken)
			await router.push(`/host/${res.code}`)
			return true
		} catch (err: unknown) {
			const e = err as { statusCode?: number, data?: { statusMessage?: string } }
			toast.add({
				title: 'Gagal membuka kelas',
				description: (e.statusCode === 400 && e.data?.statusMessage) || 'Game server belum aktif atau sedang sibuk. Coba lagi beberapa saat lagi.',
				color: 'error',
				icon: 'i-lucide-circle-alert'
			})
			return false
		} finally {
			launchingId.value = null
		}
	}

	return { launchingId, launch, askOptions }
}
