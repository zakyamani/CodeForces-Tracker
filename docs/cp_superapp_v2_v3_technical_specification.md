# Technical Specification: CP Superapp (V2 + V3)

Dokumen ini adalah spesifikasi teknis terpadu untuk meningkatkan **Codeforces Upsolving Tracker (MVP V1)** menjadi **CP Superapp** dengan alur *closed-loop*: setiap riwayat submission (`solved`, `WA`, `TLE`, `RE`, `MLE`), durasi solve, dan hasil review otomatis memperbarui peta kelemahan pengguna, lalu peta tersebut menentukan rekomendasi soal harian dan sesi *mini-mashup*.

> **Prasyarat:** MVP Slice 1–4 (`codeforces_upsolving_tracker_spec.md`) sudah berjalan dengan tabel inti `sync_state`, `problems`, `problem_tags`, `cf_submissions`, `upsolve_items`, `problem_hints`, dan `review_logs`.

## 1. Tech Stack & Prinsip Arsitektur

* **Backend:** Python + FastAPI + SQLite (WAL mode aktif; portabel ke PostgreSQL).
* **Frontend:** React + Vite + Tailwind CSS (*dark mode* dengan aksen hijau).
* **Integrasi Eksternal:**
  * Codeforces Public API (`user.status`, `user.rating`, `problemset.problems` dengan cache lokal TTL 24 jam).
  * Competitive Companion browser extension (HTTP listener lokal terintegrasi di `lifespan` FastAPI).
* **Non-Goals (Tetap Out of Scope):** login/multi-user, Redis/worker eksternal, scraping HTML soal, atau model ML berat.
* **Prinsip Utama:**
  1. *Zero-friction daily use* — navigasi review berbasis keyboard & listener satu klik.
  2. *Day-1 accuracy* — weakness heatmap & recommender langsung hidup sejak *Sync Now* pertama kali karena bersumber dari `cf_submissions`.
  3. *Anti-spoiler by default* — tag soal dan hint bertingkat tertutup saat latihan/review.
  4. *Closed-loop explainability* — setiap rekomendasi soal wajib menyertakan alasan eksplisit.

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

### 3.2 Mesin Diagnosis Kelemahan (Submission-Based Primary) & Heatmap

Sumber utama heatmap kelemahan dan recommender adalah **riwayat `cf_submissions`** agar akurat sejak hari pertama tanpa menunggu ratusan baris `review_logs`.

#### Aturan Pembersihan Data Submission
1. **Cut-off pra-AC (*no post-AC noise*):** untuk setiap soal unik, hitung error (`WA`, `TLE`, `RE`, `MLE`) **hanya sampai `submission_id` dari `OK` pertama**. Submission setelah AC diabaikan.
2. **Normalisasi verdict:**
   * `CHALLENGED` digabung ke bucket `WA`.
   * `IDLENESS_LIMIT_EXCEEDED` digabung ke bucket `TLE`.
   * `COMPILATION_ERROR`, `SKIPPED`, dan `TESTING` dikeluarkan dari skor kelemahan algoritmik.
3. **Mode Toggle Cakupan (`contest_only`):**
   * **Semua (`contest_only=0`):** mencakup `CONTESTANT`, `OUT_OF_COMPETITION`, `VIRTUAL`, dan `PRACTICE` (menunjukkan topik yang masih nyangkut walau sudah dicoba upsolve).
   * **Kontes Saja (`contest_only=1`):** hanya `CONTESTANT`, `OUT_OF_COMPETITION`, dan `VIRTUAL` (menunjukkan performa murni di bawah tekanan waktu).

#### Rumus Skor Kelemahan Berbasis Submission ($W_{\text{sub}} \in [0, 100]$)
Untuk setiap soal unik $p$ dengan jumlah error pra-AC $w_p$ (`WA`), $t_p$ (`TLE`), $r_p$ (`RE`), $m_p$ (`MLE`):

1. **Beban Error per Soal ($e_p \in [0, 1]$):** dibatasi (*cap*) agar spam debugging di satu soal tidak merusak skor seluruh tag:
   $$e_p = \min\!\left(1.0,\; \frac{1.0\,w_p + 1.1\,r_p + 1.2\,t_p + 1.2\,m_p}{5.0}\right)$$
