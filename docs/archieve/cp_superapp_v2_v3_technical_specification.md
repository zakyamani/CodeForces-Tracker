# Technical Specification: CP Superapp (V2 + V3)

Dokumen ini adalah spesifikasi teknis terpadu untuk meningkatkan **Codeforces Upsolving Tracker (MVP V1)** menjadi **CP Superapp** dengan alur *closed-loop*: setiap submission, durasi solve, dan hasil review otomatis memperbarui peta kelemahan pengguna, lalu peta tersebut menentukan rekomendasi soal harian dan sesi *mini-mashup*.

> **Prasyarat:** MVP Slice 1–4 (`codeforces_upsolving_tracker_spec.md`) sudah berjalan dengan tabel inti `sync_state`, `problems`, `problem_tags`, `cf_submissions`, `upsolve_items`, `problem_hints`, dan `review_logs`.

---

## 1. Tech Stack & Prinsip Arsitektur

* **Backend:** Python + FastAPI + SQLite (WAL mode aktif; portabel ke PostgreSQL).
* **Frontend:** React + Vite + Tailwind CSS (*dark mode* dengan aksen hijau).
* **Integrasi Eksternal:**
  * Codeforces Public API (`user.status`, `user.rating`, `problemset.problems` dengan cache lokal TTL 24 jam).
  * Competitive Companion browser extension (HTTP listener lokal terintegrasi di `lifespan` FastAPI).
* **Non-Goals (Tetap Out of Scope):** login/multi-user, Redis/worker eksternal, scraping HTML soal, atau model ML berat.
* **Prinsip Utama:**
  1. *Zero-friction daily use* — navigasi review berbasis keyboard & listener satu klik.
  2. *Anti-spoiler by default* — tag soal dan hint bertingkat tertutup saat latihan/review.
  3. *Closed-loop explainability* — setiap rekomendasi soal wajib menyertakan alasan eksplisit.

---

## 2. Migrasi Skema Database (SQLite V1 → V2/V3)

> **Wajib:** Buat backup `backend/data/tracker.db` sebelum menjalankan migrasi pertama kali. Aktifkan `PRAGMA journal_mode = WAL;`, `PRAGMA busy_timeout = 5000;`, dan `PRAGMA foreign_keys = ON;` pada setiap koneksi.

### 2.1 Penambahan Kolom (Aman via `ALTER TABLE`)

```sql
-- 1) Konfigurasi target & cache katalog di sync_state
ALTER TABLE sync_state ADD COLUMN target_rating INTEGER DEFAULT 1600;
ALTER TABLE sync_state ADD COLUMN last_catalog_synced_at TEXT;

-- 2) Sinyal diagnostik eksekusi dari Codeforces user.status
ALTER TABLE cf_submissions ADD COLUMN relative_time_seconds INTEGER;
ALTER TABLE cf_submissions ADD COLUMN passed_test_count INTEGER;

-- 3) Snapshot state sebelumnya untuk fitur Undo di review_logs (append-only)
ALTER TABLE review_logs ADD COLUMN prev_repetitions INTEGER;
ALTER TABLE review_logs ADD COLUMN prev_lapses INTEGER;
ALTER TABLE review_logs ADD COLUMN prev_next_due_at TEXT;
ALTER TABLE review_logs ADD COLUMN prev_status TEXT;
ALTER TABLE review_logs ADD COLUMN reverted_at TEXT; -- NULL = log aktif
```

### 2.2 Rebuild Tabel untuk Multi-Platform (`problems` & `upsolve_items`)

Karena SQLite tidak mendukung perubahan `CHECK` dan `NOT NULL` langsung via `ALTER TABLE`, lakukan rebuild dalam transaksi dengan `PRAGMA foreign_keys = OFF;`, lalu verifikasi dengan `PRAGMA foreign_key_check;`:

* **`problems` (kolom baru):**
  * `platform TEXT NOT NULL DEFAULT 'codeforces'` (`codeforces`, `codeforces_gym`, `atcoder`, `cses`, `tlx`, `other`)
  * `external_id TEXT` (backfill: `contest_id || ':' || problem_index` atau format kanonikal `cf:{cid}:{idx}`)
  * `group_name TEXT`
  * `time_limit_ms INTEGER`
  * `memory_limit_mb INTEGER`
  * `contest_id` dan `problem_index` menjadi *nullable* untuk platform non-CF.
  * Constraint unik: `UNIQUE (platform, external_id)`.
