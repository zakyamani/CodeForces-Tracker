# CF Upsolve Companion (Chrome / Edge Extension)

Ekstensi browser Manifest V3 yang terhubung langsung ke backend lokal `CodeForces-Tracker` (`http://127.0.0.1:8000`).

## Fitur
- **Di halaman soal Codeforces** (`/problemset/problem/...`, `/contest/.../problem/...`, `/gym/.../problem/...`):
  - Tombol **+ Add to Upsolve** satu klik (langsung menyimpan URL, nama, dan rating soal).
  - Status & ringkasan spaced repetition (`Rep`, `EF`, `Lapses`) bila soal sudah tersimpan.
  - Panel **Hints** anti-spoiler (dengan konfirmasi 2 langkah sebelum membuka `Solution Outline`).
  - Editor **Post-Mortem** (`root_cause` & `pitfall_note`) langsung dari sidebar.
  - Toggle **Hide CF Tags** untuk menyembunyikan box tag bawaan Codeforces.
- **Popup toolbar ekstensi**:
  - Badge angka sisa kuota **Daily Queue** hari ini (refresh otomatis tiap 5 menit).
  - Ringkasan kuota review, tombol **Open Queue**, dan **Sync** cepat.
  - Jadwal **Next Contest** + tombol **Add to Google Calendar**.
  - Toggle global **Hide CF problem tags**.

## Cara Pasang (Developer Mode)
1. Pastikan backend `CodeForces-Tracker` aktif di `http://127.0.0.1:8000`.
2. Buka `chrome://extensions` (atau `edge://extensions`).
3. Aktifkan **Developer mode** di pojok kanan atas.
4. Klik **Load unpacked**, lalu pilih folder `extension/` di dalam repository ini.
5. Pin **CF Upsolve Companion** ke toolbar browser dan buka halaman soal Codeforces apa saja.
