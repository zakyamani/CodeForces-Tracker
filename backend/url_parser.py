from __future__ import annotations

import re
from dataclasses import dataclass
from urllib.parse import urlparse

CONTEST_PATH_RE = re.compile(
    r"^/contest/(?P<contest_id>\d+)/problem/(?P<problem_index>[A-Za-z][A-Za-z0-9]*)/?$"
)
PROBLEMSET_PATH_RE = re.compile(
    r"^/problemset/problem/(?P<contest_id>\d+)/(?P<problem_index>[A-Za-z][A-Za-z0-9]*)/?$"
)
ALLOWED_HOSTS = {"codeforces.com", "www.codeforces.com"}


@dataclass(frozen=True)
class ParsedProblemURL:
    contest_id: int
    problem_index: str
    canonical_url: str


def parse_codeforces_problem_url(raw_url: str) -> ParsedProblemURL:
    cleaned = raw_url.strip()
    if not cleaned:
        raise ValueError("Problem URL is required.")

    parsed = urlparse(cleaned)
    if parsed.scheme not in {"http", "https"}:
        raise ValueError("URL must start with http:// or https://.")

    host = (parsed.hostname or "").lower()
    if host not in ALLOWED_HOSTS:
        raise ValueError("URL must be from the codeforces.com domain.")

    match = CONTEST_PATH_RE.match(parsed.path) or PROBLEMSET_PATH_RE.match(parsed.path)
    if not match:
        raise ValueError(
            "Unrecognized URL format. Use "
            "/contest/{id}/problem/{idx} or /problemset/problem/{id}/{idx}."
        )

    contest_id = int(match.group("contest_id"))
    if contest_id <= 0:
        raise ValueError("Contest ID must be greater than 0.")

    problem_index = match.group("problem_index").upper()
    canonical_url = f"https://codeforces.com/contest/{contest_id}/problem/{problem_index}"
    return ParsedProblemURL(
        contest_id=contest_id,
        problem_index=problem_index,
        canonical_url=canonical_url,
    )