* **`upsolve_items`:** perluas constraint `CHECK` pada `source` menjadi:
  `CHECK (source IN ('auto_contest', 'auto_practice', 'manual', 'companion'))`.

### 2.3 Tabel Baru V3

```sql
-- Cache katalog publik Codeforces (problemset.problems, TTL ~24 jam)
CREATE TABLE IF NOT EXISTS cf_catalog_problems (
    contest_id      INTEGER NOT NULL,
    problem_index   TEXT NOT NULL,
    name            TEXT NOT NULL,
    rating          INTEGER,
    solved_count    INTEGER NOT NULL DEFAULT 0,
    url             TEXT NOT NULL,
    updated_at      TEXT NOT NULL,
    PRIMARY KEY (contest_id, problem_index)
);

CREATE TABLE IF NOT EXISTS cf_catalog_tags (
    contest_id      INTEGER NOT NULL,
    problem_index   TEXT NOT NULL,
    tag             TEXT NOT NULL,
    PRIMARY KEY (contest_id, problem_index, tag),
    FOREIGN KEY (contest_id, problem_index)
        REFERENCES cf_catalog_problems(contest_id, problem_index) ON DELETE CASCADE
);

-- Riwayat & feedback rekomendasi soal
CREATE TABLE IF NOT EXISTS recommendations (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    contest_id      INTEGER NOT NULL,
    problem_index   TEXT NOT NULL,
    mode            TEXT NOT NULL CHECK (mode IN ('weakness_attack', 'speed_drill', 'stretch', 'mashup')),
    score           REAL NOT NULL,
    reasons_json    TEXT NOT NULL DEFAULT '[]',
    status          TEXT NOT NULL DEFAULT 'suggested'
                    CHECK (status IN ('suggested', 'accepted', 'skipped', 'snoozed', 'completed')),
    skip_reason     TEXT,
    snooze_until    TEXT,
    created_at      TEXT NOT NULL,
    resolved_at     TEXT,
    FOREIGN KEY (contest_id, problem_index)
        REFERENCES cf_catalog_problems(contest_id, problem_index)
);

-- Sesi latihan berwaktu (Speed Drill & Mini-Mashup)
CREATE TABLE IF NOT EXISTS training_sessions (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    title           TEXT NOT NULL,
    session_type    TEXT NOT NULL CHECK (session_type IN ('speed_drill', 'mashup', 'virtual_contest')),
    duration_min    INTEGER NOT NULL,
    started_at      TEXT,
    ended_at        TEXT,
    problem_refs    TEXT NOT NULL, -- JSON array [{"contest_id":..., "index":..., "solved":bool}]
    reflection      TEXT NOT NULL DEFAULT ''
);

-- Bank catatan pola / lemma / jebakan pribadi
CREATE TABLE IF NOT EXISTS concept_notes (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    title           TEXT NOT NULL,
    tag             TEXT NOT NULL,
    category        TEXT NOT NULL CHECK (category IN ('pattern', 'lemma', 'pitfall', 'template')),
    content_md      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_catalog_rating ON cf_catalog_problems(rating);
CREATE INDEX IF NOT EXISTS idx_catalog_tags_tag ON cf_catalog_tags(tag);
CREATE INDEX IF NOT EXISTS idx_recs_status_problem ON recommendations(status, contest_id, problem_index);
```

---

## 3. Spesifikasi Fitur Inti V2 + V3

### 3.1 Keyboard Shortcuts ala Anki & Undo Aman

* **State Machine Kartu Review:** `THINKING` $\rightarrow$ `GRADING` $\rightarrow$ `SUBMITTING` $\rightarrow$ `UNDO_WINDOW` (~8 detik).
* **Peta Shortcut:**
  * `J` / `↓` dan `K` / `↑`: pindah kartu di antrean.
  * `H`: buka 1 hint berikutnya (`observation` $\rightarrow$ `key_idea` $\rightarrow$ `complexity`).
  * `Shift + H`: buka `solution_outline` **dengan konfirmasi dua langkah** (mencegah penalti $q_{\text{eff}} \le 1$ tak sengaja).
  * `M`: toggle mode `mental` $\leftrightarrow$ `full_code`.
  * `Space` / `Enter`: masuk fase `GRADING` dan tampilkan proyeksi interval tiap nilai `0–5`.
  * `0`–`5`: submit skor kualitas mentah `q_raw` saat di fase `GRADING`.
  * `E`: fokus editor `pitfall_note` / `root_cause`.
  * `O`: buka URL soal asli di tab baru (`noopener,noreferrer`).
  * `Z` atau `Ctrl/Cmd + Z`: Undo review terakhir.
  * `?`: toggle modal bantuan shortcut; `Esc`: tutup modal / kembali ke `THINKING`.
