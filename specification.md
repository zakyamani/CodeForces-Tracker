# Project Specification: Codeforces Upsolving Tracker (MVP)

Dokumen ini adalah spesifikasi teknis lengkap untuk membangun **Codeforces Upsolving Tracker** dengan sistem *spaced repetition* (**CP-SM2**). Dirancang agar ringan dijalankan lokal, minim friksi saat dipakai harian, dan siap dikembangkan ke algoritma yang lebih canggih (seperti FSRS) di masa depan.

## 1. Tech Stack & Arsitektur

* **Backend:** Python + FastAPI + SQLite (portabel ke PostgreSQL/Neon)
* **Frontend:** React + Vite + Tailwind CSS (*dark mode* dengan aksen hijau)
* **Integrasi Eksternal:** Codeforces Public API (`user.status`, `user.rating`)
* **Target Estimasi MVP:** \~2–3 hari kerja

## 2. Fitur MVP & Batasan Ruang Lingkup

### Fitur Inti (MVP)

1. **Incremental Sync Codeforces:**
   * Tarik riwayat submission publik untuk handle target lewat Codeforces API.
   * Saring otomatis soal dari `CONTESTANT`, `OUT_OF_COMPETITION`, atau `VIRTUAL` yang belum punya verdict `OK` sebagai kandidat `to_upsolve`.
   * `PRACTICE` tanpa AC disimpan sebagai sumber opsional (`auto_practice`) agar antrean utama tetap bersih.

2. **Manual Quick-Add via URL:**
   * Tempel tautan soal (`/contest/{id}/problem/{idx}` atau `/problemset/problem/{id}/{idx}`) untuk menambahkan soal latihan di luar kontes.

3. **Post-Mortem & Hint Bertingkat (Anti-Spoiler):**
   * Setiap item menyimpan 1 kategori akar masalah (`root_cause`): `observation`, `edge_case`, `implementation`, `algorithm_gap`, `math_proof`, atau `time_management`.
   * Catatan jebakan/counterexample singkat (`pitfall_note`).
   * Hint bertingkat yang *default*-nya tertutup (collapsed) saat sesi review:
     1. `observation` — arah awal atau pola kecil tanpa membocorkan ide utama.
     2. `key_idea` — struktur data, *state* DP, atau lemma inti.
     3. `complexity` — target kompleksitas atau batasan `long long`/memori.
     4. `solution_outline` — ringkasan solusi penuh (opsi terakhir).

4. **Daily Review Queue dengan Batas Harian:**
   * Menampilkan soal jatuh tempo (`next_due_at <= now`) dengan batas default **3 soal/hari** (`daily_review_cap`).

5. **Dua Mode Review & Skor Kualitas (0–5):**
   * `mental` (\~5–10 menit): Tebak ide kunci, kompleksitas, dan *edge case* tanpa coding penuh.
   * `full_code` (\~20–45 menit): Implementasi ulang hingga AC di Codeforces; dapat terdeteksi otomatis saat sync menemukan verdict `OK` baru.

6. **Filter Ringkas & Dashboard Mini:**
   * Filter berdasarkan status, rentang rating, tag, serta `root_cause` untuk memantau kelemahan dominan.

### Out of Scope (Tunda ke V2)

* Login / multi-user
* Scraping HTML narasi soal dari web Codeforces (cukup simpan metadata + link asli)
* Integrasi Competitive Companion
* Parameter optimizer FSRS

## 3. Skema Database (SQLite, Portabel ke PostgreSQL)