2. **Smoothing Empirical Bayes per Sel `(tag, rating_band)`:**
   * Rating band: `lt_1200`, `1200_1399`, `1400_1599`, `1600_1799`, `1800_1999`, `gte_2000`, `unrated`.
   * Prior global $(U_0, E_0)$ dihitung dari seluruh soal unik yang dicoba (fallback $U_0 = 0.25, E_0 = 0.30$) dengan kekuatan prior $\alpha = 2$:
     $$\hat{U} = \frac{\text{unsolved} + \alpha \cdot U_0}{\text{attempted} + \alpha}, \qquad \hat{E} = \frac{\sum e_p + \alpha \cdot E_0}{\text{attempted} + \alpha}$$
3. **Skor Komposit:**
   $$W_{\text{sub}} = \text{round}\!\left(100 \cdot (0.55 \cdot \hat{U} + 0.45 \cdot \hat{E}),\; 1\right)$$
4. **Flag `confidence`:** `"low"` (`attempted < 3`), `"medium"` (`3–7`), `"high"` (`>= 8`).
5. **Dominant Verdict Badge:** verdict dengan kontribusi bobot terbesar di antara `WA`, `TLE`, `RE`, `MLE` pada sel tersebut.
6. **Integrasi Opsional dengan `review_logs`:** di UI disediakan toggle `Submissions` (default) vs `Submissions + Reviews` (campuran `70%` $W_{\text{sub}}$ + `30%` skor review CP-SM2 bagi sel yang sudah memiliki log review aktif).

#### Query SQLite CTE (`GET /analytics/submission-heatmap`)

