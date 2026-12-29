from __future__ import annotations

import asyncio
import json
import sqlite3
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone

from fastapi import Depends, FastAPI, HTTPException, Query, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

from .catalog import compute_diagnostics, sync_catalog
from .cf_sync import (
    CodeforcesClient,
    SyncError,
    backfill_submission_diagnostics,
    get_upcoming_contests,
    sync_handle,
)
from .companion import CompanionEventHub, CompanionListenerManager
from .db import get_connection, init_db
from .rating_predictor import list_recent_contests, predict_contest_rating
from .recommender import (
    act_on_recommendation,
    generate_daily_recommendations,
    list_recommendations,
)
from .schemas import (
    AnalyticsSummaryResponse,
    CatalogSyncResponse,
    CompanionStatusResponse,
    ConceptNoteResponse,
    CreateHintRequest,
    CreateItemRequest,
    CreateNoteRequest,
    CreateReviewRequest,
    CreateSessionRequest,
    DailyQueueResponse,
    DiagnosticsResponse,
    HealthResponse,
    HeatmapCell,
    HeatmapCellDetailResponse,
    HeatmapMode,
    HintResponse,
    IntervalPreviewEntry,
    IntervalPreviewResponse,
    ItemSource,
    ItemStatus,
    NoteCategory,
    QueueItemResponse,
    RatingBand,
    RatingPredictionResponse,
    RecentContestResponse,
    RecommendationActionRequest,
    RecommendationActionResponse,
    RecommendationListResponse,
    ReviewMode,
    ReviewResponse,
    RootCause,
    RootCauseStat,
    SessionProblemRef,
    SettingsResponse,
    StatusCounts,
    SubmissionHeatmapCell,
    SubmissionHeatmapCellDetailResponse,
    SubmissionHeatmapProblem,
    SubmissionHeatmapResponse,
    SyncRequest,
    SyncResponse,
    SyncStateResponse,
    TagWeaknessSummary,
    TrainingSessionResponse,
    UndoReviewResponse,
    UpcomingContestsResponse,
    UpdateHintRequest,
    UpdateItemRequest,
    UpdateNoteRequest,
    UpdateSessionRequest,
    UpdateSettingsRequest,
    UpdateStatusRequest,
    UpsolveItemResponse,
    WeaknessHeatmapResponse,
    WeakTagStat,
)
from .sr import SRState, compute_next_review, compute_queue_priority
from .url_parser import parse_codeforces_problem_url

ITEM_SELECT_SQL = """
    SELECT
        u.id,
        u.problem_id,
        p.platform,
        p.external_id,
        p.contest_id,
        p.problem_index,
        p.name,
        p.rating,
        p.group_name,
        p.time_limit_ms,
        p.memory_limit_mb,
        p.url,
        u.source,
        u.status,
        u.root_cause,
        u.pitfall_note,
        u.contest_attempted_at,
        u.first_ac_at,
        u.sr_repetitions,
        u.sr_interval_days,
        u.sr_ease_factor,
        u.sr_lapses,
        u.last_reviewed_at,
        u.next_due_at,
        u.priority_boost,
        u.created_at,
        u.updated_at
    FROM upsolve_items u
    JOIN problems p ON p.id = u.problem_id
"""


def _utc_now() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