```sql
PRAGMA foreign_keys = ON;

CREATE TABLE sync_state (
    handle              TEXT PRIMARY KEY,
    current_rating      INTEGER,
    last_submission_id  INTEGER NOT NULL DEFAULT 0,
    daily_review_cap    INTEGER NOT NULL DEFAULT 3 CHECK (daily_review_cap BETWEEN 1 AND 20),
    last_synced_at      TEXT
);

CREATE TABLE problems (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    contest_id      INTEGER NOT NULL,
    problem_index   TEXT NOT NULL,
    name            TEXT NOT NULL,
    rating          INTEGER, -- nullable untuk soal unrated / Gym
    url             TEXT NOT NULL,
    UNIQUE (contest_id, problem_index)
);

CREATE TABLE problem_tags (
    problem_id  INTEGER NOT NULL,
    tag         TEXT NOT NULL,
    PRIMARY KEY (problem_id, tag),
    FOREIGN KEY (problem_id) REFERENCES problems(id) ON DELETE CASCADE
);

CREATE TABLE cf_submissions (
    submission_id           INTEGER PRIMARY KEY,
    problem_id              INTEGER NOT NULL,
    handle                  TEXT NOT NULL,
    verdict                 TEXT,
    participant_type        TEXT,
    programming_language    TEXT,
    time_consumed_ms        INTEGER,
    memory_consumed_bytes   INTEGER,
    submitted_at            TEXT NOT NULL, -- ISO-8601 UTC
    FOREIGN KEY (problem_id) REFERENCES problems(id) ON DELETE CASCADE
);

CREATE TABLE upsolve_items (
    id                    INTEGER PRIMARY KEY AUTOINCREMENT,
    problem_id            INTEGER NOT NULL UNIQUE,
    source                TEXT NOT NULL CHECK (source IN ('auto_contest', 'auto_practice', 'manual')),
    status                TEXT NOT NULL DEFAULT 'to_upsolve'
                          CHECK (status IN ('to_upsolve', 'reviewing', 'mastered', 'archived')),
    root_cause            TEXT CHECK (
                          root_cause IS NULL OR root_cause IN (
                              'observation', 'edge_case', 'implementation',
                              'algorithm_gap', 'math_proof', 'time_management'
                          )),
    pitfall_note          TEXT NOT NULL DEFAULT '',
    contest_attempted_at  TEXT,
    first_ac_at           TEXT,

    -- State Spaced Repetition (CP-SM2)
    sr_repetitions        INTEGER NOT NULL DEFAULT 0 CHECK (sr_repetitions >= 0),
    sr_interval_days      REAL NOT NULL DEFAULT 0 CHECK (sr_interval_days >= 0),
    sr_ease_factor        REAL NOT NULL DEFAULT 2.5 CHECK (sr_ease_factor >= 1.3),
    sr_lapses             INTEGER NOT NULL DEFAULT 0 CHECK (sr_lapses >= 0),
    last_reviewed_at      TEXT,
    next_due_at           TEXT,

    priority_boost        INTEGER NOT NULL DEFAULT 0,
    created_at            TEXT NOT NULL,
    updated_at            TEXT NOT NULL,
    FOREIGN KEY (problem_id) REFERENCES problems(id) ON DELETE CASCADE
);

CREATE TABLE problem_hints (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    upsolve_item_id  INTEGER NOT NULL,
    hint_order       INTEGER NOT NULL CHECK (hint_order >= 1),
    hint_type        TEXT NOT NULL CHECK (
                     hint_type IN ('observation', 'key_idea', 'complexity', 'solution_outline')),
    content          TEXT NOT NULL,
    UNIQUE (upsolve_item_id, hint_order),
    FOREIGN KEY (upsolve_item_id) REFERENCES upsolve_items(id) ON DELETE CASCADE
);

CREATE TABLE review_logs (
    id                     INTEGER PRIMARY KEY AUTOINCREMENT,
    upsolve_item_id        INTEGER NOT NULL,
    reviewed_at            TEXT NOT NULL, -- ISO-8601 UTC
    review_mode            TEXT NOT NULL CHECK (review_mode IN ('mental', 'full_code')),
    quality_raw            INTEGER NOT NULL CHECK (quality_raw BETWEEN 0 AND 5),
    quality_eff            INTEGER NOT NULL CHECK (quality_eff BETWEEN 0 AND 5),
    hints_used             INTEGER NOT NULL DEFAULT 0 CHECK (hints_used >= 0),
    used_solution_outline  INTEGER NOT NULL DEFAULT 0 CHECK (used_solution_outline IN (0, 1)),
    solve_minutes          INTEGER CHECK (solve_minutes IS NULL OR solve_minutes >= 0),
    prev_interval_days     REAL NOT NULL,
    new_interval_days      REAL NOT NULL,
    prev_ease_factor       REAL NOT NULL,
    new_ease_factor        REAL NOT NULL,
    notes                  TEXT NOT NULL DEFAULT '',
    FOREIGN KEY (upsolve_item_id) REFERENCES upsolve_items(id) ON DELETE CASCADE
);

CREATE INDEX idx_upsolve_due ON upsolve_items(status, next_due_at);
CREATE INDEX idx_problem_tags_tag ON problem_tags(tag);
CREATE INDEX idx_subs_problem_verdict ON cf_submissions(problem_id, verdict, submitted_at DESC);
CREATE INDEX idx_review_logs_item_time ON review_logs(upsolve_item_id, reviewed_at DESC);
```