* **Guard Wajib:** abaikan `e.repeat === true` dan event saat fokus di `input`, `textarea`, `select`, atau `isContentEditable`.
* **Preview & Undo Endpoint:**
  * `GET /items/{id}/preview-intervals?review_mode=...&hints_used=...&used_solution_outline=...` memanggil `compute_next_review(..., use_fuzz=False)`.
  * `POST /review-logs/{log_id}/undo` memvalidasi bahwa log adalah log aktif terbaru milik item terkait, memulihkan `upsolve_items` ke `prev_*`, dan mengisi `reverted_at`.

### 3.2 Mesin Diagnosis Kelemahan (4 Lapisan) & Heatmap

Menggabungkan empat sinyal agar tidak bias oleh sampel kecil atau hanya soal review:

1. **Mastery per `(tag, rating_band)`** dari `review_logs` (`reverted_at IS NULL`) dan `upsolve_items`.
   * Band: `lt_1400`, `1400_1599`, `1600_1799`, `1800_1999`, `gte_2000`, `unrated`.
   * Prior global $(L_0, D_0)$ dengan kekuatan $\alpha = 3$ (fallback $L_0 = 0.25, D_0 = 0.35$).
   * Smoothed Lapse Rate: $\hat{L} = \frac{\text{lapses} + \alpha \cdot L_0}{\text{reviews} + \alpha}$.
   * Smoothed Quality Deficit: $\hat{D} = \frac{\sum (5 - q_{\text{eff}}) / 5 + \alpha \cdot D_0}{\text{reviews} + \alpha}$.
   * Backlog Pressure: $B = \min\!\left(1, \frac{\text{to\_upsolve}}{5}\right)$.
   * Skor Kelemahan Komposit:
     $$W = \text{round}\!\left(100 \cdot (0.45 \cdot \hat{L} + 0.30 \cdot \hat{D} + 0.25 \cdot B),\; 1\right)$$
   * Flag `confidence`: `"none"`, `"low"` (`reviews < 3`), `"medium"` (`3–7`), `"high"` (`>= 8`).
2. **Pola Eksekusi & Verdict** dari `cf_submissions`: rata-rata percobaan sebelum AC dan distribusi `passedTestCount` pada `WRONG_ANSWER` (test awal vs test tinggi).
3. **Kecepatan Solve** dari `relativeTimeSeconds` khusus `CONTESTANT`, `VIRTUAL`, atau `OUT_OF_COMPETITION` (abaikan `PRACTICE` karena nilai sentinel besar).
4. **Blind Spot & Coverage Gap** terhadap `cf_catalog_problems` di rentang `[R, R+300]`:
   $$G(\text{tag}) = \max\!\left(0,\; 1 - \frac{\text{AC\_count}(\text{tag}, \text{band})}{\text{target\_count}(\text{tag})}\right) \cdot \text{tag\_freq\_weight}(\text{tag})$$

### 3.3 Mesin Rekomendasi Soal (4 Slot Harian) & Explainability

* **Filter Keras:** belum AC di `cf_submissions`, belum ada di `upsolve_items` (kecuali slot SR), tidak berstatus `skipped`/`snoozed` aktif, dan berada di rentang rating aktif.
* **Resep 4 Slot Harian:**
  1. **SR & Micro-Upsolve** (1–2 soal): antrean CP-SM2.
  2. **Weakness Attack** (1–2 soal, target `R` s.d. `R + 200`): menyerang sel dengan $W$ tertinggi.
  3. **Speed & Cleanliness Drill** (1 soal, target `R - 200` s.d. `R`, timer 15–25 menit): tag dengan rasio WA tinggi.
  4. **Blind Spot / Stretch** (0–1 soal, target `R + 100` s.d. `R + 300`): topik dengan Coverage Gap $G$ tinggi.
* **Rumus Skor:**
  $$S(p) = 0.40 \cdot \text{Weak}(p) + 0.25 \cdot \text{Fit}(p) + 0.20 \cdot \text{Gap}(p) + 0.15 \cdot \text{Quality}(p) - \text{RepeatPenalty}(p)$$
  (Untuk slot `stretch`, bobot `Gap` dinaikkan menjadi `0.35` dan `Weak` menjadi `0.25`).
