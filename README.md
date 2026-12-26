# QDAI

Sistem operasional perusahaan dengan **Queen AI** sebagai karyawan digital. Owner dan tim memberi perintah lewat teks atau suara. Queen AI membaca data, mengerjakan tugas, membalas pelanggan di WhatsApp, mengirim email, dan membuat analisis terjadwal. Tindakan yang berisiko selalu menunggu persetujuan manusia.

## Isi sistem

| Bagian | Fungsi |
| --- | --- |
| **Beranda** | Omzet, piutang, chat WhatsApp, stok menipis, grafik omzet harian, daftar hal yang perlu tindakan |
| **Queen AI** | Chat perintah (teks atau suara bahasa Indonesia), jawaban bisa dibacakan, konfirmasi langsung di chat |
| **Kantor** | Animasi kantor layar penuh: karyawan dan agen Queen AI bergerak sesuai aktivitas nyata di sistem |
| **Persetujuan** | Antrean tindakan yang menunggu konfirmasi atau PIN owner |
| **Stok, Pembelian, Produksi** | Produk dan supplier, PO (kirim ke supplier, terima barang), perintah kerja PPIC |
| **Penjualan, Pelanggan, Tagihan** | Pesanan, CRM (catatan, tugas tindak lanjut), invoice dan pengingat |
| **WhatsApp** | Inbox pelanggan, Queen AI membalas otomatis, admin bisa ambil alih kapan saja |
| **Otomasi & Log** | Jadwal analisis, antrean email, log audit semua tindakan |
| **Pengguna** | Akun karyawan per peran, reset password |

### Peran

Owner, Manager, Purchasing, PPIC, Inventory, Sales & CRM, Marketing, Digital Marketing, Finance, HR & Admin. Tiap peran hanya melihat menu yang relevan (lihat `shared/access.ts`). Divisi tanpa karyawan manusia diisi agen "Queen · <Peran>".

### Arahan dan rapat di Kantor

Karakter di halaman **Kantor** mengikuti perintah nyata ke Queen AI. Contoh perintah owner atau manager:

- "Suruh purchasing buat PO kain katun putih 20 roll": orang purchasing mengecek rak, mencetak draft PO, lalu kembali ke meja. Kalau PO akan dikirim, ia membawa dokumennya ke pemberi perintah untuk dikonfirmasi.
- "Suruh gudang hitung ulang stok benang": arahan diteruskan ke orangnya lewat WhatsApp, dan karakternya bergerak.
- "Panggil purchasing dan PPIC meeting sekarang": yang dipanggil berjalan ke ruang rapat dan tetap di sana sampai durasinya habis (bawaan 15 menit) atau ada perintah "rapat selesai".

### Tingkat persetujuan

| Level | Contoh | Aturan |
| --- | --- | --- |
| 0 | Melihat stok, ringkasan penjualan | Langsung |
| 1 | Catat pesanan, buat draft PO, tugas CRM | Langsung, tercatat di log |
| 2 | Kirim PO ke supplier, pengingat tagihan, WhatsApp ke pelanggan, email | Peminta menekan **Ya, jalankan** |
| 3 | Ajukan pembayaran ke supplier | Owner dengan PIN 6 digit |

## AI lewat OpenRouter, otomatis pindah model

Setiap permintaan membawa daftar model cadangan (`MODELS_*` di `.env`). Kalau model pertama kena limit (429), gangguan (5xx), atau timeout, OpenRouter dan QDAI otomatis berpindah ke model berikutnya. Kalau saldo hanya cukup untuk jawaban yang lebih pendek, QDAI mengulang permintaan dengan batas token yang terjangkau.

Model cadangan tidak menolong kalau API key salah (401) atau saldo OpenRouter habis (402), karena berlaku untuk seluruh akun. Untuk itu ada **layanan AI cadangan** dengan key sendiri:

