import { expect, test } from 'bun:test'
import { cleanImageUrl, sniffImageType } from './questionImage'

const bytes = (s: string) => new TextEncoder().encode(s)

test('alamat gambar luar dan yang disisipi ditolak', () => {
	const ok = '/api/images/3f2b8c1e-1234-4abc-9def-0123456789ab'
	expect(cleanImageUrl(ok)).toBe(ok)
	for (const buruk of ['https://contoh.id/a.png', `${ok}/../../me`, `//x${ok}`, 'data:image/png;base64,AAAA', undefined, 5]) {
		expect(cleanImageUrl(buruk)).toBeUndefined()
	}
})

test('jenis gambar dikenali dari isinya; SVG dan HTML ditolak', () => {
	expect(sniffImageType(bytes('RIFF1234WEBPVP8 '))).toBe('image/webp')
	expect(sniffImageType(new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0]))).toBe('image/jpeg')
	expect(sniffImageType(new Uint8Array([0x89, 0x50, 0x4E, 0x47]))).toBe('image/png')
	expect(sniffImageType(bytes('<svg onload=alert(1)>'))).toBeNull()
	expect(sniffImageType(new Uint8Array())).toBeNull()
})
