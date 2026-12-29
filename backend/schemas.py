from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_validator

RootCause = Literal[
    "observation",
    "edge_case",
    "implementation",
    "algorithm_gap",
    "math_proof",
    "time_management",
]

ItemSource = Literal["auto_contest", "auto_practice", "manual", "companion"]
ItemStatus = Literal["to_upsolve", "reviewing", "mastered", "archived"]
ProblemPlatform = Literal["codeforces", "codeforces_gym", "atcoder", "cses", "tlx", "other"]
HintType = Literal["observation", "key_idea", "complexity", "solution_outline"]
ReviewMode = Literal["mental", "full_code"]


class CreateItemRequest(BaseModel):
    url: str = Field(..., min_length=1, max_length=500)
    name: str | None = Field(default=None, max_length=200)
    rating: int | None = Field(default=None, ge=800, le=3500)
    root_cause: RootCause | None = None
    pitfall_note: str = Field(default="", max_length=2000)

    @field_validator("name", mode="before")
    @classmethod
    def normalize_name(cls, value: object) -> object:
        if isinstance(value, str):
            stripped = value.strip()
            return stripped if stripped else None
        return value

    @field_validator("root_cause", mode="before")
    @classmethod
    def normalize_root_cause(cls, value: object) -> object:
        if isinstance(value, str) and not value.strip():
            return None
        return value

    @field_validator("pitfall_note", mode="before")
    @classmethod
    def normalize_pitfall_note(cls, value: object) -> object:
        if value is None:
            return ""
        if isinstance(value, str):
            return value.strip()
        return value


class UpsolveItemResponse(BaseModel):
    id: int
    problem_id: int
    platform: ProblemPlatform = "codeforces"
    external_id: str | None = None
    contest_id: int | None = None
    problem_index: str | None = None
    code: str
    name: str
    rating: int | None
    group_name: str | None = None
    time_limit_ms: int | None = None
    memory_limit_mb: int | None = None
    url: str
    source: ItemSource
    status: ItemStatus
    root_cause: RootCause | None
    pitfall_note: str
    contest_attempted_at: str | None
    first_ac_at: str | None
    tags: list[str]
    sr_repetitions: int
    sr_interval_days: float
    sr_ease_factor: float
    sr_lapses: int
    last_reviewed_at: str | None
    next_due_at: str | None
    created_at: str
    updated_at: str


