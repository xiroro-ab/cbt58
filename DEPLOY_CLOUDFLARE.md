# Backup CBT di Cloudflare Workers

Tidak butuh VPS/VM/komputer server. Frontend statis Cloudflare gratis tanpa batas bandwidth; API tetap jalan di Worker.

## 1. Login Cloudflare

```bash
npx wrangler login
```

## 2. Env build (wajib, sebelum build)

Isi `.env.local` (sudah ada) atau set di dashboard Cloudflare:

```env
NEXT_PUBLIC_SUPABASE_URL=...
NEXT_PUBLIC_SUPABASE_ANON_KEY=...
GEMINI_API_KEY=...
TEACHER_REGISTRATION_PASSCODE=...
```

`NEXT_PUBLIC_*` ditempel saat build. `GEMINI_API_KEY` dan passcode sebaiknya jadi secret runtime:

```bash
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put TEACHER_REGISTRATION_PASSCODE
```

## 3. Deploy

```bash
npm run deploy:cloudflare
```

URL muncul: `https://cbt.<akun>.workers.dev`.

Hasil deploy: `https://cbt.smpn58.workers.dev`

## 4. Tes

Buka URL, cek login guru, login siswa, monitoring, submit nilai, dan fitur AI.

## Batas free

- Worker/API: 100.000 request/hari per akun Cloudflare (bukan per project).
- File statis (`/_next/static/*`, gambar, APK): gratis dan tanpa batas.
- Monitoring lewat Supabase Realtime, jadi tidak boros request Worker.

Kalau limit Worker tercapai, pakai akun Cloudflare lain atau host Node cadangan.
