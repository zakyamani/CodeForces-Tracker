# Project Rules: Codeforces Upsolving Tracker & CP Superapp (V3)

## 1. Source of Truth & Status
- Source of truth aktif: `cp_superapp_v3_spec.md`.
- Status saat ini: MVP (Slice 1–4) sudah selesai; fokus pengerjaan berikutnya adalah fitur V2/V3.
- Abaikan seluruh file di `docs/archive/` kecuali diminta eksplisit oleh pengguna.
- Jangan memodifikasi `cp_superapp_v3_spec.md` kecuali diminta eksplisit.

## 2. Arsitektur, Stack & Lingkungan
- Aplikasi lokal single-user (tanpa auth, Redis, Celery/worker eksternal, Docker, atau library charting berat kecuali diminta).
- Backend: Python + FastAPI + SQLite (`backend/data/tracker.db`).
- Frontend: React + Vite + TypeScript + Tailwind CSS (dark mode dengan aksen hijau).
- Lingkungan terminal: WSL (bash). Gunakan path POSIX di perintah dan script.
- Timezone: simpan timestamp di DB dalam format ISO-8601 UTC; konversi ke zona waktu lokal (WIB / UTC+7) hanya saat menghitung batas "hari ini" dan menampilkan tanggal di UI.

## 3. Invarian Teknis Kritis
- **SQLite & Migrasi:**
  - Aktifkan `PRAGMA foreign_keys = ON`, `PRAGMA journal_mode = WAL`, dan `PRAGMA busy_timeout = 5000` pada koneksi DB.
  - Untuk perubahan `CHECK` atau `NOT NULL` (rebuild tabel di V2.3): backup `tracker.db` terlebih dahulu, nonaktifkan `PRAGMA foreign_keys = OFF` selama rebuild, jalankan `PRAGMA foreign_key_check` hingga bersih, lalu aktifkan kembali `ON`.
- **Submission-Based Weakness & Rekomendasi:**
  - Sumber utama skor kelemahan (`tag × rating_band`) berasal dari `cf_submissions` (solved, WA, TLE, RE, MLE, dan rating soal) dengan opsi toggle **Semua** vs **Kontes Saja** (`CONTESTANT`, `OUT_OF_COMPETITION`, `VIRTUAL`).
  - Potong error per soal hanya hingga `submission_id <= first_ac_sub_id` (`OK` pertama) agar submission pasca-AC tidak dihitung sebagai kelemahan. Terapkan batas atas (*cap*) beban error per soal dan pisahkan `COMPILATION_ERROR` dari bucket error algoritmik.
  - Pada metrik kecepatan (`relativeTimeSeconds`), hitung hanya submission kontes/virtual/out-of-competition; abaikan nilai sentinel `PRACTICE` (misalnya `2147483647`).
  - Untuk ringkasan total lintas tag, gunakan `COUNT(DISTINCT problem_id)` agar tidak terjadi double counting multi-tag.
- **Spaced Repetition & Anti-Spoiler:**
  - `review_logs` bersifat append-only: fitur Undo wajib memulihkan `prev_*` dan mengisi `reverted_at`, jangan melakukan `DELETE` fisik pada histori.
  - Hint bertingkat dan tag rekomendasi default tertutup (anti-spoiler). Pembukaan `solution_outline` (`Shift+H`) wajib melewati konfirmasi dua langkah.
  - Handler keyboard shortcut wajib mengabaikan `e.repeat`, modifier yang tidak dipetakan, serta fokus di `input`, `textarea`, `select`, atau `contentEditable`.
- **Integrasi Codeforces & Competitive Companion:**
  - Patuhi rate limit Codeforces API (~1 request / 2 detik); cache katalog `problemset.problems` dengan TTL ~24 jam.
  - Listener Competitive Companion (root path `/`, port `COMPANION_PORT`) wajib membatasi `Content-Length` (maks 1 MB), memvalidasi IP peer lokal/WSL2 yang diizinkan, dan menolak header `Origin` berawalan `http://` atau `https://`.
  - Upsert soal baru harus idempotent berdasarkan `(platform, external_id)` tanpa menimpa field `sr_*`, `root_cause`, atau `pitfall_note`.

## 4. Peta Slice Aktif (Urutan Eksekusi)
- `V2.1`: `useReviewHotkeys` + konfirmasi `Shift+H` + `preview-intervals` + Undo (`prev_*`, `reverted_at`).
- `V2.2`: Submission-based weakness heatmap (`tag × rating_band`, switcher verdict, toggle Semua/Kontes Saja, drawer drill-down).
- `V2.3`: Backup & migrasi multi-platform SQLite + WAL mode + listener Competitive Companion + SSE toast.
- `V3.1`: Cache `problemset.problems` + `relativeTimeSeconds`/`passedTestCount` + diagnosis 4 lapisan & coverage gap.
- `V3.2`: `recommender.py` (4 slot harian, skor terjelaskan, skip/snooze/reroll) + tab `Today`.
- `V3.3`: Mini-Mashup Generator + `training_sessions` + tag spoiler toggle.
- `V3.4`: `concept_notes` + log evaluasi virtual contest.

## 5. Disiplin Scope & Verifikasi
- Kerjakan **satu slice per sesi**. Baca hanya bagian `cp_superapp_v3_spec.md` yang relevan dengan slice aktif.
- Untuk slice berisiko menengah–tinggi (`V2.2`, `V2.3`, dan migrasi DB), susun rencana file, kontrak API, dan daftar edge case terlebih dahulu sebelum mengubah kode.
- Jangan menambah dependency baru atau melakukan refactoring lintas modul di luar tugas aktif tanpa konfirmasi.
- Verifikasi wajib sebelum selesai:
  - Backend berubah: jalankan `pytest` (tambahkan tes edge case untuk logika baru).
  - Frontend berubah: jalankan `npm run build` di folder `frontend/`.
  - Jika migrasi DB berubah: verifikasi pada salinan DB, termasuk `PRAGMA foreign_key_check`.
- Format laporan akhir: daftar file yang dibuat/diubah, ringkasan output perintah verifikasi yang benar-benar dijalankan, dan catatan risiko/langkah manual yang tersisa.
- Jangan pernah meng-commit `*.db*`, `*.sqlite*`, `.env`, atau backup data lokal.