class CreateHintRequest(BaseModel):
    hint_type: HintType
    content: str = Field(..., min_length=1, max_length=3000)
    hint_order: int | None = Field(default=None, ge=1)

    @field_validator("content", mode="before")
    @classmethod
    def strip_content(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip()
        return value


class UpdateHintRequest(BaseModel):
    hint_type: HintType | None = None
    content: str | None = Field(default=None, min_length=1, max_length=3000)

    @field_validator("content", mode="before")
    @classmethod
    def strip_optional_content(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip()
        return value


class HintResponse(BaseModel):
    id: int
    upsolve_item_id: int
    hint_order: int
    hint_type: HintType
    content: str


class QueueItemResponse(UpsolveItemResponse):
    priority_score: float
    overdue_days: float
    hints: list[HintResponse]


class DailyQueueResponse(BaseModel):
    daily_review_cap: int
    reviewed_today: int
    remaining_quota: int
    total_due: int
    items: list[QueueItemResponse]


class CreateReviewRequest(BaseModel):
    review_mode: ReviewMode
    quality_raw: int = Field(..., ge=0, le=5)
    hints_used: int = Field(default=0, ge=0)
    used_solution_outline: bool = False
    solve_minutes: int | None = Field(default=None, ge=0, le=600)
    notes: str = Field(default="", max_length=2000)

    @field_validator("notes", mode="before")
    @classmethod
    def strip_notes(cls, value: object) -> object:
        if value is None:
            return ""
        if isinstance(value, str):
            return value.strip()
        return value


class ReviewResponse(BaseModel):
    review_log_id: int
    item: UpsolveItemResponse
    quality_raw: int
    quality_eff: int
    prev_interval_days: float
    new_interval_days: float
    prev_ease_factor: float
    new_ease_factor: float
    next_due_at: str
    suggest_mastered: bool


class IntervalPreviewEntry(BaseModel):
    quality_raw: int
    quality_eff: int
    interval_days: float
    ease_factor: float
    is_lapse: bool
    suggest_mastered: bool


class IntervalPreviewResponse(BaseModel):
    item_id: int
    review_mode: ReviewMode
    hints_used: int
    used_solution_outline: bool
    previews: list[IntervalPreviewEntry]


class UndoReviewResponse(BaseModel):
    reverted_log_id: int
    reverted_at: str
    item: UpsolveItemResponse


class UpdateStatusRequest(BaseModel):
    status: ItemStatus


class UpdateItemRequest(BaseModel):
    root_cause: RootCause | None = None
    pitfall_note: str | None = Field(default=None, max_length=2000)

    @field_validator("root_cause", mode="before")
    @classmethod
    def normalize_optional_root_cause(cls, value: object) -> object:
        if isinstance(value, str) and not value.strip():
            return None
        return value

    @field_validator("pitfall_note", mode="before")
    @classmethod
    def normalize_optional_pitfall_note(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip()
        return value


class UpdateSettingsRequest(BaseModel):
    daily_review_cap: int | None = Field(default=None, ge=1, le=20)
    target_rating: int | None = Field(default=None, ge=800, le=3500)


class SettingsResponse(BaseModel):
    daily_review_cap: int
    target_rating: int | None = 1600


class RootCauseStat(BaseModel):
    root_cause: RootCause | None
    count: int


class WeakTagStat(BaseModel):
    tag: str
    unresolved_count: int
    total_lapses: int


class StatusCounts(BaseModel):
    to_upsolve: int
    reviewing: int
    mastered: int
    archived: int


class AnalyticsSummaryResponse(BaseModel):
    total_items: int
    reviews_last_7_days: int
    status_counts: StatusCounts
    root_cause_counts: list[RootCauseStat]
    top_weak_tags: list[WeakTagStat]
    available_tags: list[str]


RatingBand = Literal[
    "lt_1200",
    "1200_1399",
    "1400_1599",
    "1600_1799",
    "1800_1999",
    "gte_2000",
    "unrated",
]
ConfidenceLevel = Literal["none", "low", "medium", "high"]
DominantVerdict = Literal["WA", "TLE", "RE", "MLE"]
HeatmapMode = Literal["submissions", "hybrid"]


class HeatmapCell(BaseModel):
    tag: str
    rating_band: RatingBand
    total_items: int
    to_upsolve_count: int
    review_count: int
    lapse_count: int
    smoothed_lapse_rate: float
    smoothed_quality_deficit: float
    backlog_pressure: float
    weakness_score: float
    confidence: ConfidenceLevel


class WeaknessHeatmapResponse(BaseModel):
    window_days: int | None
    alpha: float
    prior_lapse_rate: float
    prior_quality_deficit: float
    rating_bands: list[RatingBand]
    tags: list[str]
    cells: list[HeatmapCell]


class HeatmapCellDetailResponse(BaseModel):
    tag: str
    rating_band: RatingBand
    window_days: int | None
    root_cause_counts: list[RootCauseStat]
    items: list[UpsolveItemResponse]


class SubmissionHeatmapCell(BaseModel):
    tag: str
    rating_band: RatingBand
    solved: int
    attempted: int
    unsolved: int
    wa_cnt: int
    tle_cnt: int
    re_cnt: int
    mle_cnt: int
    solve_rate_pct: float
    smoothed_unsolved: float
    smoothed_error: float
    weakness_score: float
    submission_weakness_score: float
    relative_weakness: float = 50.0
    dominant_verdict: DominantVerdict | None
    confidence: Literal["low", "medium", "high"]


class TagWeaknessSummary(BaseModel):
    tag: str
    relative_score: float
    solved: int
    attempted: int
    solve_rate_pct: float
    dominant_verdict: DominantVerdict | None
    weakest_band: RatingBand


class SubmissionHeatmapResponse(BaseModel):
    handle: str | None
    contest_only: int
    window_days: int | None
    mode: HeatmapMode
    alpha: float
    prior_unsolved_rate: float
    prior_error_score: float
    total_attempted_unique: int
    total_solved_unique: int
    rating_bands: list[RatingBand]
    tags: list[str]
    tag_summaries: list[TagWeaknessSummary] = []
    cells: list[SubmissionHeatmapCell]


class SubmissionHeatmapProblem(BaseModel):
    problem_id: int
    code: str
    name: str
    rating: int | None
    url: str
    is_solved: bool
    wa_cnt: int
    tle_cnt: int
    re_cnt: int
    mle_cnt: int
    in_upsolve: bool
    upsolve_item_id: int | None
    status: ItemStatus | None


class SubmissionHeatmapCellDetailResponse(BaseModel):
    tag: str
    rating_band: RatingBand
    contest_only: int
    window_days: int | None
    solved: int
    attempted: int
    unsolved: int
    wa_cnt: int
    tle_cnt: int
    re_cnt: int
    mle_cnt: int
    problems: list[SubmissionHeatmapProblem]


class CompanionStatusResponse(BaseModel):
    enabled: bool
    running: bool
    port: int
    last_captured_at: str | None
    total_captured: int
    last_error: str | None


class CatalogSyncResponse(BaseModel):
    status: Literal["synced", "cached"]
    problems_cached: int
    tags_cached: int
    enriched_problems: int
    last_catalog_synced_at: str


class PassedTestBucket(BaseModel):
    bucket: Literal["test_1", "early_2_5", "mid_6_15", "late_16_plus"]
    label: str
    count: int


class SolveSpeedBandStat(BaseModel):
    rating_band: RatingBand
    solve_count: int
    median_minutes: float


class CoverageGapItem(BaseModel):
    tag: str
    catalog_count: int
    ac_count: int
    target_count: int
    tag_freq_weight: float
    coverage_gap: float


class DiagnosticsResponse(BaseModel):
    rating_base: int
    rating_max: int
    catalog_count: int
    last_catalog_synced_at: str | None
    avg_attempts_before_ac: float | None
    wa_with_test_count: int
    passed_test_buckets: list[PassedTestBucket]
    solve_speed_by_band: list[SolveSpeedBandStat]
    coverage_gaps: list[CoverageGapItem]


RecommendationMode = Literal["weakness_attack", "speed_drill", "stretch", "mashup"]
RecommendationStatus = Literal["suggested", "accepted", "skipped", "snoozed", "completed"]
RecommendationAction = Literal["accept", "skip", "snooze", "reroll"]


class RecommendationItemResponse(BaseModel):
    id: int
    contest_id: int
    problem_index: str
    code: str
    name: str
    rating: int | None
    solved_count: int
    url: str
    mode: RecommendationMode
    score: float
    reasons: list[str]
    tags: list[str]
    status: RecommendationStatus
    skip_reason: str | None
    snooze_until: str | None
    created_at: str


class RecommendationListResponse(BaseModel):
    rating_base: int
    target_rating: int
    catalog_count: int
    items: list[RecommendationItemResponse]


class RecommendationActionRequest(BaseModel):
    action: RecommendationAction
    skip_reason: str | None = Field(default=None, max_length=200)
    snooze_days: int = Field(default=7, ge=1, le=90)


class RecommendationActionResponse(BaseModel):
    recommendation: RecommendationItemResponse
    added_item_id: int | None = None
    replacement: RecommendationItemResponse | None = None


SessionType = Literal["speed_drill", "mashup", "virtual_contest"]


class SessionProblemRef(BaseModel):
    contest_id: int
    index: str
    name: str
    rating: int | None = None
    url: str
    solved: bool = False


class CreateSessionRequest(BaseModel):
    title: str | None = Field(default=None, max_length=120)
    session_type: SessionType = "mashup"
    duration_min: int = Field(default=45, ge=5, le=300)
    problem_count: int = Field(default=3, ge=1, le=6)
    focus_tag: str | None = Field(default=None, max_length=64)
    target_rating: int | None = Field(default=None, ge=800, le=3500)


class UpdateSessionRequest(BaseModel):
    problem_refs: list[SessionProblemRef] | None = None
    reflection: str | None = Field(default=None, max_length=4000)
    ended_at: str | None = None


class TrainingSessionResponse(BaseModel):
    id: int
    title: str
    session_type: SessionType
    duration_min: int
    started_at: str | None
    ended_at: str | None
    problem_refs: list[SessionProblemRef]
    reflection: str


NoteCategory = Literal["pattern", "lemma", "pitfall", "template"]


class CreateNoteRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=160)
    tag: str = Field(..., min_length=1, max_length=64)
    category: NoteCategory
    content_md: str = Field(..., min_length=1, max_length=10000)

    @field_validator("title", "tag", "content_md", mode="before")
    @classmethod
    def strip_text(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip()
        return value


class UpdateNoteRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=160)
    tag: str | None = Field(default=None, min_length=1, max_length=64)
    category: NoteCategory | None = None
    content_md: str | None = Field(default=None, min_length=1, max_length=10000)

    @field_validator("title", "tag", "content_md", mode="before")
    @classmethod
    def strip_optional_text(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip()
        return value


class ConceptNoteResponse(BaseModel):
    id: int
    title: str
    tag: str
    category: NoteCategory
    content_md: str
    updated_at: str


class SyncRequest(BaseModel):
    handle: str = Field(..., min_length=1, max_length=64)

    @field_validator("handle", mode="before")
    @classmethod
    def normalize_handle(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip()
        return value


class SyncStateResponse(BaseModel):
    handle: str
    current_rating: int | None
    last_submission_id: int
    daily_review_cap: int
    target_rating: int | None = 1600
    last_synced_at: str | None
    last_catalog_synced_at: str | None = None


class SyncResponse(BaseModel):
    handle: str
    current_rating: int | None
    last_submission_id: int
    last_synced_at: str
    fetched_submissions: int
    new_submissions: int
    new_upsolve_items: int
    updated_ratings: int
    newly_ac_count: int


class HealthResponse(BaseModel):
    status: Literal["ok"]
    database: Literal["ok"]


class UpcomingContestResponse(BaseModel):
    id: int
    name: str
    contest_type: str
    phase: Literal["BEFORE", "CODING"]
    duration_seconds: int
    start_time_seconds: int
    start_time_iso: str
    end_time_iso: str
    relative_time_seconds: int | None = None
    url: str
    google_calendar_url: str


class UpcomingContestsResponse(BaseModel):
    contests: list[UpcomingContestResponse]
    cached: bool
    fetched_at: str


class RecentContestResponse(BaseModel):
    id: int
    name: str
    phase: str
    start_time_seconds: int
    start_time_iso: str
    duration_seconds: int
    url: str


class NearbyRatingPrediction(BaseModel):
    rank: int
    handle: str
    points: float
    old_rating: int
    predicted_delta: int
    predicted_new_rating: int
    is_target: bool


class RatingPredictionResponse(BaseModel):
    contest_id: int
    contest_name: str
    phase: str
    handle: str
    rank: int
    points: float
    penalty: int
    total_participants: int
    old_rating: int
    predicted_delta: int
    predicted_new_rating: int
    seed: float
    performance: int
    is_new_user: bool
    is_official: bool = False
    nearby_standings: list[NearbyRatingPrediction]
