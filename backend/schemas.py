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

ItemSource = Literal["auto_contest", "auto_practice", "manual"]
ItemStatus = Literal["to_upsolve", "reviewing", "mastered", "archived"]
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
    contest_id: int
    problem_index: str
    code: str
    name: str
    rating: int | None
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
    daily_review_cap: int = Field(..., ge=1, le=20)


class SettingsResponse(BaseModel):
    daily_review_cap: int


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
    last_synced_at: str | None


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