```sql
WITH scoped_subs AS (
    SELECT
        s.submission_id,
        s.problem_id,
        s.verdict,
        s.submitted_at
    FROM cf_submissions s
    WHERE (:handle IS NULL OR s.handle = :handle)
      AND (:cutoff_iso IS NULL OR s.submitted_at >= :cutoff_iso)
      AND (
          :contest_only = 0
          OR s.participant_type IN ('CONTESTANT', 'OUT_OF_COMPETITION', 'VIRTUAL')
      )
      AND s.verdict IN (
          'OK',
          'WRONG_ANSWER',
          'CHALLENGED',
          'TIME_LIMIT_EXCEEDED',
          'IDLENESS_LIMIT_EXCEEDED',
          'RUNTIME_ERROR',
          'MEMORY_LIMIT_EXCEEDED'
      )
),
problem_first_ac AS (
    SELECT
        problem_id,
        MIN(CASE WHEN verdict = 'OK' THEN submission_id END) AS first_ac_sub_id
    FROM scoped_subs
    GROUP BY problem_id
),
pre_ac_subs AS (
    SELECT
        s.problem_id,
        s.verdict,
        CASE WHEN f.first_ac_sub_id IS NOT NULL THEN 1 ELSE 0 END AS is_solved
    FROM scoped_subs s
    JOIN problem_first_ac f ON f.problem_id = s.problem_id
    WHERE f.first_ac_sub_id IS NULL
       OR s.submission_id <= f.first_ac_sub_id
),
problem_stats AS (
    SELECT
        problem_id,
        MAX(is_solved) AS is_solved,
        SUM(CASE WHEN verdict IN ('WRONG_ANSWER', 'CHALLENGED') THEN 1 ELSE 0 END) AS wa_cnt,
        SUM(CASE WHEN verdict IN ('TIME_LIMIT_EXCEEDED', 'IDLENESS_LIMIT_EXCEEDED') THEN 1 ELSE 0 END) AS tle_cnt,
        SUM(CASE WHEN verdict = 'RUNTIME_ERROR' THEN 1 ELSE 0 END) AS re_cnt,
        SUM(CASE WHEN verdict = 'MEMORY_LIMIT_EXCEEDED' THEN 1 ELSE 0 END) AS mle_cnt
    FROM pre_ac_subs
    GROUP BY problem_id
),
problem_scored AS (
    SELECT
        ps.*,
        MIN(
            1.0,
            (1.0 * ps.wa_cnt + 1.2 * ps.tle_cnt + 1.1 * ps.re_cnt + 1.2 * ps.mle_cnt) / 5.0
        ) AS err_score,
        CASE
            WHEN p.rating IS NULL THEN 'unrated'
            WHEN p.rating < 1200 THEN 'lt_1200'
            WHEN p.rating < 1400 THEN '1200_1399'
            WHEN p.rating < 1600 THEN '1400_1599'
            WHEN p.rating < 1800 THEN '1600_1799'
            WHEN p.rating < 2000 THEN '1800_1999'
            ELSE 'gte_2000'
        END AS rating_band
    FROM problem_stats ps
    JOIN problems p ON p.id = ps.problem_id
),
global_prior AS (
    SELECT
        COALESCE(AVG(1.0 - is_solved), 0.25) AS u0,
        COALESCE(AVG(err_score), 0.30) AS e0
    FROM problem_scored
),
cell_stats AS (
    SELECT
        pt.tag,
        p.rating_band,
        COUNT(*) AS attempted,
        SUM(p.is_solved) AS solved,
        SUM(1 - p.is_solved) AS unsolved,
        SUM(p.wa_cnt) AS wa_cnt,
        SUM(p.tle_cnt) AS tle_cnt,
        SUM(p.re_cnt) AS re_cnt,
        SUM(p.mle_cnt) AS mle_cnt,
        SUM(p.err_score) AS sum_err
    FROM problem_scored p
    JOIN problem_tags pt ON pt.problem_id = p.problem_id
    GROUP BY pt.tag, p.rating_band
)
SELECT
    c.tag,
    c.rating_band,
    c.solved,
    c.attempted,
    c.unsolved,
    c.wa_cnt,
    c.tle_cnt,
    c.re_cnt,
    c.mle_cnt,
    ROUND(100.0 * c.solved / c.attempted, 1) AS solve_rate_pct,
    ROUND((c.unsolved + 2.0 * g.u0) / (c.attempted + 2.0), 4) AS smoothed_unsolved,
    ROUND((c.sum_err + 2.0 * g.e0) / (c.attempted + 2.0), 4) AS smoothed_error,
    ROUND(
        100.0 * (
            0.55 * ((c.unsolved + 2.0 * g.u0) / (c.attempted + 2.0))
            + 0.45 * ((c.sum_err + 2.0 * g.e0) / (c.attempted + 2.0))
        ),
        1
    ) AS weakness_score,
    CASE
        WHEN c.attempted < 3 THEN 'low'
        WHEN c.attempted < 8 THEN 'medium'
        ELSE 'high'
    END AS confidence
FROM cell_stats c
CROSS JOIN global_prior g
ORDER BY c.tag, c.rating_band;
```

> **Catatan portabilitas PostgreSQL:** ganti `MIN(1.0, ...)` dengan `LEAST(1.0, ...)`.

#### Lapisan Diagnostik Pelengkap
1. **Distribusi `passedTestCount`** pada `WRONG_ANSWER` (test awal vs test tinggi).
2. **Kecepatan Solve** dari `relativeTimeSeconds` khusus `CONTESTANT`, `VIRTUAL`, atau `OUT_OF_COMPETITION`.
3. **Blind Spot & Coverage Gap** terhadap `cf_catalog_problems` di rentang `[R, R+300]`:
   $$G(\text{tag}) = \max\!\left(0,\; 1 - \frac{\text{AC\_count}(\text{tag}, \text{band})}{\text{target\_count}(\text{tag})}\right) \cdot \text{tag\_freq\_weight}(\text{tag})$$

### 3.3 Mesin Rekomendasi Soal (4 Slot Harian) & Explainability