| Variabel | Isi |
| --- | --- |
| `LLM_FALLBACK_API_KEY` | API key layanan lain |
| `LLM_FALLBACK_BASE_URL` | alamat API yang kompatibel dengan OpenAI, tanpa `/chat/completions` |
| `LLM_FALLBACK_MODELS` | nama model di layanan itu, dipisah koma; harus mendukung tools |

**Groq** (`GROQ_API_KEY`) dipakai lebih dulu kalau key-nya terisi, supaya jatah OpenRouter tidak cepat habis. Limit Groq dihitung per model, jadi `GROQ_MODELS` berisi semua model Groq yang bisa memakai alat, dan model yang sedang kena limit dilewati sampai jatahnya pulih. Kalau semuanya kena limit, atau satu permintaan terlalu besar untuk batas token per menit, QDAI pindah ke OpenRouter. Isi permintaan (termasuk data pelanggan) ikut terkirim ke Groq, jadi periksa kebijakan datanya.

Cadangan aktif hanya kalau ketiganya terisi. Setelah OpenRouter gagal, permintaan langsung ke cadangan selama 1 menit, lalu OpenRouter dicoba lagi. `OPENROUTER_DATA_COLLECTION=deny` tidak berlaku di layanan cadangan, jadi periksa kebijakan data layanan itu.

## Menjalankan

Butuh Node.js 24 atau lebih baru.

```bash
npm install
cp .env.example .env        # isi DATABASE_URL dan OPENROUTER_API_KEY
npm run db:migrate          # membuat tabel di database
npm run build               # membangun tampilan web
npm start                   # http://localhost:3000
```

Saat dibuka pertama kali, QDAI menampilkan layar **setup** untuk membuat akun owner. Setelah itu owner menambah karyawan di menu **Pengguna**.