* **Anti-Spoiler Tag:** setiap kartu rekomendasi menyembunyikan tag soal secara *default* dengan tombol toggle *"Lihat tag"*.
* **Aksi Kartu:** *Mulai (Timer)*, *Masuk Antrean Upsolve*, *Reroll*, *Skip* (dengan alasan), dan *Snooze 7 hari*.

### 3.4 Listener Competitive Companion

* Berjalan sebagai HTTP listener ringan di dalam `lifespan` FastAPI pada port `COMPANION_PORT` (default `27121`, dikontrol oleh `COMPANION_ENABLED=true`).
* **Keamanan Lokal:** validasi peer loopback/host lokal, batasi payload `Content-Length <= 1 MB`, tolak header `Origin` yang diawali `http://` atau `https://` (hanya izinkan tanpa `Origin` atau `chrome-extension://`/`moz-extension://`).
* **Multi-Platform Parser:** dukung Codeforces (`contest`, `problemset`, `gym`), AtCoder, CSES, TLX TOKI, dan fallback SHA-1 untuk platform lain.
* **Idempotent Upsert:** cocokkan `(platform, external_id)`. Perbarui hanya metadata `NULL` (`time_limit_ms`, `memory_limit_mb`, `group_name`), jangan timpa state SR atau catatan.
* **Real-Time UI:** broadcast event via SSE (`GET /integrations/companion/stream`) untuk refresh daftar soal otomatis dan tampilkan 1 toast terkelompok per `batch.id`.

---

## 4. Kontrak Endpoint API Baru (V2 + V3)

| Method & Path | Peran |
|---|---|
| `GET /items/{id}/preview-intervals` | Proyeksi interval CP-SM2 tanpa fuzz untuk skor `0–5` |
| `POST /review-logs/{log_id}/undo` | Undo review terakhir (append-only, isi `reverted_at`) |
| `GET /analytics/weakness-heatmap` | Matriks `tag × rating_band` dengan Empirical Bayes smoothing |
| `GET /analytics/diagnostics` | Pola verdict/`passedTestCount`, median waktu solve kontes, & Coverage Gap |
| `POST /catalog/sync` | Fetch & cache `problemset.problems` (TTL 24 jam, batch `executemany`) |
| `POST /recommendations/generate` | Generate resep 4 slot harian beserta `reasons_json` |
| `POST /recommendations/{id}/action` | Aksi `accept`, `skip`, `snooze`, atau `reroll` |
| `POST /sessions` & `GET /sessions` | Buat/lihat sesi *Speed Drill* atau *Mini-Mashup* (2–4 soal + timer) |
| `GET /integrations/companion/status` | Status port listener aktif dan waktu tangkapan terakhir |
| `GET /integrations/companion/stream` | SSE stream untuk notifikasi *batch* dari Competitive Companion |
| `GET/POST/PUT/DELETE /notes` | CRUD `concept_notes` dengan pencarian per tag/kategori |

---

## 5. Arsitektur Navigasi Frontend (5 Tab Dark Mode)

1. **Today:** progress `current_rating -> target_rating`, resep harian 4 slot, streak latihan, tombol *Sync Now* (+ *Sync Catalog*).
2. **Diagnose:** heatmap `tag × rating_band` (CSS Grid + drawer drill-down), grafik pola verdict/`passedTestCount`, median waktu solve, dan daftar *Blind Spot*.
3. **Recommend:** rekomendasi soal *explainable*, toggle sembunyikan tag, tombol *Skip/Snooze/Reroll*, dan **Mini-Mashup Generator**.
4. **Review Queue:** kartu CP-SM2 ala Anki dengan `useReviewHotkeys`, hint bertingkat tertutup, preview interval, dan toast Undo.
5. **Notes & Log:** bank `concept_notes` (pencarian teks & tag) serta log evaluasi *virtual contest* / `training_sessions`.

---

## 6. Rencana Implementasi (Vertical Slices)

Eksekusi satu slice per sesi di Google Antigravity; lakukan `git commit` setelah setiap slice lulus `pytest` dan `npm run build`.

### Slice V2.1 — Keyboard Shortcuts, Preview Interval & Undo
* **DB:** Tambah kolom `prev_*` dan `reverted_at` pada `review_logs`.
* **Backend:** Endpoint `GET /items/{id}/preview-intervals` dan `POST /review-logs/{log_id}/undo`.
* **Frontend:** Hook `useReviewHotkeys.ts`, konfirmasi dua langkah `Shift + H`, preview interval pada tombol `0–5`, toast Undo `8 detik`, dan modal cheat sheet `?`.
* **Verifikasi:** Tes `pytest` untuk undo (state `upsolve_items` kembali persis & log kedua tidak boleh meng-undo log yang sudah di-undo); lakukan review via keyboard tanpa mouse di UI.