def _format_iso_utc(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _utc_now_iso() -> str:
    return _format_iso_utc(_utc_now())


def _parse_iso_utc(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(timezone.utc)


def _fetch_tags_map(conn: sqlite3.Connection, problem_ids: list[int]) -> dict[int, list[str]]:
    if not problem_ids:
        return {}
    placeholders = ",".join("?" for _ in problem_ids)
    rows = conn.execute(
        f"""
        SELECT problem_id, tag
        FROM problem_tags
        WHERE problem_id IN ({placeholders})
        ORDER BY tag ASC
        """,
        problem_ids,
    ).fetchall()
    tags_map: dict[int, list[str]] = {pid: [] for pid in problem_ids}
    for row in rows:
        tags_map[row["problem_id"]].append(row["tag"])
    return tags_map


def _fetch_hints_map(
    conn: sqlite3.Connection, item_ids: list[int]
) -> dict[int, list[HintResponse]]:
    if not item_ids:
        return {}
    placeholders = ",".join("?" for _ in item_ids)
    rows = conn.execute(
        f"""
        SELECT id, upsolve_item_id, hint_order, hint_type, content
        FROM problem_hints
        WHERE upsolve_item_id IN ({placeholders})
        ORDER BY hint_order ASC, id ASC
        """,
        item_ids,
    ).fetchall()
    hints_map: dict[int, list[HintResponse]] = {iid: [] for iid in item_ids}
    for row in rows:
        hints_map[row["upsolve_item_id"]].append(
            HintResponse(
                id=row["id"],
                upsolve_item_id=row["upsolve_item_id"],
                hint_order=row["hint_order"],
                hint_type=row["hint_type"],
                content=row["content"],
            )
        )
    return hints_map


def _format_problem_code(
    platform: str,
    contest_id: int | None,
    problem_index: str | None,
    external_id: str | None,
) -> str:
    if platform in ("codeforces", "codeforces_gym") and contest_id is not None and problem_index:
        return f"{contest_id}{problem_index}"
    if platform == "cses" and problem_index:
        return f"CSES-{problem_index}"
    if platform == "atcoder" and external_id:
        parts = external_id.split(":")
        return parts[-1].upper() if len(parts) >= 3 else external_id.upper()
    if platform == "tlx" and problem_index:
        return problem_index.upper()
    if external_id:
        return external_id.upper()[:16]
    return "EXT"


def _row_to_item(row: sqlite3.Row, tags: list[str] | None = None) -> UpsolveItemResponse:
    platform = row["platform"]
    external_id = row["external_id"]
    contest_id = row["contest_id"]
    problem_index = row["problem_index"]
    return UpsolveItemResponse(
        id=row["id"],
        problem_id=row["problem_id"],
        platform=platform,
        external_id=external_id,
        contest_id=contest_id,
        problem_index=problem_index,
        code=_format_problem_code(platform, contest_id, problem_index, external_id),
        name=row["name"],
        rating=row["rating"],
        group_name=row["group_name"],
        time_limit_ms=row["time_limit_ms"],
        memory_limit_mb=row["memory_limit_mb"],
        url=row["url"],
        source=row["source"],
        status=row["status"],
        root_cause=row["root_cause"],
        pitfall_note=row["pitfall_note"],
        contest_attempted_at=row["contest_attempted_at"],
        first_ac_at=row["first_ac_at"],
        tags=tags or [],
        sr_repetitions=row["sr_repetitions"],
        sr_interval_days=row["sr_interval_days"],
        sr_ease_factor=row["sr_ease_factor"],
        sr_lapses=row["sr_lapses"],
        last_reviewed_at=row["last_reviewed_at"],
        next_due_at=row["next_due_at"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


companion_hub = CompanionEventHub()
companion_listener = CompanionListenerManager(get_connection, companion_hub)


def get_cf_client() -> CodeforcesClient:
    return CodeforcesClient()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    companion_listener.start()
    try:
        yield
    finally:
        companion_listener.stop()


app = FastAPI(
    title="Codeforces Upsolving Tracker API",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health", response_model=HealthResponse)
def health_check() -> HealthResponse:
    conn = get_connection()
    try:
        conn.execute("SELECT 1").fetchone()
        return HealthResponse(status="ok", database="ok")
    except sqlite3.Error as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Database error: {exc}",
        ) from exc
    finally:
        conn.close()


@app.post("/items", response_model=UpsolveItemResponse, status_code=status.HTTP_201_CREATED)
def create_item(payload: CreateItemRequest) -> UpsolveItemResponse:
    try:
        parsed = parse_codeforces_problem_url(payload.url)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc

    problem_code = f"{parsed.contest_id}{parsed.problem_index}"
    problem_name = payload.name or f"Problem {problem_code}"
    now_iso = _utc_now_iso()

    conn = get_connection()
    try:
        external_id = f"cf:{parsed.contest_id}:{parsed.problem_index}"
        existing_problem = conn.execute(
            "SELECT id, name, rating FROM problems WHERE platform = 'codeforces' AND (external_id = ? OR (contest_id = ? AND problem_index = ?))",
            (external_id, parsed.contest_id, parsed.problem_index),
        ).fetchone()
        if existing_problem is not None:
            problem_id = int(existing_problem["id"])
            existing_item = conn.execute(
                "SELECT id FROM upsolve_items WHERE problem_id = ?",
                (problem_id,),
            ).fetchone()
            if existing_item is not None:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Problem {problem_code} is already in your list.",
                )
            if payload.name and existing_problem["name"] == f"Problem {problem_code}":
                conn.execute("UPDATE problems SET name = ? WHERE id = ?", (payload.name, problem_id))
            if payload.rating is not None and existing_problem["rating"] is None:
                conn.execute(
                    "UPDATE problems SET rating = ? WHERE id = ?",
                    (payload.rating, problem_id),
                )
        else:
            cursor = conn.execute(
                """
                INSERT INTO problems (platform, external_id, contest_id, problem_index, name, rating, url)
                VALUES ('codeforces', ?, ?, ?, ?, ?, ?)
                """,
                (
                    external_id,
                    parsed.contest_id,
                    parsed.problem_index,
                    problem_name,
                    payload.rating,
                    parsed.canonical_url,
                ),
            )
            problem_id = int(cursor.lastrowid)

        item_cursor = conn.execute(
            """
            INSERT INTO upsolve_items (
                problem_id,
                source,
                status,
                root_cause,
                pitfall_note,
                created_at,
                updated_at
            )
            VALUES (?, 'manual', 'to_upsolve', ?, ?, ?, ?)
            """,
            (
                problem_id,
                payload.root_cause,
                payload.pitfall_note,
                now_iso,
                now_iso,
            ),
        )
        item_id = item_cursor.lastrowid
        conn.commit()

        row = conn.execute(f"{ITEM_SELECT_SQL} WHERE u.id = ?", (item_id,)).fetchone()
        tags_map = _fetch_tags_map(conn, [int(row["problem_id"])])
        return _row_to_item(row, tags_map.get(int(row["problem_id"]), []))
    except sqlite3.IntegrityError as exc:
        conn.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Problem {problem_code} is already in your list.",
        ) from exc
    finally:
        conn.close()


@app.get("/items", response_model=list[UpsolveItemResponse])
def list_items(
    item_status: ItemStatus | None = Query(default=None, alias="status"),
    source: ItemSource | None = Query(default=None),
    root_cause: RootCause | None = Query(default=None),
    tag: str | None = Query(default=None),
    min_rating: int | None = Query(default=None, ge=0, le=4000),
    max_rating: int | None = Query(default=None, ge=0, le=4000),
) -> list[UpsolveItemResponse]:
    if min_rating is not None and max_rating is not None and min_rating > max_rating:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="min_rating cannot be greater than max_rating.",
        )

    conditions: list[str] = []
    params: list[object] = []

    if item_status is not None:
        conditions.append("u.status = ?")
        params.append(item_status)
    if source is not None:
        conditions.append("u.source = ?")
        params.append(source)
    if root_cause is not None:
        conditions.append("u.root_cause = ?")
        params.append(root_cause)
    if tag is not None and tag.strip():
        conditions.append(
            """
            EXISTS (
                SELECT 1
                FROM problem_tags pt
                WHERE pt.problem_id = p.id
                  AND LOWER(pt.tag) = LOWER(?)
            )
            """
        )
        params.append(tag.strip())
    if min_rating is not None:
        conditions.append("p.rating IS NOT NULL AND p.rating >= ?")
        params.append(min_rating)
    if max_rating is not None:
        conditions.append("p.rating IS NOT NULL AND p.rating <= ?")
        params.append(max_rating)

    where_clause = f"WHERE {' AND '.join(conditions)}" if conditions else ""

    conn = get_connection()
    try:
        rows = conn.execute(
            f"{ITEM_SELECT_SQL} {where_clause} ORDER BY u.created_at DESC, u.id DESC",
            params,
        ).fetchall()
        problem_ids = [int(row["problem_id"]) for row in rows]
        tags_map = _fetch_tags_map(conn, problem_ids)
        return [_row_to_item(row, tags_map.get(int(row["problem_id"]), [])) for row in rows]
    finally:
        conn.close()


@app.get("/analytics/summary", response_model=AnalyticsSummaryResponse)
def get_analytics_summary() -> AnalyticsSummaryResponse:
    now = _utc_now()
    seven_days_ago_iso = _format_iso_utc(now - timedelta(days=7))

    conn = get_connection()
    try:
        status_rows = conn.execute(
            "SELECT status, COUNT(*) AS cnt FROM upsolve_items GROUP BY status"
        ).fetchall()
        counts_map = {"to_upsolve": 0, "reviewing": 0, "mastered": 0, "archived": 0}
        for row in status_rows:
            if row["status"] in counts_map:
                counts_map[row["status"]] = int(row["cnt"])
        total_items = sum(counts_map.values())

        rc_rows = conn.execute(
            """
            SELECT root_cause, COUNT(*) AS cnt
            FROM upsolve_items
            GROUP BY root_cause
            ORDER BY cnt DESC, root_cause ASC
            """
        ).fetchall()
        root_cause_counts = [
            RootCauseStat(root_cause=row["root_cause"], count=int(row["cnt"]))
            for row in rc_rows
        ]

        weak_tag_rows = conn.execute(
            """
            SELECT
                pt.tag AS tag,
                COUNT(DISTINCT u.id) AS unresolved_count,
                COALESCE(SUM(u.sr_lapses), 0) AS total_lapses
            FROM upsolve_items u
            JOIN problem_tags pt ON pt.problem_id = u.problem_id
            WHERE u.status IN ('to_upsolve', 'reviewing')
            GROUP BY pt.tag
            ORDER BY unresolved_count DESC, total_lapses DESC, pt.tag ASC
            LIMIT 8
            """
        ).fetchall()
        top_weak_tags = [
            WeakTagStat(
                tag=row["tag"],
                unresolved_count=int(row["unresolved_count"]),
                total_lapses=int(row["total_lapses"]),
            )
            for row in weak_tag_rows
        ]

        reviews_row = conn.execute(
            "SELECT COUNT(*) AS cnt FROM review_logs WHERE reviewed_at >= ? AND reverted_at IS NULL",
            (seven_days_ago_iso,),
        ).fetchone()
        reviews_last_7_days = int(reviews_row["cnt"])

        tag_rows = conn.execute(
            """
            SELECT DISTINCT pt.tag AS tag
            FROM problem_tags pt
            JOIN upsolve_items u ON u.problem_id = pt.problem_id
            ORDER BY pt.tag ASC
            """
        ).fetchall()
        available_tags = [str(row["tag"]) for row in tag_rows]

        return AnalyticsSummaryResponse(
            total_items=total_items,
            reviews_last_7_days=reviews_last_7_days,
            status_counts=StatusCounts(**counts_map),
            root_cause_counts=root_cause_counts,
            top_weak_tags=top_weak_tags,
            available_tags=available_tags,
        )
    finally:
        conn.close()


RATING_BAND_ORDER: list[RatingBand] = [
    "lt_1200",
    "1200_1399",
    "1400_1599",
    "1600_1799",
    "1800_1999",
    "gte_2000",
    "unrated",
]
BAYES_ALPHA = 3.0
FALLBACK_PRIOR_LAPSE = 0.25
FALLBACK_PRIOR_DEFICIT = 0.35

SUB_BAYES_ALPHA = 2.0
SUB_FALLBACK_UNSOLVED = 0.25
SUB_FALLBACK_ERROR = 0.30

RATING_BAND_CASE_SQL = """
    CASE
        WHEN p.rating IS NULL THEN 'unrated'
        WHEN p.rating < 1200 THEN 'lt_1200'
        WHEN p.rating < 1400 THEN '1200_1399'
        WHEN p.rating < 1600 THEN '1400_1599'
        WHEN p.rating < 1800 THEN '1600_1799'
        WHEN p.rating < 2000 THEN '1800_1999'
        ELSE 'gte_2000'
    END
"""


def _dominant_verdict(wa_cnt: int, tle_cnt: int, re_cnt: int, mle_cnt: int) -> str | None:
    weighted = [
        ("WA", 1.0 * wa_cnt),
        ("TLE", 1.2 * tle_cnt),
        ("RE", 1.1 * re_cnt),
        ("MLE", 1.2 * mle_cnt),
    ]
    best_label, best_val = max(weighted, key=lambda pair: pair[1])
    return best_label if best_val > 0 else None


@app.get("/analytics/submission-heatmap", response_model=SubmissionHeatmapResponse)
def get_submission_heatmap(
    handle: str | None = Query(default=None),
    contest_only: int = Query(default=0, ge=0, le=1),
    window_days: int | None = Query(default=None, ge=1, le=365),
    mode: HeatmapMode = Query(default="submissions"),
) -> SubmissionHeatmapResponse:
    cutoff_iso: str | None = None
    if window_days is not None:
        cutoff_iso = _format_iso_utc(_utc_now() - timedelta(days=window_days))

    clean_handle = handle.strip() if handle and handle.strip() else None

    conn = get_connection()
    try:
        cte_sql = f"""
            WITH scoped_subs AS (
                SELECT
                    s.submission_id,
                    s.problem_id,
                    s.verdict,
                    s.submitted_at
                FROM cf_submissions s
                WHERE (? IS NULL OR LOWER(s.handle) = LOWER(?))
                  AND (? IS NULL OR s.submitted_at >= ?)
                  AND (
                      ? = 0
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
                    {RATING_BAND_CASE_SQL} AS rating_band
                FROM problem_stats ps
                JOIN problems p ON p.id = ps.problem_id
            ),
            global_prior AS (
                SELECT
                    COUNT(DISTINCT problem_id) AS total_attempted_unique,
                    COALESCE(SUM(is_solved), 0) AS total_solved_unique,
                    COALESCE(AVG(1.0 - is_solved), ?) AS u0,
                    COALESCE(AVG(err_score), ?) AS e0
                FROM problem_scored
            ),
            cell_stats AS (
                SELECT
                    pt.tag,
                    p.rating_band,
                    COUNT(DISTINCT p.problem_id) AS attempted,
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
                ROUND((c.unsolved + ? * g.u0) / (c.attempted + ?), 4) AS smoothed_unsolved,
                ROUND((c.sum_err + ? * g.e0) / (c.attempted + ?), 4) AS smoothed_error,
                ROUND(
                    100.0 * (
                        0.55 * ((c.unsolved + ? * g.u0) / (c.attempted + ?))
                        + 0.45 * ((c.sum_err + ? * g.e0) / (c.attempted + ?))
                    ),
                    1
                ) AS weakness_score,
                CASE
                    WHEN c.attempted < 3 THEN 'low'
                    WHEN c.attempted < 8 THEN 'medium'
                    ELSE 'high'
                END AS confidence,
                g.u0 AS prior_u0,
                g.e0 AS prior_e0,
                g.total_attempted_unique,
                g.total_solved_unique
            FROM cell_stats c
            CROSS JOIN global_prior g
            ORDER BY c.tag, c.rating_band
        """
        params = (
            clean_handle,
            clean_handle,
            cutoff_iso,
            cutoff_iso,
            contest_only,
            SUB_FALLBACK_UNSOLVED,
            SUB_FALLBACK_ERROR,
            SUB_BAYES_ALPHA,
            SUB_BAYES_ALPHA,
            SUB_BAYES_ALPHA,
            SUB_BAYES_ALPHA,
            SUB_BAYES_ALPHA,
            SUB_BAYES_ALPHA,
            SUB_BAYES_ALPHA,
            SUB_BAYES_ALPHA,
        )
        rows = conn.execute(cte_sql, params).fetchall()

        # Optional hybrid blend (70% W_sub + 30% CP-SM2 review weakness) when mode == "hybrid"
        review_scores_map: dict[tuple[str, str], float] = {}
        if mode == "hybrid":
            review_heatmap = get_weakness_heatmap(window_days=window_days)
            for r_cell in review_heatmap.cells:
                if r_cell.review_count > 0:
                    review_scores_map[(r_cell.tag, r_cell.rating_band)] = r_cell.weakness_score

        if rows:
            prior_u0 = float(rows[0]["prior_u0"])
            prior_e0 = float(rows[0]["prior_e0"])
            total_attempted_unique = int(rows[0]["total_attempted_unique"])
            total_solved_unique = int(rows[0]["total_solved_unique"])
        else:
            prior_u0 = SUB_FALLBACK_UNSOLVED
            prior_e0 = SUB_FALLBACK_ERROR
            total_attempted_unique = 0
            total_solved_unique = 0

        cells: list[SubmissionHeatmapCell] = []

        for row in rows:
            tag = str(row["tag"])
            band = str(row["rating_band"])
            wa_cnt = int(row["wa_cnt"])
            tle_cnt = int(row["tle_cnt"])
            re_cnt = int(row["re_cnt"])
            mle_cnt = int(row["mle_cnt"])
            sub_score = float(row["weakness_score"])

            if mode == "hybrid" and (tag, band) in review_scores_map:
                effective_score = round(0.70 * sub_score + 0.30 * review_scores_map[(tag, band)], 1)
            else:
                effective_score = sub_score

            attempted = int(row["attempted"])
            cells.append(
                SubmissionHeatmapCell(
                    tag=tag,
                    rating_band=band,  # type: ignore[arg-type]
                    solved=int(row["solved"]),
                    attempted=attempted,
                    unsolved=int(row["unsolved"]),
                    wa_cnt=wa_cnt,
                    tle_cnt=tle_cnt,
                    re_cnt=re_cnt,
                    mle_cnt=mle_cnt,
                    solve_rate_pct=float(row["solve_rate_pct"]),
                    smoothed_unsolved=float(row["smoothed_unsolved"]),
                    smoothed_error=float(row["smoothed_error"]),
                    weakness_score=effective_score,
                    submission_weakness_score=sub_score,
                    relative_weakness=50.0,
                    dominant_verdict=_dominant_verdict(wa_cnt, tle_cnt, re_cnt, mle_cnt),  # type: ignore[arg-type]
                    confidence=str(row["confidence"]),  # type: ignore[arg-type]
                )
            )

        # Compute rating-band baselines so high-rating bands aren't penalized as "weak"
        # and low-rating bands aren't inflated as "strong".
        band_weighted_sum: dict[str, float] = {}
        band_weight_total: dict[str, int] = {}
        for cell in cells:
            band_weighted_sum[cell.rating_band] = (
                band_weighted_sum.get(cell.rating_band, 0.0)
                + cell.weakness_score * cell.attempted
            )
            band_weight_total[cell.rating_band] = (
                band_weight_total.get(cell.rating_band, 0) + cell.attempted
            )

        band_baseline = {
            band: band_weighted_sum[band] / max(1, band_weight_total[band])
            for band in band_weighted_sum
        }

        tag_groups: dict[str, list[SubmissionHeatmapCell]] = {}
        for cell in cells:
            baseline = band_baseline.get(cell.rating_band, cell.weakness_score)
            delta = cell.weakness_score - baseline
            shrink = cell.attempted / (cell.attempted + 2.0)
            rel_cell = max(0.0, min(100.0, 50.0 + shrink * delta * 2.2))
            cell.relative_weakness = round(rel_cell, 1)
            tag_groups.setdefault(cell.tag, []).append(cell)

        tag_summaries: list[TagWeaknessSummary] = []
        for tag, tag_cells in tag_groups.items():
            # Prefer rated bands when computing tag-level relative weakness
            rated_cells = [c for c in tag_cells if c.rating_band != "unrated"]
            eval_cells = rated_cells if rated_cells else tag_cells

            eval_att = sum(c.attempted for c in eval_cells)
            weighted_delta = sum(
                (c.weakness_score - band_baseline.get(c.rating_band, c.weakness_score))
                * c.attempted
                for c in eval_cells
            ) / max(1, eval_att)
            tag_shrink = eval_att / (eval_att + 3.0)
            tag_rel = round(max(0.0, min(100.0, 50.0 + tag_shrink * weighted_delta * 2.8)), 1)

            total_att = sum(c.attempted for c in tag_cells)
            total_sol = sum(c.solved for c in tag_cells)
            total_wa = sum(c.wa_cnt for c in tag_cells)
            total_tle = sum(c.tle_cnt for c in tag_cells)
            total_re = sum(c.re_cnt for c in tag_cells)
            total_mle = sum(c.mle_cnt for c in tag_cells)

            # Pick the band where this tag underperforms the most relative to band baseline
            weakest_cell = max(
                eval_cells,
                key=lambda c: (c.relative_weakness, c.attempted, c.weakness_score),
            )

            tag_summaries.append(
                TagWeaknessSummary(
                    tag=tag,
                    relative_score=tag_rel,
                    solved=total_sol,
                    attempted=total_att,
                    solve_rate_pct=round((total_sol / max(1, total_att)) * 100.0, 1),
                    dominant_verdict=_dominant_verdict(total_wa, total_tle, total_re, total_mle),  # type: ignore[arg-type]
                    weakest_band=weakest_cell.rating_band,
                )
            )

        tag_summaries.sort(key=lambda s: (-s.relative_score, -s.attempted, s.tag))
        sorted_tags = [s.tag for s in tag_summaries]

        return SubmissionHeatmapResponse(
            handle=clean_handle,
            contest_only=contest_only,
            window_days=window_days,
            mode=mode,
            alpha=SUB_BAYES_ALPHA,
            prior_unsolved_rate=round(prior_u0, 4),
            prior_error_score=round(prior_e0, 4),
            total_attempted_unique=total_attempted_unique,
            total_solved_unique=total_solved_unique,
            rating_bands=RATING_BAND_ORDER,
            tags=sorted_tags,
            tag_summaries=tag_summaries,
            cells=cells,
        )
    finally:
        conn.close()


@app.get("/analytics/submission-heatmap/cell", response_model=SubmissionHeatmapCellDetailResponse)
def get_submission_heatmap_cell(
    tag: str = Query(..., min_length=1),
    rating_band: RatingBand = Query(...),
    handle: str | None = Query(default=None),
    contest_only: int = Query(default=0, ge=0, le=1),
    window_days: int | None = Query(default=None, ge=1, le=365),
) -> SubmissionHeatmapCellDetailResponse:
    cutoff_iso: str | None = None
    if window_days is not None:
        cutoff_iso = _format_iso_utc(_utc_now() - timedelta(days=window_days))
    clean_handle = handle.strip() if handle and handle.strip() else None

    conn = get_connection()
    try:
        rows = conn.execute(
            f"""
            WITH scoped_subs AS (
                SELECT
                    s.submission_id,
                    s.problem_id,
                    s.verdict
                FROM cf_submissions s
                WHERE (? IS NULL OR LOWER(s.handle) = LOWER(?))
                  AND (? IS NULL OR s.submitted_at >= ?)
                  AND (
                      ? = 0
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
            )
            SELECT
                p.id AS problem_id,
                p.platform,
                p.external_id,
                p.contest_id,
                p.problem_index,
                p.name,
                p.rating,
                p.url,
                ps.is_solved,
                ps.wa_cnt,
                ps.tle_cnt,
                ps.re_cnt,
                ps.mle_cnt,
                u.id AS upsolve_item_id,
                u.status AS status
            FROM problem_stats ps
            JOIN problems p ON p.id = ps.problem_id
            JOIN problem_tags pt ON pt.problem_id = p.id
            LEFT JOIN upsolve_items u ON u.problem_id = p.id
            WHERE LOWER(pt.tag) = LOWER(?)
              AND ({RATING_BAND_CASE_SQL}) = ?
            ORDER BY ps.is_solved ASC, (ps.wa_cnt + ps.tle_cnt + ps.re_cnt + ps.mle_cnt) DESC, p.rating DESC
            """,
            (
                clean_handle,
                clean_handle,
                cutoff_iso,
                cutoff_iso,
                contest_only,
                tag.strip(),
                rating_band,
            ),
        ).fetchall()

        solved = 0
        wa_total = 0
        tle_total = 0
        re_total = 0
        mle_total = 0
        problems: list[SubmissionHeatmapProblem] = []

        for row in rows:
            is_solved = bool(row["is_solved"])
            wa_c = int(row["wa_cnt"])
            tle_c = int(row["tle_cnt"])
            re_c = int(row["re_cnt"])
            mle_c = int(row["mle_cnt"])
            if is_solved:
                solved += 1
            wa_total += wa_c
            tle_total += tle_c
            re_total += re_c
            mle_total += mle_c
            problems.append(
                SubmissionHeatmapProblem(
                    problem_id=int(row["problem_id"]),
                    code=_format_problem_code(
                        row["platform"],
                        row["contest_id"],
                        row["problem_index"],
                        row["external_id"],
                    ),
                    name=str(row["name"]),
                    rating=row["rating"],
                    url=str(row["url"]),
                    is_solved=is_solved,
                    wa_cnt=wa_c,
                    tle_cnt=tle_c,
                    re_cnt=re_c,
                    mle_cnt=mle_c,
                    in_upsolve=row["upsolve_item_id"] is not None,
                    upsolve_item_id=row["upsolve_item_id"],
                    status=row["status"],
                )
            )

        attempted = len(problems)
        return SubmissionHeatmapCellDetailResponse(
            tag=tag.strip(),
            rating_band=rating_band,
            contest_only=contest_only,
            window_days=window_days,
            solved=solved,
            attempted=attempted,
            unsolved=attempted - solved,
            wa_cnt=wa_total,
            tle_cnt=tle_total,
            re_cnt=re_total,
            mle_cnt=mle_total,
            problems=problems,
        )
    finally:
        conn.close()


def _confidence_for_reviews(review_count: int) -> str:
    if review_count == 0:
        return "none"
    if review_count < 3:
        return "low"
    if review_count <= 7:
        return "medium"
    return "high"


@app.get("/analytics/weakness-heatmap", response_model=WeaknessHeatmapResponse)
def get_weakness_heatmap(
    window_days: int | None = Query(default=None, ge=1, le=365),
) -> WeaknessHeatmapResponse:
    cutoff_iso: str | None = None
    if window_days is not None:
        cutoff_iso = _format_iso_utc(_utc_now() - timedelta(days=window_days))

    conn = get_connection()
    try:
        # 1) Global priors (L0, D0) from active review_logs (reverted_at IS NULL)
        if cutoff_iso is not None:
            prior_row = conn.execute(
                """
                SELECT
                    COUNT(*) AS total_reviews,
                    COALESCE(SUM(CASE WHEN quality_eff < 3 THEN 1 ELSE 0 END), 0) AS total_lapses,
                    COALESCE(SUM((5.0 - quality_eff) / 5.0), 0.0) AS total_deficit
                FROM review_logs
                WHERE reverted_at IS NULL AND reviewed_at >= ?
                """,
                (cutoff_iso,),
            ).fetchone()
        else:
            prior_row = conn.execute(
                """
                SELECT
                    COUNT(*) AS total_reviews,
                    COALESCE(SUM(CASE WHEN quality_eff < 3 THEN 1 ELSE 0 END), 0) AS total_lapses,
                    COALESCE(SUM((5.0 - quality_eff) / 5.0), 0.0) AS total_deficit
                FROM review_logs
                WHERE reverted_at IS NULL
                """
            ).fetchone()

        global_reviews = int(prior_row["total_reviews"])
        if global_reviews > 0:
            prior_lapse = float(prior_row["total_lapses"]) / global_reviews
            prior_deficit = float(prior_row["total_deficit"]) / global_reviews
        else:
            prior_lapse = FALLBACK_PRIOR_LAPSE
            prior_deficit = FALLBACK_PRIOR_DEFICIT

        # 2) CTE query combining backlog counts and active review metrics per (tag, rating_band)
        review_filter_sql = "AND rl.reviewed_at >= ?" if cutoff_iso is not None else ""
        query_params: tuple[object, ...] = (cutoff_iso,) if cutoff_iso is not None else ()

        rows = conn.execute(
            f"""
            WITH tagged_items AS (
                SELECT
                    u.id AS item_id,
                    u.status AS status,
                    pt.tag AS tag,
                    {RATING_BAND_CASE_SQL} AS rating_band
                FROM upsolve_items u
                JOIN problems p ON p.id = u.problem_id
                JOIN problem_tags pt ON pt.problem_id = p.id
            ),
            item_stats AS (
                SELECT
                    tag,
                    rating_band,
                    COUNT(DISTINCT item_id) AS total_items,
                    COUNT(DISTINCT CASE WHEN status = 'to_upsolve' THEN item_id END) AS to_upsolve_count
                FROM tagged_items
                GROUP BY tag, rating_band
            ),
            review_stats AS (
                SELECT
                    ti.tag,
                    ti.rating_band,
                    COUNT(rl.id) AS review_count,
                    COALESCE(SUM(CASE WHEN rl.quality_eff < 3 THEN 1 ELSE 0 END), 0) AS lapse_count,
                    COALESCE(SUM((5.0 - rl.quality_eff) / 5.0), 0.0) AS deficit_sum
                FROM tagged_items ti
                JOIN review_logs rl ON rl.upsolve_item_id = ti.item_id
                WHERE rl.reverted_at IS NULL {review_filter_sql}
                GROUP BY ti.tag, ti.rating_band
            )
            SELECT
                ist.tag,
                ist.rating_band,
                ist.total_items,
                ist.to_upsolve_count,
                COALESCE(rst.review_count, 0) AS review_count,
                COALESCE(rst.lapse_count, 0) AS lapse_count,
                COALESCE(rst.deficit_sum, 0.0) AS deficit_sum
            FROM item_stats ist
            LEFT JOIN review_stats rst
                ON rst.tag = ist.tag AND rst.rating_band = ist.rating_band
            ORDER BY ist.tag ASC, ist.rating_band ASC
            """,
            query_params,
        ).fetchall()

        cells: list[HeatmapCell] = []
        tag_weight_totals: dict[str, tuple[float, int]] = {}

        for row in rows:
            tag = str(row["tag"])
            band = str(row["rating_band"])
            total_items = int(row["total_items"])
            to_upsolve_count = int(row["to_upsolve_count"])
            review_count = int(row["review_count"])
            lapse_count = int(row["lapse_count"])
            deficit_sum = float(row["deficit_sum"])

            smoothed_lapse = (lapse_count + BAYES_ALPHA * prior_lapse) / (review_count + BAYES_ALPHA)
            smoothed_deficit = (deficit_sum + BAYES_ALPHA * prior_deficit) / (review_count + BAYES_ALPHA)
            backlog_pressure = min(1.0, to_upsolve_count / 5.0)
            weakness_score = round(
                100.0 * (0.45 * smoothed_lapse + 0.30 * smoothed_deficit + 0.25 * backlog_pressure),
                1,
            )

            cells.append(
                HeatmapCell(
                    tag=tag,
                    rating_band=band,  # type: ignore[arg-type]
                    total_items=total_items,
                    to_upsolve_count=to_upsolve_count,
                    review_count=review_count,
                    lapse_count=lapse_count,
                    smoothed_lapse_rate=round(smoothed_lapse, 4),
                    smoothed_quality_deficit=round(smoothed_deficit, 4),
                    backlog_pressure=round(backlog_pressure, 4),
                    weakness_score=weakness_score,
                    confidence=_confidence_for_reviews(review_count),  # type: ignore[arg-type]
                )
            )
            prev_max, prev_items = tag_weight_totals.get(tag, (0.0, 0))
            tag_weight_totals[tag] = (max(prev_max, weakness_score), prev_items + total_items)

        sorted_tags = sorted(
            tag_weight_totals.keys(),
            key=lambda t: (-tag_weight_totals[t][0], -tag_weight_totals[t][1], t),
        )

        return WeaknessHeatmapResponse(
            window_days=window_days,
            alpha=BAYES_ALPHA,
            prior_lapse_rate=round(prior_lapse, 4),
            prior_quality_deficit=round(prior_deficit, 4),
            rating_bands=RATING_BAND_ORDER,
            tags=sorted_tags,
            cells=cells,
        )
    finally:
        conn.close()


@app.get("/analytics/weakness-heatmap/cell", response_model=HeatmapCellDetailResponse)
def get_weakness_heatmap_cell(
    tag: str = Query(..., min_length=1),
    rating_band: RatingBand = Query(...),
    window_days: int | None = Query(default=None, ge=1, le=365),
) -> HeatmapCellDetailResponse:
    conn = get_connection()
    try:
        rows = conn.execute(
            f"""
            {ITEM_SELECT_SQL}
            JOIN problem_tags pt ON pt.problem_id = p.id
            WHERE LOWER(pt.tag) = LOWER(?)
              AND ({RATING_BAND_CASE_SQL}) = ?
            ORDER BY
                CASE u.status
                    WHEN 'to_upsolve' THEN 0
                    WHEN 'reviewing' THEN 1
                    WHEN 'mastered' THEN 2
                    ELSE 3
                END ASC,
                u.sr_lapses DESC,
                u.created_at DESC
            """,
            (tag.strip(), rating_band),
        ).fetchall()

        rc_counter: dict[str | None, int] = {}
        for row in rows:
            rc = row["root_cause"]
            rc_counter[rc] = rc_counter.get(rc, 0) + 1
        root_cause_counts = [
            RootCauseStat(root_cause=rc, count=cnt)
            for rc, cnt in sorted(rc_counter.items(), key=lambda kv: (-kv[1], kv[0] or "zzz"))
        ]

        problem_ids = [int(row["problem_id"]) for row in rows]
        tags_map = _fetch_tags_map(conn, problem_ids)
        items = [_row_to_item(row, tags_map.get(int(row["problem_id"]), [])) for row in rows]

        return HeatmapCellDetailResponse(
            tag=tag.strip(),
            rating_band=rating_band,
            window_days=window_days,
            root_cause_counts=root_cause_counts,
            items=items,
        )
    finally:
        conn.close()


@app.patch("/items/{item_id}", response_model=UpsolveItemResponse)
def update_item(item_id: int, payload: UpdateItemRequest) -> UpsolveItemResponse:
    conn = get_connection()
    try:
        existing = conn.execute(
            "SELECT id, root_cause, pitfall_note FROM upsolve_items WHERE id = ?",
            (item_id,),
        ).fetchone()
        if existing is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Problem not found.")

        fields = payload.model_fields_set
        new_root_cause = payload.root_cause if "root_cause" in fields else existing["root_cause"]
        new_pitfall_note = (
            (payload.pitfall_note or "") if "pitfall_note" in fields else existing["pitfall_note"]
        )
        now_iso = _utc_now_iso()
        conn.execute(
            """
            UPDATE upsolve_items
            SET root_cause = ?, pitfall_note = ?, updated_at = ?
            WHERE id = ?
            """,
            (new_root_cause, new_pitfall_note, now_iso, item_id),
        )
        conn.commit()
        row = conn.execute(f"{ITEM_SELECT_SQL} WHERE u.id = ?", (item_id,)).fetchone()
        tags_map = _fetch_tags_map(conn, [int(row["problem_id"])])
        return _row_to_item(row, tags_map.get(int(row["problem_id"]), []))
    finally:
        conn.close()


@app.patch("/items/{item_id}/status", response_model=UpsolveItemResponse)
def update_item_status(item_id: int, payload: UpdateStatusRequest) -> UpsolveItemResponse:
    conn = get_connection()
    try:
        existing = conn.execute("SELECT id FROM upsolve_items WHERE id = ?", (item_id,)).fetchone()
        if existing is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Problem not found.")

        now_iso = _utc_now_iso()
        conn.execute(
            "UPDATE upsolve_items SET status = ?, updated_at = ? WHERE id = ?",
            (payload.status, now_iso, item_id),
        )
        conn.commit()
        row = conn.execute(f"{ITEM_SELECT_SQL} WHERE u.id = ?", (item_id,)).fetchone()
        tags_map = _fetch_tags_map(conn, [int(row["problem_id"])])
        return _row_to_item(row, tags_map.get(int(row["problem_id"]), []))
    finally:
        conn.close()


@app.get("/items/{item_id}/hints", response_model=list[HintResponse])
def list_item_hints(item_id: int) -> list[HintResponse]:
    conn = get_connection()
    try:
        exists = conn.execute("SELECT id FROM upsolve_items WHERE id = ?", (item_id,)).fetchone()
        if exists is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Problem not found.")
        hints_map = _fetch_hints_map(conn, [item_id])
        return hints_map.get(item_id, [])
    finally:
        conn.close()


@app.post(
    "/items/{item_id}/hints",
    response_model=HintResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_item_hint(item_id: int, payload: CreateHintRequest) -> HintResponse:
    conn = get_connection()
    try:
        exists = conn.execute("SELECT id FROM upsolve_items WHERE id = ?", (item_id,)).fetchone()
        if exists is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Problem not found.")

        if payload.hint_order is None:
            max_row = conn.execute(
                "SELECT COALESCE(MAX(hint_order), 0) AS max_order FROM problem_hints WHERE upsolve_item_id = ?",
                (item_id,),
            ).fetchone()
            hint_order = int(max_row["max_order"]) + 1
        else:
            hint_order = payload.hint_order

        cursor = conn.execute(
            """
            INSERT INTO problem_hints (upsolve_item_id, hint_order, hint_type, content)
            VALUES (?, ?, ?, ?)
            """,
            (item_id, hint_order, payload.hint_type, payload.content),
        )
        conn.commit()
        hint_id = int(cursor.lastrowid)
        return HintResponse(
            id=hint_id,
            upsolve_item_id=item_id,
            hint_order=hint_order,
            hint_type=payload.hint_type,
            content=payload.content,
        )
    except sqlite3.IntegrityError as exc:
        conn.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Hint order is already used for this problem.",
        ) from exc
    finally:
        conn.close()


@app.put("/hints/{hint_id}", response_model=HintResponse)
def update_hint(hint_id: int, payload: UpdateHintRequest) -> HintResponse:
    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT id, upsolve_item_id, hint_order, hint_type, content FROM problem_hints WHERE id = ?",
            (hint_id,),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Hint not found.")

        new_type = payload.hint_type if payload.hint_type is not None else row["hint_type"]
        new_content = payload.content if payload.content is not None else row["content"]
        conn.execute(
            "UPDATE problem_hints SET hint_type = ?, content = ? WHERE id = ?",
            (new_type, new_content, hint_id),
        )
        conn.commit()
        return HintResponse(
            id=row["id"],
            upsolve_item_id=row["upsolve_item_id"],
            hint_order=row["hint_order"],
            hint_type=new_type,
            content=new_content,
        )
    finally:
        conn.close()


@app.delete("/hints/{hint_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_hint(hint_id: int) -> None:
    conn = get_connection()
    try:
        cursor = conn.execute("DELETE FROM problem_hints WHERE id = ?", (hint_id,))
        conn.commit()
        if cursor.rowcount == 0:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Hint not found.")
    finally:
        conn.close()


@app.get("/queue", response_model=DailyQueueResponse)
def get_daily_queue() -> DailyQueueResponse:
    now = _utc_now()
    now_iso = _format_iso_utc(now)
    today_start_iso = _format_iso_utc(now.replace(hour=0, minute=0, second=0, microsecond=0))

    conn = get_connection()
    try:
        sync_row = conn.execute(
            """
            SELECT current_rating, daily_review_cap
            FROM sync_state
            ORDER BY CASE WHEN handle = '_local' THEN 1 ELSE 0 END ASC, last_synced_at DESC
            LIMIT 1
            """
        ).fetchone()
        daily_cap = int(sync_row["daily_review_cap"]) if sync_row is not None else 3
        current_rating = sync_row["current_rating"] if sync_row is not None else None

        reviewed_row = conn.execute(
            "SELECT COUNT(*) AS cnt FROM review_logs WHERE reviewed_at >= ? AND reverted_at IS NULL",
            (today_start_iso,),
        ).fetchone()
        reviewed_today = int(reviewed_row["cnt"])
        remaining_quota = max(0, daily_cap - reviewed_today)

        due_rows = conn.execute(
            f"""
            {ITEM_SELECT_SQL}
            WHERE u.status IN ('to_upsolve', 'reviewing')
              AND (u.next_due_at IS NULL OR u.next_due_at <= ?)
            """,
            (now_iso,),
        ).fetchall()

        scored_rows: list[tuple[float, float, str, sqlite3.Row]] = []
        for row in due_rows:
            if row["next_due_at"]:
                due_dt = _parse_iso_utc(row["next_due_at"])
                overdue_days = max(0.0, (now - due_dt).total_seconds() / 86400.0)
            else:
                overdue_days = 0.0
            priority = compute_queue_priority(
                overdue_days=overdue_days,
                lapses=int(row["sr_lapses"]),
                problem_rating=row["rating"],
                current_rating=current_rating,
                priority_boost=int(row["priority_boost"]),
            )
            scored_rows.append((priority, overdue_days, row["created_at"], row))

        scored_rows.sort(key=lambda entry: (-entry[0], entry[2], entry[3]["id"]))
        selected = scored_rows[:remaining_quota]

        problem_ids = [int(entry[3]["problem_id"]) for entry in selected]
        item_ids = [int(entry[3]["id"]) for entry in selected]
        tags_map = _fetch_tags_map(conn, problem_ids)
        hints_map = _fetch_hints_map(conn, item_ids)

        queue_items: list[QueueItemResponse] = []
        for priority, overdue_days, _created_at, row in selected:
            base = _row_to_item(row, tags_map.get(int(row["problem_id"]), []))
            queue_items.append(
                QueueItemResponse(
                    **base.model_dump(),
                    priority_score=priority,
                    overdue_days=round(overdue_days, 2),
                    hints=hints_map.get(int(row["id"]), []),
                )
            )

        return DailyQueueResponse(
            daily_review_cap=daily_cap,
            reviewed_today=reviewed_today,
            remaining_quota=remaining_quota,
            total_due=len(due_rows),
            items=queue_items,
        )
    finally:
        conn.close()


@app.get("/items/{item_id}/preview-intervals", response_model=IntervalPreviewResponse)
def preview_item_intervals(
    item_id: int,
    review_mode: ReviewMode = Query(default="mental"),
    hints_used: int = Query(default=0, ge=0),
    used_solution_outline: bool = Query(default=False),
) -> IntervalPreviewResponse:
    now = _utc_now()
    conn = get_connection()
    try:
        row = conn.execute(f"{ITEM_SELECT_SQL} WHERE u.id = ?", (item_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Problem not found.")

        state = SRState(
            repetitions=int(row["sr_repetitions"]),
            interval_days=float(row["sr_interval_days"]),
            ease_factor=float(row["sr_ease_factor"]),
            lapses=int(row["sr_lapses"]),
        )
        previews: list[IntervalPreviewEntry] = []
        for q_raw in range(6):
            res = compute_next_review(
                state=state,
                quality_raw=q_raw,
                review_mode=review_mode,
                root_cause=row["root_cause"],
                hints_used=hints_used,
                used_solution_outline=used_solution_outline,
                now=now,
                use_fuzz=False,
            )
            previews.append(
                IntervalPreviewEntry(
                    quality_raw=q_raw,
                    quality_eff=res.quality_eff,
                    interval_days=res.state.interval_days,
                    ease_factor=res.state.ease_factor,
                    is_lapse=res.quality_eff < 3,
                    suggest_mastered=res.suggest_mastered,
                )
            )
        return IntervalPreviewResponse(
            item_id=item_id,
            review_mode=review_mode,
            hints_used=hints_used,
            used_solution_outline=used_solution_outline,
            previews=previews,
        )
    finally:
        conn.close()


@app.post("/items/{item_id}/review", response_model=ReviewResponse)
def submit_item_review(item_id: int, payload: CreateReviewRequest) -> ReviewResponse:
    now = _utc_now()
    now_iso = _format_iso_utc(now)

    conn = get_connection()
    try:
        row = conn.execute(f"{ITEM_SELECT_SQL} WHERE u.id = ?", (item_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Problem not found.")

        prev_status = str(row["status"])
        prev_next_due_at = row["next_due_at"]
        prev_state = SRState(
            repetitions=int(row["sr_repetitions"]),
            interval_days=float(row["sr_interval_days"]),
            ease_factor=float(row["sr_ease_factor"]),
            lapses=int(row["sr_lapses"]),
        )
        result = compute_next_review(
            state=prev_state,
            quality_raw=payload.quality_raw,
            review_mode=payload.review_mode,
            root_cause=row["root_cause"],
            hints_used=payload.hints_used,
            used_solution_outline=payload.used_solution_outline,
            now=now,
        )
        next_due_iso = _format_iso_utc(result.next_due_at)
        next_status = "reviewing" if prev_status == "to_upsolve" else prev_status

        conn.execute(
            """
            UPDATE upsolve_items
            SET status = ?,
                sr_repetitions = ?,
                sr_interval_days = ?,
                sr_ease_factor = ?,
                sr_lapses = ?,
                last_reviewed_at = ?,
                next_due_at = ?,
                updated_at = ?
            WHERE id = ?
            """,
            (
                next_status,
                result.state.repetitions,
                result.state.interval_days,
                result.state.ease_factor,
                result.state.lapses,
                now_iso,
                next_due_iso,
                now_iso,
                item_id,
            ),
        )

        log_cursor = conn.execute(
            """
            INSERT INTO review_logs (
                upsolve_item_id,
                reviewed_at,
                review_mode,
                quality_raw,
                quality_eff,
                hints_used,
                used_solution_outline,
                solve_minutes,
                prev_interval_days,
                new_interval_days,
                prev_ease_factor,
                new_ease_factor,
                prev_repetitions,
                prev_lapses,
                prev_next_due_at,
                prev_status,
                reverted_at,
                notes
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
            """,
            (
                item_id,
                now_iso,
                payload.review_mode,
                payload.quality_raw,
                result.quality_eff,
                payload.hints_used,
                1 if payload.used_solution_outline else 0,
                payload.solve_minutes,
                prev_state.interval_days,
                result.state.interval_days,
                prev_state.ease_factor,
                result.state.ease_factor,
                prev_state.repetitions,
                prev_state.lapses,
                prev_next_due_at,
                prev_status,
                payload.notes,
            ),
        )
        review_log_id = int(log_cursor.lastrowid)
        conn.commit()

        updated_row = conn.execute(f"{ITEM_SELECT_SQL} WHERE u.id = ?", (item_id,)).fetchone()
        tags_map = _fetch_tags_map(conn, [int(updated_row["problem_id"])])
        updated_item = _row_to_item(updated_row, tags_map.get(int(updated_row["problem_id"]), []))

        return ReviewResponse(
            review_log_id=review_log_id,
            item=updated_item,
            quality_raw=payload.quality_raw,
            quality_eff=result.quality_eff,
            prev_interval_days=prev_state.interval_days,
            new_interval_days=result.state.interval_days,
            prev_ease_factor=prev_state.ease_factor,
            new_ease_factor=result.state.ease_factor,
            next_due_at=next_due_iso,
            suggest_mastered=result.suggest_mastered,
        )
    finally:
        conn.close()


@app.post("/review-logs/{log_id}/undo", response_model=UndoReviewResponse)
def undo_review_log(log_id: int) -> UndoReviewResponse:
    now_iso = _utc_now_iso()
    conn = get_connection()
    try:
        log_row = conn.execute(
            """
            SELECT
                id,
                upsolve_item_id,
                prev_interval_days,
                prev_ease_factor,
                prev_repetitions,
                prev_lapses,
                prev_next_due_at,
                prev_status,
                reverted_at
            FROM review_logs
            WHERE id = ?
            """,
            (log_id,),
        ).fetchone()
        if log_row is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Review log not found.",
            )
        if log_row["reverted_at"] is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This review has already been undone.",
            )

        item_id = int(log_row["upsolve_item_id"])
        latest_active = conn.execute(
            """
            SELECT id
            FROM review_logs
            WHERE upsolve_item_id = ? AND reverted_at IS NULL
            ORDER BY id DESC
            LIMIT 1
            """,
            (item_id,),
        ).fetchone()
        if latest_active is None or int(latest_active["id"]) != log_id:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Only the most recent active review for this problem can be undone.",
            )

        if log_row["prev_repetitions"] is None or log_row["prev_lapses"] is None or log_row["prev_status"] is None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This legacy review log lacks snapshot fields required for undo.",
            )

        prev_active_log = conn.execute(
            """
            SELECT reviewed_at
            FROM review_logs
            WHERE upsolve_item_id = ? AND reverted_at IS NULL AND id < ?
            ORDER BY id DESC
            LIMIT 1
            """,
            (item_id, log_id),
        ).fetchone()
        restored_last_reviewed_at = prev_active_log["reviewed_at"] if prev_active_log is not None else None

        conn.execute(
            """
            UPDATE review_logs
            SET reverted_at = ?
            WHERE id = ?
            """,
            (now_iso, log_id),
        )
        conn.execute(
            """
            UPDATE upsolve_items
            SET status = ?,
                sr_repetitions = ?,
                sr_interval_days = ?,
                sr_ease_factor = ?,
                sr_lapses = ?,
                last_reviewed_at = ?,
                next_due_at = ?,
                updated_at = ?
            WHERE id = ?
            """,
            (
                log_row["prev_status"],
                int(log_row["prev_repetitions"]),
                float(log_row["prev_interval_days"]),
                float(log_row["prev_ease_factor"]),
                int(log_row["prev_lapses"]),
                restored_last_reviewed_at,
                log_row["prev_next_due_at"],
                now_iso,
                item_id,
            ),
        )
        conn.commit()

        restored_row = conn.execute(f"{ITEM_SELECT_SQL} WHERE u.id = ?", (item_id,)).fetchone()
        tags_map = _fetch_tags_map(conn, [int(restored_row["problem_id"])])
        return UndoReviewResponse(
            reverted_log_id=log_id,
            reverted_at=now_iso,
            item=_row_to_item(restored_row, tags_map.get(int(restored_row["problem_id"]), [])),
        )
    finally:
        conn.close()


@app.get("/sync/state", response_model=SyncStateResponse | None)
def get_sync_state() -> SyncStateResponse | None:
    conn = get_connection()
    try:
        row = conn.execute(
            """
            SELECT handle, current_rating, last_submission_id, daily_review_cap,
                   target_rating, last_synced_at, last_catalog_synced_at
            FROM sync_state
            WHERE handle != '_local'
            ORDER BY last_synced_at DESC
            LIMIT 1
            """
        ).fetchone()
        if row is None:
            return None
        return SyncStateResponse(
            handle=row["handle"],
            current_rating=row["current_rating"],
            last_submission_id=row["last_submission_id"],
            daily_review_cap=row["daily_review_cap"],
            target_rating=row["target_rating"],
            last_synced_at=row["last_synced_at"],
            last_catalog_synced_at=row["last_catalog_synced_at"],
        )
    finally:
        conn.close()


@app.post("/catalog/sync", response_model=CatalogSyncResponse)
def sync_problem_catalog(
    force: bool = Query(default=False),
    cf_client: CodeforcesClient = Depends(get_cf_client),
) -> CatalogSyncResponse:
    conn = get_connection()
    try:
        result = sync_catalog(conn, cf_client=cf_client, force=force)
        return CatalogSyncResponse(**result)
    except SyncError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    finally:
        conn.close()


@app.get("/analytics/diagnostics", response_model=DiagnosticsResponse)
def get_analytics_diagnostics(
    handle: str | None = Query(default=None),
    window_days: int | None = Query(default=None, ge=1, le=365),
) -> DiagnosticsResponse:
    conn = get_connection()
    try:
        return DiagnosticsResponse(
            **compute_diagnostics(conn, handle=handle, window_days=window_days)
        )
    finally:
        conn.close()


@app.patch("/sync/settings", response_model=SettingsResponse)
def update_sync_settings(payload: UpdateSettingsRequest) -> SettingsResponse:
    conn = get_connection()
    try:
        row = conn.execute(
            """
            SELECT handle, daily_review_cap, target_rating
            FROM sync_state
            WHERE handle != '_local'
            ORDER BY last_synced_at DESC
            LIMIT 1
            """
        ).fetchone()
        if row is not None:
            new_cap = (
                payload.daily_review_cap
                if payload.daily_review_cap is not None
                else int(row["daily_review_cap"])
            )
            new_target = (
                payload.target_rating
                if payload.target_rating is not None
                else (int(row["target_rating"]) if row["target_rating"] is not None else 1600)
            )
            conn.execute(
                "UPDATE sync_state SET daily_review_cap = ?, target_rating = ? WHERE handle = ?",
                (new_cap, new_target, row["handle"]),
            )
        else:
            existing_local = conn.execute(
                "SELECT daily_review_cap, target_rating FROM sync_state WHERE handle = '_local'"
            ).fetchone()
            new_cap = (
                payload.daily_review_cap
                if payload.daily_review_cap is not None
                else (int(existing_local["daily_review_cap"]) if existing_local else 3)
            )
            new_target = (
                payload.target_rating
                if payload.target_rating is not None
                else (
                    int(existing_local["target_rating"])
                    if existing_local and existing_local["target_rating"] is not None
                    else 1600
                )
            )
            conn.execute(
                """
                INSERT INTO sync_state (handle, daily_review_cap, target_rating)
                VALUES ('_local', ?, ?)
                ON CONFLICT(handle) DO UPDATE SET
                    daily_review_cap = excluded.daily_review_cap,
                    target_rating = excluded.target_rating
                """,
                (new_cap, new_target),
            )
        conn.commit()
        return SettingsResponse(daily_review_cap=new_cap, target_rating=new_target)
    finally:
        conn.close()


@app.get("/recommendations", response_model=RecommendationListResponse)
def get_recommendations() -> RecommendationListResponse:
    conn = get_connection()
    try:
        return RecommendationListResponse(**list_recommendations(conn))
    finally:
        conn.close()


@app.post("/recommendations/generate", response_model=RecommendationListResponse)
def post_generate_recommendations() -> RecommendationListResponse:
    conn = get_connection()
    try:
        return RecommendationListResponse(**generate_daily_recommendations(conn))
    finally:
        conn.close()


@app.post("/recommendations/{rec_id}/action", response_model=RecommendationActionResponse)
def post_recommendation_action(
    rec_id: int, payload: RecommendationActionRequest
) -> RecommendationActionResponse:
    conn = get_connection()
    try:
        result = act_on_recommendation(
            conn,
            rec_id=rec_id,
            action=payload.action,
            skip_reason=payload.skip_reason,
            snooze_days=payload.snooze_days,
        )
        return RecommendationActionResponse(**result)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    finally:
        conn.close()


def _row_to_session(row: sqlite3.Row) -> TrainingSessionResponse:
    raw_refs = json.loads(row["problem_refs"] or "[]")
    refs = [SessionProblemRef(**entry) for entry in raw_refs]
    return TrainingSessionResponse(
        id=int(row["id"]),
        title=str(row["title"]),
        session_type=row["session_type"],
        duration_min=int(row["duration_min"]),
        started_at=row["started_at"],
        ended_at=row["ended_at"],
        problem_refs=refs,
        reflection=str(row["reflection"] or ""),
    )


@app.get("/sessions", response_model=list[TrainingSessionResponse])
def list_training_sessions() -> list[TrainingSessionResponse]:
    conn = get_connection()
    try:
        rows = conn.execute(
            """
            SELECT id, title, session_type, duration_min, started_at, ended_at, problem_refs, reflection
            FROM training_sessions
            ORDER BY id DESC
            """
        ).fetchall()
        return [_row_to_session(r) for r in rows]
    finally:
        conn.close()


@app.post("/sessions", response_model=TrainingSessionResponse, status_code=status.HTTP_201_CREATED)
def create_training_session(payload: CreateSessionRequest) -> TrainingSessionResponse:
    now_iso = _utc_now_iso()
    conn = get_connection()
    try:
        # Determine target rating
        state_row = conn.execute(
            """
            SELECT current_rating, target_rating
            FROM sync_state
            ORDER BY CASE WHEN handle = '_local' THEN 1 ELSE 0 END ASC, last_synced_at DESC
            LIMIT 1
            """
        ).fetchone()
        base_rating = 1400
        if payload.target_rating is not None:
            base_rating = payload.target_rating
        elif state_row is not None and state_row["current_rating"] is not None:
            base_rating = (int(state_row["current_rating"]) // 100) * 100

        min_r = max(800, base_rating - (200 if payload.session_type == "speed_drill" else 100))
        max_r = base_rating + (0 if payload.session_type == "speed_drill" else 200)

        # Exclude already AC problems
        ac_rows = conn.execute(
            """
            SELECT DISTINCT p.contest_id, UPPER(p.problem_index) AS idx
            FROM cf_submissions s
            JOIN problems p ON p.id = s.problem_id
            WHERE s.verdict = 'OK' AND p.contest_id IS NOT NULL AND p.problem_index IS NOT NULL
            """
        ).fetchall()
        ac_keys = {(int(r["contest_id"]), str(r["idx"])) for r in ac_rows}

        focus_tag = payload.focus_tag.strip() if payload.focus_tag and payload.focus_tag.strip() else None
        if focus_tag:
            rows = conn.execute(
                """
                SELECT cp.contest_id, cp.problem_index, cp.name, cp.rating, cp.url
                FROM cf_catalog_problems cp
                JOIN cf_catalog_tags ct
                  ON ct.contest_id = cp.contest_id
                 AND cp.problem_index = ct.problem_index
                WHERE LOWER(ct.tag) = LOWER(?)
                  AND cp.rating IS NOT NULL
                  AND cp.rating >= ?
                  AND cp.rating <= ?
                ORDER BY cp.solved_count DESC
                LIMIT 60
                """,
                (focus_tag, min_r, max_r),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT contest_id, problem_index, name, rating, url
                FROM cf_catalog_problems
                WHERE rating IS NOT NULL
                  AND rating >= ?
                  AND rating <= ?
                ORDER BY solved_count DESC
                LIMIT 60
                """,
                (min_r, max_r),
            ).fetchall()

        picked_refs: list[dict[str, object]] = []
        seen_keys: set[tuple[int, str]] = set()
        for r in rows:
            cid = int(r["contest_id"])
            idx = str(r["problem_index"]).upper()
            if (cid, idx) in ac_keys or (cid, idx) in seen_keys:
                continue
            seen_keys.add((cid, idx))
            picked_refs.append(
                {
                    "contest_id": cid,
                    "index": idx,
                    "name": str(r["name"]),
                    "rating": r["rating"],
                    "url": str(r["url"]),
                    "solved": False,
                }
            )
            if len(picked_refs) >= payload.problem_count:
                break

        if not picked_refs:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="No unsolved catalog problems found for this session filter. Sync catalog or widen rating/tag.",
            )

        type_label = {
            "speed_drill": "Speed Drill",
            "mashup": "Mini-Mashup",
            "virtual_contest": "Virtual Contest",
        }[payload.session_type]
        title = (
            payload.title.strip()
            if payload.title and payload.title.strip()
            else f"{type_label} ({payload.duration_min}m){f' · {focus_tag}' if focus_tag else ''}"
        )

        cur = conn.execute(
            """
            INSERT INTO training_sessions (
                title, session_type, duration_min, started_at, ended_at, problem_refs, reflection
            )
            VALUES (?, ?, ?, ?, NULL, ?, '')
            """,
            (title, payload.session_type, payload.duration_min, now_iso, json.dumps(picked_refs)),
        )
        session_id = int(cur.lastrowid)
        conn.commit()
        row = conn.execute(
            "SELECT id, title, session_type, duration_min, started_at, ended_at, problem_refs, reflection FROM training_sessions WHERE id = ?",
            (session_id,),
        ).fetchone()
        return _row_to_session(row)
    finally:
        conn.close()


@app.patch("/sessions/{session_id}", response_model=TrainingSessionResponse)
def update_training_session(
    session_id: int, payload: UpdateSessionRequest
) -> TrainingSessionResponse:
    conn = get_connection()
    try:
        existing = conn.execute(
            "SELECT * FROM training_sessions WHERE id = ?",
            (session_id,),
        ).fetchone()
        if existing is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found.")

        fields = payload.model_fields_set
        new_refs = (
            json.dumps([ref.model_dump() for ref in payload.problem_refs])
            if "problem_refs" in fields and payload.problem_refs is not None
            else existing["problem_refs"]
        )
        new_reflection = (
            (payload.reflection or "").strip()
            if "reflection" in fields
            else existing["reflection"]
        )
        new_ended_at = payload.ended_at if "ended_at" in fields else existing["ended_at"]

        conn.execute(
            """
            UPDATE training_sessions
            SET problem_refs = ?, reflection = ?, ended_at = ?
            WHERE id = ?
            """,
            (new_refs, new_reflection, new_ended_at, session_id),
        )
        conn.commit()
        row = conn.execute(
            "SELECT id, title, session_type, duration_min, started_at, ended_at, problem_refs, reflection FROM training_sessions WHERE id = ?",
            (session_id,),
        ).fetchone()
        return _row_to_session(row)
    finally:
        conn.close()


@app.post("/sessions/{session_id}/check-ac", response_model=TrainingSessionResponse)
def check_session_ac(session_id: int) -> TrainingSessionResponse:
    conn = get_connection()
    try:
        existing = conn.execute(
            "SELECT * FROM training_sessions WHERE id = ?",
            (session_id,),
        ).fetchone()
        if existing is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found.")

        refs = json.loads(existing["problem_refs"] or "[]")
        ac_rows = conn.execute(
            """
            SELECT DISTINCT p.contest_id, UPPER(p.problem_index) AS idx
            FROM cf_submissions s
            JOIN problems p ON p.id = s.problem_id
            WHERE s.verdict = 'OK' AND p.contest_id IS NOT NULL AND p.problem_index IS NOT NULL
            """
        ).fetchall()
        ac_keys = {(int(r["contest_id"]), str(r["idx"])) for r in ac_rows}

        for ref in refs:
            key = (int(ref["contest_id"]), str(ref["index"]).upper())
            if key in ac_keys:
                ref["solved"] = True

        conn.execute(
            "UPDATE training_sessions SET problem_refs = ? WHERE id = ?",
            (json.dumps(refs), session_id),
        )
        conn.commit()
        row = conn.execute(
            "SELECT id, title, session_type, duration_min, started_at, ended_at, problem_refs, reflection FROM training_sessions WHERE id = ?",
            (session_id,),
        ).fetchone()
        return _row_to_session(row)
    finally:
        conn.close()


@app.post("/sync", response_model=SyncResponse)
def sync_codeforces(
    payload: SyncRequest,
    cf_client: CodeforcesClient = Depends(get_cf_client),
) -> SyncResponse:
    conn = get_connection()
    try:
        summary = sync_handle(conn, payload.handle, cf_client=cf_client)
        return SyncResponse(
            handle=summary.handle,
            current_rating=summary.current_rating,
            last_submission_id=summary.last_submission_id,
            last_synced_at=summary.last_synced_at,
            fetched_submissions=summary.fetched_submissions,
            new_submissions=summary.new_submissions,
            new_upsolve_items=summary.new_upsolve_items,
            updated_ratings=summary.updated_ratings,
            newly_ac_count=summary.newly_ac_count,
        )
    except SyncError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    finally:
        conn.close()


@app.post("/sync/backfill-diagnostics")
def post_backfill_diagnostics(
    handle: str | None = Query(default=None),
    cf_client: CodeforcesClient = Depends(get_cf_client),
) -> dict[str, object]:
    conn = get_connection()
    try:
        return backfill_submission_diagnostics(conn, handle=handle, cf_client=cf_client)
    except SyncError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    finally:
        conn.close()


@app.get("/notes", response_model=list[ConceptNoteResponse])
def list_notes(
    q: str | None = Query(default=None),
    tag: str | None = Query(default=None),
    category: NoteCategory | None = Query(default=None),
) -> list[ConceptNoteResponse]:
    conditions: list[str] = []
    params: list[object] = []

    if q is not None and q.strip():
        like = f"%{q.strip()}%"
        conditions.append(
            "(LOWER(title) LIKE LOWER(?) OR LOWER(content_md) LIKE LOWER(?) OR LOWER(tag) LIKE LOWER(?))"
        )
        params.extend([like, like, like])
    if tag is not None and tag.strip():
        conditions.append("LOWER(tag) = LOWER(?)")
        params.append(tag.strip())
    if category is not None:
        conditions.append("category = ?")
        params.append(category)

    where_clause = f"WHERE {' AND '.join(conditions)}" if conditions else ""
    conn = get_connection()
    try:
        rows = conn.execute(
            f"""
            SELECT id, title, tag, category, content_md, updated_at
            FROM concept_notes
            {where_clause}
            ORDER BY updated_at DESC, id DESC
            """,
            params,
        ).fetchall()
        return [
            ConceptNoteResponse(
                id=int(r["id"]),
                title=str(r["title"]),
                tag=str(r["tag"]),
                category=r["category"],
                content_md=str(r["content_md"]),
                updated_at=str(r["updated_at"]),
            )
            for r in rows
        ]
    finally:
        conn.close()


@app.post("/notes", response_model=ConceptNoteResponse, status_code=status.HTTP_201_CREATED)
def create_note(payload: CreateNoteRequest) -> ConceptNoteResponse:
    now_iso = _utc_now_iso()
    conn = get_connection()
    try:
        cur = conn.execute(
            """
            INSERT INTO concept_notes (title, tag, category, content_md, updated_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (payload.title, payload.tag, payload.category, payload.content_md, now_iso),
        )
        note_id = int(cur.lastrowid)
        conn.commit()
        return ConceptNoteResponse(
            id=note_id,
            title=payload.title,
            tag=payload.tag,
            category=payload.category,
            content_md=payload.content_md,
            updated_at=now_iso,
        )
    finally:
        conn.close()


@app.put("/notes/{note_id}", response_model=ConceptNoteResponse)
def update_note(note_id: int, payload: UpdateNoteRequest) -> ConceptNoteResponse:
    now_iso = _utc_now_iso()
    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT id, title, tag, category, content_md FROM concept_notes WHERE id = ?",
            (note_id,),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Note not found.")

        fields = payload.model_fields_set
        new_title = payload.title if "title" in fields and payload.title is not None else row["title"]
        new_tag = payload.tag if "tag" in fields and payload.tag is not None else row["tag"]
        new_category = payload.category if "category" in fields and payload.category is not None else row["category"]
        new_content = (
            payload.content_md
            if "content_md" in fields and payload.content_md is not None
            else row["content_md"]
        )
        conn.execute(
            """
            UPDATE concept_notes
            SET title = ?, tag = ?, category = ?, content_md = ?, updated_at = ?
            WHERE id = ?
            """,
            (new_title, new_tag, new_category, new_content, now_iso, note_id),
        )
        conn.commit()
        return ConceptNoteResponse(
            id=note_id,
            title=str(new_title),
            tag=str(new_tag),
            category=new_category,
            content_md=str(new_content),
            updated_at=now_iso,
        )
    finally:
        conn.close()


@app.delete("/notes/{note_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_note(note_id: int) -> None:
    conn = get_connection()
    try:
        cur = conn.execute("DELETE FROM concept_notes WHERE id = ?", (note_id,))
        conn.commit()
        if cur.rowcount == 0:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Note not found.")
    finally:
        conn.close()


@app.get("/contests/upcoming", response_model=UpcomingContestsResponse)
def list_upcoming_contests(
    force: bool = Query(default=False),
    limit: int = Query(default=10, ge=1, le=50),
    cf_client: CodeforcesClient = Depends(get_cf_client),
) -> UpcomingContestsResponse:
    try:
        result = get_upcoming_contests(cf_client=cf_client, force=force, limit=limit)
    except SyncError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    return UpcomingContestsResponse(**result)


@app.get("/rating-predictor/contests", response_model=list[RecentContestResponse])
def get_predictor_contests(
    limit: int = Query(default=15, ge=1, le=50),
    force: bool = Query(default=False),
    cf_client: CodeforcesClient = Depends(get_cf_client),
) -> list[RecentContestResponse]:
    try:
        contests = list_recent_contests(cf_client=cf_client, limit=limit, force=force)
    except SyncError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    return [RecentContestResponse(**c) for c in contests]


@app.get("/rating-predictor/predict", response_model=RatingPredictionResponse)
def get_rating_prediction(
    contest_id: int = Query(..., ge=1),
    handle: str = Query(..., min_length=1, max_length=64),
    cf_client: CodeforcesClient = Depends(get_cf_client),
) -> RatingPredictionResponse:
    try:
        result = predict_contest_rating(contest_id=contest_id, handle=handle, cf_client=cf_client)
    except SyncError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    return RatingPredictionResponse(**result)


@app.get("/integrations/companion/status", response_model=CompanionStatusResponse)
def get_companion_status() -> CompanionStatusResponse:
    return CompanionStatusResponse(**companion_hub.status_dict())


@app.get("/integrations/companion/stream")
async def stream_companion_events(request: Request) -> StreamingResponse:
    loop = asyncio.get_running_loop()
    queue = companion_hub.subscribe(loop)

    async def event_generator():
        try:
            yield f"event: connected\ndata: {json.dumps(companion_hub.status_dict())}\n\n"
            while True:
                if await request.is_disconnected():
                    break
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=15.0)
                    yield f"event: problem\ndata: {json.dumps(event)}\n\n"
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            companion_hub.unsubscribe(queue)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
