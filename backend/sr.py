from __future__ import annotations

import random
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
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
    current = now or datetime.now(timezone.utc)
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
        next_due_at=current + timedelta(days=new_interval),
        suggest_mastered=suggest_mastered,
    )


def compute_queue_priority(
    overdue_days: float,
    lapses: int,
    problem_rating: int | None,
    current_rating: int | None,
    priority_boost: int = 0,
) -> float:
    difficulty_fit = 0.0
    if (
        current_rating is not None
        and problem_rating is not None
        and current_rating <= problem_rating <= current_rating + 300
    ):
        difficulty_fit = 2.0
    return round(2.0 * max(0.0, overdue_days) + 1.5 * lapses + difficulty_fit + priority_boost, 4)
