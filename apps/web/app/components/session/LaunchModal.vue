<script setup lang="ts">
	import { MAX_HOMEWORK_DAYS } from '@petakuis/shared'
	import type { LaunchOptions } from '~/composables/useLaunchSession'

	const emit = defineEmits<{ close: [options: LaunchOptions | null] }>()

	const kind = ref<'kelas' | 'tugas'>('kelas')
	const teamCount = ref(0)

	const kinds = [
		{ value: 'kelas', label: 'Main di kelas', description: 'Guru memimpin dari layar host, semua bermain bersamaan.' },
		{ value: 'tugas', label: 'Tugas rumah', description: 'Siswa mengerjakan sendiri sampai batas waktu. Poin tidak dipotong waktu.' }
	]
	const teamItems = [
		{ value: 0, label: 'Tanpa tim' },
		...[2, 3, 4, 5, 6].map(n => ({ value: n, label: `${n} tim` }))
	]

	/** Nilai kolom tanggal memakai waktu setempat, bukan UTC. */
	function toLocalInput(date: Date): string {
		return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
	}
	const tomorrow = new Date()
	tomorrow.setDate(tomorrow.getDate() + 1)
	tomorrow.setHours(20, 0, 0, 0)
	const due = ref(toLocalInput(tomorrow))
	const maxDue = toLocalInput(new Date(Date.now() + MAX_HOMEWORK_DAYS * 86_400_000))

	const dueError = computed(() => {
		if (kind.value !== 'tugas') return undefined
		const at = Date.parse(due.value)
		if (Number.isNaN(at)) return 'Isi tanggal dan jamnya.'
		if (at <= Date.now()) return 'Batas waktu sudah lewat.'
		if (at > Date.now() + MAX_HOMEWORK_DAYS * 86_400_000) return `Paling lama ${MAX_HOMEWORK_DAYS} hari dari sekarang.`
		return undefined
	})

	function start() {
		if (dueError.value) return
		emit('close', {
			teamCount: teamCount.value || undefined,
			dueAt: kind.value === 'tugas' ? new Date(due.value).toISOString() : undefined
		})
	}
</script>

<template>
	<UModal
		title="Mulai kuis"
		description="Pilih cara siswa mengerjakannya."
		:close="{ onClick: () => emit('close', null) }"
	>
		<template #body>
			<div class="space-y-5">
				<URadioGroup v-model="kind" :items="kinds" variant="card" />
				<UFormField v-if="kind === 'tugas'" label="Batas waktu" :error="dueError">
					<UInput v-model="due" type="datetime-local" :max="maxDue" icon="i-lucide-calendar-clock" class="w-full" />
				</UFormField>
				<UFormField label="Tim" help="Cocok bila satu HP dipakai berkelompok. Skor tim adalah rata-rata skor anggotanya.">
					<USelect v-model="teamCount" :items="teamItems" icon="i-lucide-users" class="w-full" />
				</UFormField>
			</div>
		</template>
		<template #footer>
			<div class="flex w-full justify-end gap-2">
				<UButton label="Batal" color="neutral" variant="outline" @click="emit('close', null)" />
				<UButton
					:label="kind === 'tugas' ? 'Buat tugas' : 'Buka kelas'"
					icon="i-lucide-play"
					:disabled="Boolean(dueError)"
					@click="start"
				/>
			</div>
		</template>
	</UModal>
</template>