Untuk pengembangan, jalankan `npm run dev` (server) dan `npm run dev:web` (tampilan, http://localhost:5173) di dua terminal.

### Coba dengan data contoh

```bash
npm run build
npm run demo
```

Demo memakai database lokal di folder `.data/demo` (PGlite) yang berisi produk, pelanggan, pesanan, dan chat contoh. Demo tidak menyentuh `DATABASE_URL`. Isi dulu `DEMO_PASSWORD` di `.env`; semua akun demo memakai password itu. Email akun demo ada di `src/scripts/seed-demo.ts`. Jadwal otomatis dimatikan di demo supaya tidak memakai saldo AI; untuk menyalakannya, set `DEMO_JOBS=true`.

### Tes

```bash
npm test          # 24 tes: fallback model, webhook WhatsApp, agen, persetujuan, HTTP
npm run typecheck
```

## WhatsApp Cloud API

1. Buat aplikasi di Meta for Developers, tambahkan produk WhatsApp.
2. Isi `WA_PHONE_NUMBER_ID`, `WA_ACCESS_TOKEN`, `WA_APP_SECRET`, dan `WA_VERIFY_TOKEN` (bebas, buat sendiri).
3. Atur webhook ke `https://domain-anda/webhook/whatsapp` dengan verify token yang sama, lalu langganan field `messages`.
4. Untuk pesan di luar jendela 24 jam, buat template yang disetujui Meta dan isi `WA_TEMPLATE_NOTIF`.

Selama WhatsApp belum tersambung, pesan keluar hanya ditulis ke log. Uji alurnya lewat **WhatsApp > Simulasi pelanggan**.

Queen AI hanya bisa melihat data milik pelanggan yang sedang chat. Pelanggan baru dicatat sebagai prospek. Admin bisa mengambil alih chat, dan Queen AI berhenti membalas sampai chat dikembalikan.

## Email

Isi `SMTP_*` dan `EMAIL_FROM`. Template di `AUTO_EMAIL_TEMPLATES` (pengingat tagihan, laporan harian, konfirmasi pesanan) terkirim otomatis. Email lain menunggu konfirmasi di menu Otomasi.

## Jadwal otomatis (WIB)

| Jadwal | Tugas |
| --- | --- |
| 07.00 setiap hari | Laporan pagi ke owner & manager |
| 08.00–17.00 Senin–Sabtu | Cek stok minimum, kabari purchasing & gudang |
| 09.00 Senin–Jumat | Pengingat tagihan H-3, jatuh tempo, lewat jatuh tempo |
| 20.00 setiap hari | Analisis chat WhatsApp, prospek panas ke sales |

Setiap jadwal bisa dijalankan manual dari menu Otomasi.

## Deploy

### Vercel

Repo ini sudah berisi `vercel.json` dan `scripts/vercel-build.mjs`. Build menghasilkan `.vercel/output`:
- tampilan web sebagai file statis;
- satu fungsi Node untuk `/api`, `/webhook/whatsapp`, dan `/health`;
- jadwal Vercel Cron.

1. Import repo di Vercel. Framework, build command, dan output dibaca dari `vercel.json`, jadi tidak perlu diubah di dashboard.
2. Di Settings > Environment Variables, isi:
   - `DATABASE_URL`: URL Neon (postgresql://...).
   - `OPENROUTER_API_KEY`
   - `CRON_SECRET`: teks acak panjang, minimal 16 karakter.
   - Opsional: `APP_URL` (alamat situs, misalnya `https://qdai.vercel.app`), `COMPANY_NAME`, `WA_*`, `SMTP_*`, `EMAIL_FROM`.

   Jangan isi `NODE_ENV` di Vercel. Fungsi server sudah otomatis berjalan sebagai production. Kalau `NODE_ENV=production` diisi, Vercel tidak memasang devDependencies (termasuk Vite), sehingga build gagal.

   Cara cepat: tempel seluruh isi file `.env` ke kolom Key di halaman Environment Variables. Vercel akan memecahnya menjadi baris-baris variabel.
3. Jalankan migrasi sekali dari komputer sendiri: `npm run db:migrate` dengan `DATABASE_URL` yang sama.
4. Deploy. Buka situsnya, lalu buat akun owner di layar pertama.

Di Vercel, jadwal berjalan lewat Vercel Cron, bukan di dalam server. Waktu cron memakai UTC (WIB = UTC+7). Paket Hobby hanya mengizinkan sekali sehari per jadwal:

| Jadwal Vercel (UTC) | WIB | Tugas |
| --- | --- | --- |
| `0 0 * * *` | 07.00 setiap hari | Laporan pagi |
| `0 1 * * 1-6` | 08.00 Senin–Sabtu | Cek stok minimum |
| `0 2 * * 1-5` | 09.00 Senin–Jumat | Pengingat tagihan |
| `0 13 * * *` | 20.00 setiap hari | Analisis chat |

Cek stok per jam (seperti di server biasa) butuh paket Pro: ubah jadwalnya di `scripts/vercel-build.mjs`. Semua jadwal tetap bisa dijalankan manual dari menu Otomasi.

### Server Node biasa (VPS, Railway, Render, Fly.io)

- Set `NODE_ENV=production`. Dengan mode ini, QDAI menolak database lokal dan memakai cookie secure, jadi wajib HTTPS.
- Jalankan `npm run db:migrate`, `npm run build`, lalu `npm start`.
- Jalankan satu instance saja supaya jadwal otomatis tidak berjalan dua kali.

## Struktur

```
shared/            peran dan hak akses (dipakai server dan web)
src/
  agents/          Queen AI untuk staf dan untuk pelanggan WhatsApp
  analysis/        laporan, metrik, jadwal otomatis
  channels/        WhatsApp, email, template
  core/            loop agen, kebijakan persetujuan, notifikasi
  data/            akses database per domain
  db/              koneksi (PostgreSQL / PGlite) dan migrasi
  http/            login, sesi, API
  llm/             klien OpenRouter dengan fallback
  tools/           alat yang boleh dipakai Queen AI
web/src/
  pages/           halaman aplikasi
  office/          animasi kantor
  components/      komponen UI dan logo
test/              tes otomatis
```