* **Input Utama:** `WeaknessProfile.cell_weakness` menggunakan skor **$W_{\text{sub}}$** (berbasis `solved`, `WA`, `TLE`, `RE`, `MLE`, dan rating soal), sehingga rekomendasi langsung akurat dan mampu menampilkan alasan spesifik seperti: *"Lemah di `dp` `1600–1799`: baru 1/5 solved, dominan WA (12×) & TLE (7×)"*.
* **Filter Keras:** belum AC di `cf_submissions`, belum ada di `upsolve_items` (kecuali slot SR), tidak berstatus `skipped`/`snoozed` aktif, dan berada di rentang rating aktif.
* **Resep 4 Slot Harian:**
  1. **SR & Micro-Upsolve** (1–2 soal): antrean CP-SM2.
  2. **Weakness Attack** (1–2 soal, target `R` s.d. `R + 200`): menyerang sel dengan $W_{\text{sub}}$ tertinggi.
  3. **Speed & Cleanliness Drill** (1 soal, target `R - 200` s.d. `R`, timer 15–25 menit): tag dengan rasio WA/TLE tinggi.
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

## 4. Kontrak Endpoint API Baru (V2 + V3)

| Method & Path | Peran |
|---|---|
| `GET /items/{id}/preview-intervals` | Proyeksi interval CP-SM2 tanpa fuzz untuk skor `0–5` |
| `POST /review-logs/{log_id}/undo` | Undo review terakhir (append-only, isi `reverted_at`) |
| `GET /analytics/submission-heatmap` | Matriks `tag × rating_band` berbasis `solved`, `WA`, `TLE`, `RE`, `MLE` (`contest_only=0\|1`, `window_days`, `mode=submissions\|hybrid`) |
| `GET /analytics/diagnostics` | Pola `passedTestCount`, median waktu solve kontes, & Coverage Gap |
| `POST /catalog/sync` | Fetch & cache `problemset.problems` (TTL 24 jam, batch `executemany`) |
| `POST /recommendations/generate` | Generate resep 4 slot harian berbasis $W_{\text{sub}}$ beserta `reasons_json` |
| `POST /recommendations/{id}/action` | Aksi `accept`, `skip`, `snooze`, atau `reroll` |
| `POST /sessions` & `GET /sessions` | Buat/lihat sesi *Speed Drill* atau *Mini-Mashup* (2–4 soal + timer) |
| `GET /integrations/companion/status` | Status port listener aktif dan waktu tangkapan terakhir |
| `GET /integrations/companion/stream` | SSE stream untuk notifikasi *batch* dari Competitive Companion |
| `GET/POST/PUT/DELETE /notes` | CRUD `concept_notes` dengan pencarian per tag/kategori |

## 5. Arsitektur Navigasi Frontend (5 Tab Dark Mode)

1. **Today:** progress `current_rating -> target_rating`, resep harian 4 slot, streak latihan, tombol *Sync Now* (+ *Sync Catalog*).
2. **Diagnose:**
   * Heatmap `tag × rating_band` (CSS Grid) dengan **toggle Semua vs Kontes Saja**, switcher tampilan (`Weakness Score` | `Solve Rate (%)` | `Total Solved` | `WA` | `TLE` | `RE` | `MLE`), dan badge verdict dominan.
   * Drawer drill-down saat sel diklik: *stacked bar* proporsi `OK / WA / TLE / RE / MLE`, daftar soal di sel itu, dan tombol *"Tambah ke Upsolve"* / *"Cari Rekomendasi"*.
   * Panel pola `passedTestCount`, median waktu solve kontes, dan daftar *Blind Spot*.
3. **Recommend:** rekomendasi soal *explainable*, toggle sembunyikan tag, tombol *Skip/Snooze/Reroll*, dan **Mini-Mashup Generator**.
4. **Review Queue:** kartu CP-SM2 ala Anki dengan `useReviewHotkeys`, hint bertingkat tertutup, preview interval, dan toast Undo.
5. **Notes & Log:** bank `concept_notes` (pencarian teks & tag) serta log evaluasi *virtual contest* / `training_sessions`.

## 6. Rencana Implementasi (Vertical Slices)

Eksekusi satu slice per sesi di Google Antigravity; lakukan `git commit` setelah setiap slice lulus `pytest` dan `npm run build`.

