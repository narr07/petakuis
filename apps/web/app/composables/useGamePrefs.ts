/** Pilihan tampilan dan suara siswa, tersimpan di perangkatnya sendiri. */
export function useGamePrefs() {
	const prefs = useLocalStorage('petakuis_tampilan', { sound: true, night: false, alive: true }, { mergeDefaults: true })
	const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)')
	/** Perangkat yang meminta gerakan dikurangi tidak pernah menampilkan animasi hiasan. */
	const alive = computed(() => prefs.value.alive && !reducedMotion.value)
	return { prefs, alive }
}