### Slice V2.2 — Heatmap Kelemahan per Tag (Matrix × Rating Band)
* **Backend:** Query CTE `GET /analytics/weakness-heatmap` dengan Empirical Bayes smoothing ($\alpha = 3$) dan `confidence` flag.
* **Frontend:** Grid warna Tailwind *dark mode* (border dashed untuk `low confidence`) + drawer drill-down berisi distribusi `root_cause`, daftar soal, dan tombol *"Latih 1 soal dari sel ini"*.
* **Verifikasi:** Tes `pytest` untuk sampel kecil vs besar & penanganan `reverted_at IS NOT NULL`; verifikasi filter `window_days` di UI.

### Slice V2.3 — Listener Competitive Companion (Multi-Platform)
* **DB:** Backup DB, aktifkan WAL mode, migrasi rebuild `problems` (multi-platform) dan `upsolve_items` (`source = 'companion'`).
* **Backend:** Parser URL multi-platform, HTTP listener di `lifespan` FastAPI (validasi `Origin` & batas 1 MB), SSE stream `/integrations/companion/stream`, dan `/integrations/companion/status`.
* **Frontend:** Indikator status listener di header + listener SSE untuk auto-refresh dan 1 toast per `batch.id`.
* **Verifikasi:** Tes `pytest` parser CF/Gym/AtCoder/CSES/TLX + penolakan `Origin: https://evil.com`; uji kirim payload batch lokal via `curl`/ekstensi.

### Slice V3.1 — Cache Katalog Codeforces & 4-Layer Diagnostics
* **DB:** Buat `cf_catalog_problems`, `cf_catalog_tags`; tambah `target_rating`, `last_catalog_synced_at`, `relative_time_seconds`, dan `passed_test_count`.
* **Backend:** `POST /catalog/sync` (`problemset.problems`, TTL 24 jam, `executemany`), perluas `POST /sync` untuk menyimpan `relative_time_seconds` & `passed_test_count`, dan endpoint `GET /analytics/diagnostics`.
* **Frontend:** Lengkapi tab **Diagnose** dengan panel pola verdict/`passedTestCount`, median waktu solve kontes, dan daftar *Blind Spot*.
* **Verifikasi:** Tes `pytest` filter sentinel `PRACTICE` dan kalkulasi Coverage Gap; pastikan enrichment otomatis mengisi `rating` & `tags` soal CF dari Companion.

### Slice V3.2 — Smart Recommender (4 Slot) & Tab Today
* **DB:** Buat tabel `recommendations`.
* **Backend:** Modul `recommender.py` (skor $S(p)$ + `pick_top_diverse`), `POST /recommendations/generate`, dan `POST /recommendations/{id}/action`.
* **Frontend:** Tab **Today** (resep 4 slot harian + progress rating) dan tab **Recommend** (kartu *explainable*, tag tersembunyi default, aksi `accept`/`skip`/`snooze`/`reroll`).
* **Verifikasi:** Tes `pytest` filter keras (tidak menyarankan soal AC/skipped/snoozed) dan keragaman tag; pastikan alasan tampil jelas di UI.

### Slice V3.3 — Mini-Mashup Generator & Timer Sesi
* **DB:** Buat tabel `training_sessions`.
* **Backend:** `POST /sessions` (pilih 2–4 soal terarah dari tag lemah atau target rating), `GET /sessions`, dan endpoint resolve/auto-check AC via `cf_submissions`.
* **Frontend:** Modal/panel **Mini-Mashup Generator** dengan countdown timer, checklist solve, dan form refleksi akhir.
* **Verifikasi:** Buat 1 sesi *speed drill* 20 menit di UI, jalankan timer, simpan refleksi, dan pastikan muncul di riwayat sesi.

### Slice V3.4 — Concept Notes & Contest Log
* **DB:** Buat tabel `concept_notes`.
* **Backend:** CRUD `/notes` dengan filter pencarian teks, `tag`, dan `category`.
* **Frontend:** Tab **Notes & Log** yang menyatukan bank catatan pola/lemma/pitfall dengan riwayat `training_sessions`.
* **Verifikasi:** Tambah catatan `pitfall` baru, cari berdasarkan tag, lalu pastikan `pytest` dan `npm run build` lulus tanpa error.