> **Catatan migrasi PostgreSQL:** Ganti `INTEGER PRIMARY KEY AUTOINCREMENT` dengan `BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY`, `TEXT` (waktu) ke `TIMESTAMPTZ`, dan `used_solution_outline` ke `BOOLEAN`.

## 4. Algoritma Spaced Repetition: CP-SM2

Modifikasi dari SM-2 agar cocok untuk soal pemrograman kompetitif:

1. **Skor Kualitas Mentah (`q_raw` 0–5):**
   * `0`–`1`: Blank atau baru sadar setelah membuka ringkasan solusi.
   * `2`: Buntu di observasi inti / gagal kasus utama.
   * `3`: Menemukan arah utama, tetapi butuh 1 hint atau tergelincir *edge case*.
   * `4`: Lancar tanpa hint dengan sedikit keraguan / minor debug.
   * `5`: Paham bersih tanpa hint, termasuk kompleksitas dan jebakan.

2. **Penalti Hint Otomatis (`q_eff`):**
   * `used_solution_outline == True` $\rightarrow q_{\text{eff}} = \min(q_{\text{raw}}, 1)$
   * `hints_used >= 2` $\rightarrow q_{\text{eff}} = \min(q_{\text{raw}}, 2)$
   * `hints_used == 1` $\rightarrow q_{\text{eff}} = \min(q_{\text{raw}}, 3)$

3. **Update Ease Factor (`EF`) & Interval (`I`):**
   $$
   EF' = \max\!\left(1.3,\; EF + \bigl(0.1 - (5 - q_{\text{eff}})\cdot(0.08 + (5 - q_{\text{eff}})\cdot 0.02)\bigr)\right)
   $$

   * **Lapse ($q_{\text{eff}} < 3$):** `repetitions = 0`, `lapses += 1`, interval `1` hari ($q_{\text{eff}} \le 1$) atau `2` hari ($q_{\text{eff}} = 2$).
   * **Lulus ($q_{\text{eff}} \ge 3$):**
     * `repetitions == 0`: base `3` hari untuk masalah konsep (`observation`, `algorithm_gap`, `math_proof`, atau kosong), atau `5` hari untuk ketelitian (`implementation`, `edge_case`). Tambah `+1` hari jika $q_{\text{eff}} = 5$ dan `lapses == 0`.
     * `repetitions == 1`: `7` hari ($q_{\text{eff}} \ge 4$) atau `6` hari ($q_{\text{eff}} = 3$).
     * `repetitions >= 2`: $I' = I \cdot EF' \cdot m_{\text{mode}}$ (`0.85` untuk `mental`, `1.15` untuk `full_code`).
   * **Cap & Fuzzing:** Maksimal `180` hari; tambahkan fuzz acak `±10%` jika interval `>= 7` hari.

4. **Prioritas Antrean Saat Overdue:**
   $$
   \text{Priority} = 2 \cdot \text{overdue\_days} + 1.5 \cdot \text{lapses} + \text{difficulty\_fit} + \text{priority\_boost}
   $$
   (`difficulty_fit = +2` jika rating soal berada di rentang `current_rating` s.d. `current_rating + 300`).

5. **Promosi `mastered`:** Disarankan otomatis jika `sr_repetitions >= 4`, `sr_interval_days >= 45`, dan sesi terakhir berupa `full_code` dengan $q_{\text{eff}} \ge 4$.

### Referensi Implementasi Python (`sr.py`)

