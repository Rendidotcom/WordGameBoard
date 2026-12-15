# WordGameBoard

WordGameBoard is a Scrabble-style word game with Supabase authentication,
persistent per-account scores, and server-enforced score calculation.

## Setup

1. Create a free Supabase project.
2. Run `supabase/migrations/20261214000000_word_game_board.sql` in the Supabase SQL editor.
3. Copy `.env.example` to `backend/.env` and set:
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
4. Configure the same variables in Vercel.
5. In Supabase Authentication, disable email confirmation if registration should
   enter the game immediately.
6. Run `npm install`, `npm test`, and `npm run build`.

The database migration adds RLS policies, migrates existing `ProfileScores`
rows, and prevents clients from writing scores directly. Score submission uses
the authenticated user token and an atomic database function; no service-role
key is required.

## Catatan Pembelajaran: Perbaikan Fitur Tukar Poin

Bagian ini mendokumentasikan analisis bug pada fitur **Tukar Poin** (ketika saldo tampil mencukupi di UI, misalnya `65 poin`, tetapi server menolak dengan pesan `Poin belum cukup... tersisa 0 poin`) beserta solusi yang diterapkan.

### 1. Akar Masalah (Root Cause)

1. **Perbedaan Sumber Data Poin (Client vs Server/Database)**
   - Frontend (`frontend/app.js`) menggabungkan skor dari server dengan cache `localStorage` (`wgb_account_snapshot_v1_*`) menggunakan `Math.max(...)`, sehingga UI tetap menampilkan `65 poin` meskipun state memori server ter-reset (misalnya karena *serverless cold start* atau restart kontainer).
   - Selain itu, poin dari jalur *fallback* (`fallbackSoloPoints` dan `bonusPoints` multiplayer di `api/_lib/supabase.js`) disimpan di memori server, bukan di kolom `profiles.points`.

2. **Validasi Penukaran Terhenti Lebih Awal di `api/rewards.js`**
   - Ketika RPC `redeem_points` mengembalikan error `Insufficient points` (karena `profiles.points` di database masih `0`), `api/rewards.js` langsung membalas `400` dengan `tersisa 0 poin` tanpa memeriksa atau menyinkronkan saldo *fallback* maupun riwayat langkah valid pemain.
   - Saat membaca profil di `api/profile.js`, nilai `basePoints` yang bernilai `0` sempat menimpa `wallet.totalPoints` alih-alih mengambil gabungan tertinggi dengan poin *fallback*.

3. **Ketidakonsistenan State Hadiah & Emblem**
   - `api/rewards.js` sempat mengirim `equippedEmblem: null` setiap kali pemain menukar hadiah non-emblem (seperti poster atau bintang), sehingga emblem yang sudah terpasang ikut terlepas.
   - Di mode *fallback* (`api/_lib/supabase.js`), `createMockQuery` belum memiliki metode `.update()` untuk menyimpan perubahan `equipped_emblem`, dan `rewardRedemptions` belum ikut disimpan ke file persistensi `.data/wordgameboard-state.json`.

### 2. Perbaikan yang Dilakukan

- **Sinkronisasi Saldo & Hidrasi Langkah Tervalidasi (`api/_lib/supabase.js`)**
  - Menambahkan `hydrateValidatedMoves(user, clientMoves, basePoints)` yang memulihkan riwayat kata yang belum tercatat di server saat memori server kosong.
  - Untuk menjaga keamanan, server **tidak** langsung mempercayai angka total dari klien; setiap item dalam `clientMoves` divalidasi ulang (format kata `2–15` huruf, skor berada dalam batas wajar Scrabble, serta deduplikasi berdasarkan `id`).
  - Memisahkan `hydratedPoints` dari `fallbackSoloPoints` dan `bonusPoints` dengan rumus `Math.max(effectiveBase, hydratedPoints) + fallbackSoloPoints + bonusPoints` agar tidak terjadi penghitungan ganda (*double counting*) saat `basePoints` dari database menyusul terbaca.
  - Menambahkan dukungan `.update()` pada `createMockQuery` dan menyimpan `rewardRedemptions` pada `persistToDisk()`.

- **Penyatuan Perhitungan Dompet Poin (`api/rewards.js` & `api/profile.js`)**
  - Membuat `buildPersistentWallet()` di `api/rewards.js` untuk menyatukan `totalPoints`, `spentPoints`, `availablePoints`, `unlockedRewards`, dan `equippedEmblem` secara konsisten di `GET` maupun `POST`.
  - Jika RPC `redeem_points` gagal karena saldo DB belum sinkron, endpoint terlebih dahulu memvalidasi `clientMoves` lalu menjalankan `redeemPlayerReward()`.
  - Mempertahankan `equippedEmblem` yang sudah aktif saat menukar hadiah selain emblem.

- **Penguatan Frontend & Pengujian (`frontend/app.js`, `frontend/rewards-ui.js`, `tests/game.test.js`)**
  - Mengirimkan `clientMoves` saat permintaan penukaran hadiah dan menonaktifkan tombol **Tukarkan** (`Menukarkan...`) selama proses berlangsung untuk mencegah klik ganda.
  - Menambahkan unit test di `tests/game.test.js` untuk memastikan hidrasi langkah valid berhasil memulihkan poin, menolak skor palsu yang melebihi batas, dan tidak menggandakan poin saat `basePoints` sudah terisi.

### 3. Pelajaran Teknis (Key Takeaways)

1. **Satu Sumber Kebenaran untuk Saldo**: Semua endpoint (`/api/profile`, `/api/rewards`) harus menghitung saldo dengan aturan penggabungan yang identik agar UI dan validasi server selalu sinkron.
2. **Validasi Ulang Data Klien di Server**: Saat memulihkan state dari penyimpanan lokal browser (*localStorage*), selalu validasi setiap catatan/transaksi di server daripada menerima angka total secara mentah.
3. **Cegah Penghitungan Ganda**: Pisahkan state yang dipulihkan (*hydrated*) dari penambahan baru agar sinkronisasi database tidak menjumlahkan poin yang sama dua kali.
4. **Lindungi Aksi Mutasi di UI**: Selalu nonaktifkan tombol aksi asinkron saat request berjalan untuk mencegah permintaan duplikat.