### Slice V2.1 — Keyboard Shortcuts, Preview Interval & Undo
* **DB:** Tambah kolom `prev_*` dan `reverted_at` pada `review_logs`.
* **Backend:** Endpoint `GET /items/{id}/preview-intervals` dan `POST /review-logs/{log_id}/undo`.
* **Frontend:** Hook `useReviewHotkeys.ts`, konfirmasi dua langkah `Shift + H`, preview interval pada tombol `0–5`, toast Undo `8 detik`, dan modal cheat sheet `?`.
* **Verifikasi:** Tes `pytest` untuk undo (state `upsolve_items` kembali persis & log kedua tidak boleh meng-undo log yang sudah di-undo); lakukan review via keyboard tanpa mouse di UI.

### Slice V2.2 — Submission-Based Weakness Heatmap (`tag × rating_band`)
* **Backend:** Endpoint `GET /analytics/submission-heatmap` memakai query SQLite CTE di Bagian 3.2 (cutoff pra-AC, *cap* error `5.0`, Empirical Bayes $\alpha = 2$, toggle `contest_only`, badge verdict dominan).
* **Frontend:** Grid warna Tailwind *dark mode* (border dashed untuk `low confidence`), toggle **Semua vs Kontes Saja**, switcher metrik (`Weakness` | `Solved` | `WA` | `TLE` | `RE` | `MLE`), dan drawer drill-down proporsi verdict.
* **Verifikasi:** Tes `pytest` untuk kasus submission pasca-AC (diabaikan), spam 12 WA (kena *cap* `1.0`), `CHALLENGED → WA`, `IDLENESS_LIMIT_EXCEEDED → TLE`, dan perbedaan hasil `contest_only=0` vs `1`.

### Slice V2.3 — Listener Competitive Companion (Multi-Platform)
* **DB:** Backup DB, aktifkan WAL mode, migrasi rebuild `problems` (multi-platform) dan `upsolve_items` (`source = 'companion'`).
* **Backend:** Parser URL multi-platform, HTTP listener di `lifespan` FastAPI (validasi `Origin` & batas 1 MB), SSE stream `/integrations/companion/stream`, dan `/integrations/companion/status`.
* **Frontend:** Indikator status listener di header + listener SSE untuk auto-refresh dan 1 toast per `batch.id`.
* **Verifikasi:** Tes `pytest` parser CF/Gym/AtCoder/CSES/TLX + penolakan `Origin: https://evil.com`; uji kirim payload batch lokal via `curl`/ekstensi.

### Slice V3.1 — Cache Katalog Codeforces & Diagnostik Pelengkap
* **DB:** Buat `cf_catalog_problems`, `cf_catalog_tags`; tambah `target_rating`, `last_catalog_synced_at`, `relative_time_seconds`, dan `passed_test_count`.
* **Backend:** `POST /catalog/sync` (`problemset.problems`, TTL 24 jam, `executemany`), perluas `POST /sync` untuk menyimpan `relative_time_seconds` & `passed_test_count`, dan endpoint `GET /analytics/diagnostics`.
* **Frontend:** Lengkapi tab **Diagnose** dengan panel pola `passedTestCount`, median waktu solve kontes, dan daftar *Blind Spot*.
* **Verifikasi:** Tes `pytest` filter sentinel `PRACTICE` dan kalkulasi Coverage Gap; pastikan enrichment otomatis mengisi `rating` & `tags` soal CF dari Companion.

### Slice V3.2 — Smart Recommender (4 Slot) & Tab Today
* **DB:** Buat tabel `recommendations`.
* **Backend:** Modul `recommender.py` yang memakai $W_{\text{sub}}$ sebagai `cell_weakness` default (plus `pick_top_diverse`), `POST /recommendations/generate`, dan `POST /recommendations/{id}/action`.
* **Frontend:** Tab **Today** (resep 4 slot harian + progress rating) dan tab **Recommend** (kartu *explainable*, tag tersembunyi default, aksi `accept`/`skip`/`snooze`/`reroll`).
* **Verifikasi:** Tes `pytest` filter keras (tidak menyarankan soal AC/skipped/snoozed) dan keragaman tag; pastikan alasan mencantumkan rincian `solved`, `WA/TLE/RE/MLE`.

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