```python
from dataclasses import dataclass
from datetime import datetime, timedelta
import random
from typing import Literal

ReviewMode = Literal["mental", "full_code"]

@dataclass
class SRState:
    repetitions: int = 0
    interval_days: float = 0.0
    ease_factor: float = 2.5
    lapses: int = 0

@dataclass
class SRResult:
    state: SRState
    quality_eff: int
    next_due_at: datetime
    suggest_mastered: bool

def apply_hint_penalty(
    quality_raw: int, hints_used: int, used_solution_outline: bool
) -> int:
    q = quality_raw
    if used_solution_outline:
        q = min(q, 1)
    elif hints_used >= 2:
        q = min(q, 2)
    elif hints_used == 1:
        q = min(q, 3)
    return q

def compute_next_review(
    state: SRState,
    quality_raw: int,
    review_mode: ReviewMode,
    root_cause: str | None,
    hints_used: int = 0,
    used_solution_outline: bool = False,
    now: datetime | None = None,
    use_fuzz: bool = True,
    max_interval_days: int = 180,
) -> SRResult:
    now = now or datetime.utcnow()
    q_eff = apply_hint_penalty(quality_raw, hints_used, used_solution_outline)

    delta = 0.1 - (5 - q_eff) * (0.08 + (5 - q_eff) * 0.02)
    new_ef = max(1.3, round(state.ease_factor + delta, 4))

    if q_eff < 3:
        new_reps = 0
        new_lapses = state.lapses + 1
        new_interval = 1.0 if q_eff <= 1 else 2.0
    else:
        new_lapses = state.lapses
        if state.repetitions == 0:
            base = 5 if root_cause in {"implementation", "edge_case"} else 3
            if q_eff == 5 and state.lapses == 0:
                base += 1
            new_interval = float(base)
        elif state.repetitions == 1:
            new_interval = 7.0 if q_eff >= 4 else 6.0
        else:
            mode_mult = 1.15 if review_mode == "full_code" else 0.85
            new_interval = max(1.0, state.interval_days * new_ef * mode_mult)
        new_reps = state.repetitions + 1

    if use_fuzz and new_interval >= 7:
        new_interval *= random.uniform(0.9, 1.1)

    new_interval = float(min(max_interval_days, max(1, round(new_interval))))
    new_state = SRState(
        repetitions=new_reps,
        interval_days=new_interval,
        ease_factor=new_ef,
        lapses=new_lapses,
    )
    suggest_mastered = (
        new_reps >= 4
        and new_interval >= 45
        and review_mode == "full_code"
        and q_eff >= 4
    )
    return SRResult(
        state=new_state,
        quality_eff=q_eff,
        next_due_at=now + timedelta(days=new_interval),
        suggest_mastered=suggest_mastered,
    )
```

## 5. Integrasi Codeforces API & Edge Cases

* **Endpoint:**
  * `https://codeforces.com/api/user.status?handle={handle}&from=1&count=100`
  * `https://codeforces.com/api/user.rating?handle={handle}`
* **Rate limit:** Maksimal 1 request per 2 detik; gunakan tombol *Sync Now* manual + cooldown di backend. Pagination berhenti saat `submission["id"] <= last_submission_id`.
* **Filter `participantType`:** Prioritaskan `CONTESTANT`, `OUT_OF_COMPETITION`, `VIRTUAL` untuk `auto_contest`; pisahkan `PRACTICE` sebagai `auto_practice`. Abaikan `MANAGER` dan `SPECTATOR`.
* **Unrated problems:** `problem.rating` bisa bernilai `None`; simpan `NULL` dan perbarui pada sync berikutnya bila sudah tersedia.
* **Auto-detect AC ulang:** Saat menemukan verdict `OK` baru untuk soal `to_upsolve`/`reviewing`, isi `first_ac_at` dan tampilkan prompt untuk mencatat sesi review `full_code`.

## 6. Rencana Implementasi (Vertical Slices)

Setiap slice menembus seluruh lapisan (Database $\rightarrow$ Backend API $\rightarrow$ Frontend UI) sehingga di akhir tiap slice aplikasi selalu dalam kondisi **jalan, bisa dites langsung, dan siap di-*commit*** ke Git.

### Slice 1 — Tambah & Lihat Soal Manual
**Tujuan:** Aplikasi sudah bisa dipakai untuk mencatat soal lewat URL Codeforces dan melihat daftarnya di browser.

* **Database:**
  * Setup SQLite (`PRAGMA foreign_keys = ON`) dengan tabel `problems` dan `upsolve_items`.
* **Backend (FastAPI):**
  * `GET /health` untuk cek koneksi DB.
  * `POST /items` — parsing URL soal Codeforces (`/contest/{id}/problem/{idx}` atau `/problemset/problem/{id}/{idx}`), simpan ke `problems` + `upsolve_items` (`source = 'manual'`, `status = 'to_upsolve'`).
  * `GET /items` — daftar soal tersimpan (diurutkan terbaru dulu).
* **Frontend (React + Vite + Tailwind):**
  * Layout dasar *dark mode* aksen hijau.
  * Form *Quick-Add* (input URL, nama soal opsional, rating opsional, dropdown `root_cause`, dan `pitfall_note`).
  * Daftar soal sederhana yang menampilkan badge status, rating, dan tautan eksternal ke soal.
* **Verifikasi Slice 1:**
  * Tambah 1 soal dari UI $\rightarrow$ muncul di daftar $\rightarrow$ refresh browser $\rightarrow$ data tetap tersimpan di SQLite.
  * Tes backend (`pytest`) untuk validasi URL salah dan pencegahan duplikat `(contest_id, problem_index)`.

### Slice 2 — Auto-Sync dari Codeforces API
**Tujuan:** Mengisi antrean `to_upsolve` secara otomatis dari riwayat submission Codeforces tanpa input manual satu per satu.

* **Database:**
  * Tambah tabel `sync_state`, `cf_submissions`, dan `problem_tags`.
* **Backend (FastAPI):**
  * `POST /sync` — memanggil `user.status` & `user.rating` secara *incremental* (berhenti di `submission_id <= last_submission_id`).
  * Pisahkan `CONTESTANT` / `OUT_OF_COMPETITION` / `VIRTUAL` sebagai `auto_contest` dan `PRACTICE` sebagai `auto_practice`. Abaikan `MANAGER`/`SPECTATOR`.
  * Perbarui `rating` jika sebelumnya `NULL`.
  * Jika ditemukan verdict `OK` baru untuk soal `to_upsolve`/`reviewing`, isi `first_ac_at`.
  * Terapkan cooldown singkat agar aman terhadap rate limit Codeforces (1 req / 2 detik).
* **Frontend (React):**
  * Input handle Codeforces & tombol **Sync Now** di header, lengkap dengan indikator loading dan timestamp `last_synced_at`.
  * Badge khusus pada kartu soal jika `first_ac_at` baru terisi (*"Baru saja AC — siap dicatat sebagai review"*).
* **Verifikasi Slice 2:**
  * Unit test `pytest` dengan *mock response* Codeforces API (menguji `rating = None`, duplikat submission, dan deteksi AC ulang).
  * Klik *Sync Now* di UI $\rightarrow$ soal kontes yang belum AC otomatis masuk ke daftar.

### Slice 3 — Sesi Review, Hint Bertingkat & CP-SM2
**Tujuan:** Fitur inti *spaced repetition* berjalan penuh dari penyimpanan hint hingga penjadwalan ulang otomatis.

* **Database:**
  * Tambah tabel `problem_hints` dan `review_logs`.
* **Backend (FastAPI):**
  * Modul `sr.py` (CP-SM2) sesuai referensi di Bagian 4.
  * CRUD hint bertingkat: `GET /items/{id}/hints`, `POST /items/{id}/hints`, `DELETE /hints/{hint_id}`.
  * `GET /queue` — mengembalikan soal jatuh tempo (`next_due_at <= now`) yang diurutkan memakai rumus *Priority* dan dibatasi `daily_review_cap` (default `3`).
  * `POST /items/{id}/review` — hitung `q_eff` & `next_due_at`, update `upsolve_items`, simpan histori *append-only* ke `review_logs`, serta kembalikan `suggest_mastered` bila memenuhi syarat.
* **Frontend (React):**
  * Tab/halaman **Daily Queue** (menampilkan sisa kuota harian, misal `2 / 3 soal`).
  * Kartu review dengan **hint bertingkat tertutup (collapsed)** yang dibuka satu per satu sambil menghitung `hints_used` dan `used_solution_outline` otomatis.
  * Pilihan mode (`mental` / `full_code`), tombol skor kualitas `0–5`, input `solve_minutes` opsional, dan catatan review singkat.
  * Form kecil untuk menambah/mengedit hint pada setiap soal.
* **Verifikasi Slice 3:**
  * Unit test `pytest` untuk `sr.py` (penalti 1 hint, 2 hint, `solution_outline`, *lapse*, base interval berdasarkan `root_cause`, dan `suggest_mastered`).
  * Lakukan 1 sesi review dari UI $\rightarrow$ soal keluar dari antrean hari ini, `next_due_at` bergeser, dan 1 baris baru tercatat di `review_logs`.

### Slice 4 — Filter & Ringkasan Kelemahan
**Tujuan:** Memudahkan evaluasi pola kesalahan dan memilih soal latihan di luar antrean harian.

* **Backend (FastAPI):**
  * Perluas `GET /items` dengan query filter: `status`, `source`, `root_cause`, `tag`, `min_rating`, dan `max_rating`.
  * `GET /analytics/summary` — agregasi jumlah soal per `root_cause`, jumlah soal belum selesai per `tag`, dan total review 7 hari terakhir dari `review_logs`.
* **Frontend (React):**
  * Filter bar ringkas di halaman daftar soal.
  * Panel ringkasan mini di dashboard: distribusi `root_cause` dan top tag yang paling sering gagal (*upsolve* tertumpuk / *lapses* tinggi).
* **Verifikasi Slice 4:**
  * Kombinasikan filter tag + `root_cause` + rentang rating di UI dan pastikan hasil sesuai data di SQLite.
  * Pastikan `npm run build` dan seluruh `pytest` lulus tanpa error.