import type {
  AnalyticsSummary,
  CatalogSyncResult,
  CompanionStatus,
  ConceptNote,
  CreateItemPayload,
  DailyQueue,
  DiagnosticsResponse,
  HealthStatus,
  HeatmapMode,
  HintType,
  IntervalPreviewResponse,
  ItemFilters,
  ItemStatus,
  NoteCategory,
  ProblemHint,
  RatingBand,
  RatingPrediction,
  RecentContest,
  RecommendationAction,
  RecommendationActionResponse,
  RecommendationListResponse,
  ReviewMode,
  ReviewPayload,
  ReviewResult,
  RootCause,
  SessionProblemRef,
  SessionType,
  SubmissionHeatmapCellDetailResponse,
  SubmissionHeatmapResponse,
  SyncResult,
  SyncState,
  TrainingSession,
  UndoReviewResponse,
  UpcomingContestsResponse,
  UpsolveItem,
  WeaknessHeatmapResponse,
  HeatmapCellDetailResponse,
} from "./types";

const API_BASE = import.meta.env.VITE_API_BASE ?? "/api";
export const COMPANION_STREAM_URL = `${API_BASE}/integrations/companion/stream`;

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function parseErrorMessage(response: Response): Promise<string> {
  try {
    const data = await response.json();
    if (typeof data?.detail === "string") {
      return data.detail;
    }
    if (Array.isArray(data?.detail) && data.detail.length > 0) {
      const first = data.detail[0];
      if (typeof first?.msg === "string") {
        return first.msg;
      }
    }
  } catch {
    // Fallback to HTTP status text when response body is not JSON.
  }
  return `Request failed (${response.status}).`;
}

export async function fetchUpcomingContests(
  force = false,
  limit = 10
): Promise<UpcomingContestsResponse> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (force) {
    params.set("force", "true");
  }
  const response = await fetch(`${API_BASE}/contests/upcoming?${params.toString()}`);
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<UpcomingContestsResponse>;
}

export async function fetchPredictorContests(limit = 15): Promise<RecentContest[]> {
  const response = await fetch(`${API_BASE}/rating-predictor/contests?limit=${limit}`);
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<RecentContest[]>;
}

export async function predictRating(
  contestId: number,
  handle: string
): Promise<RatingPrediction> {
  const params = new URLSearchParams({
    contest_id: String(contestId),
    handle: handle.trim(),
  });
  const response = await fetch(
    `${API_BASE}/rating-predictor/predict?${params.toString()}`
  );
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<RatingPrediction>;
}

export async function fetchCompanionStatus(): Promise<CompanionStatus> {
  const response = await fetch(`${API_BASE}/integrations/companion/status`);
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<CompanionStatus>;
}

export async function fetchHealth(): Promise<HealthStatus> {
  const response = await fetch(`${API_BASE}/health`);
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<HealthStatus>;
}

export async function fetchItems(filters?: ItemFilters): Promise<UpsolveItem[]> {
  const params = new URLSearchParams();
  if (filters) {
    if (filters.status) params.set("status", filters.status);
    if (filters.source) params.set("source", filters.source);
    if (filters.root_cause) params.set("root_cause", filters.root_cause);
    if (filters.tag) params.set("tag", filters.tag);
    if (filters.min_rating.trim() !== "") params.set("min_rating", filters.min_rating.trim());
    if (filters.max_rating.trim() !== "") params.set("max_rating", filters.max_rating.trim());
  }
  const query = params.toString();
  const url = query ? `${API_BASE}/items?${query}` : `${API_BASE}/items`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<UpsolveItem[]>;
}

export async function fetchAnalyticsSummary(): Promise<AnalyticsSummary> {
  const response = await fetch(`${API_BASE}/analytics/summary`);
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<AnalyticsSummary>;
}

export async function fetchSubmissionHeatmap(params: {
  contest_only: 0 | 1;
  window_days: number | null;
  mode: HeatmapMode;
}): Promise<SubmissionHeatmapResponse> {
  const qs = new URLSearchParams({
    contest_only: String(params.contest_only),
    mode: params.mode,
  });
  if (params.window_days !== null) {
    qs.set("window_days", String(params.window_days));
  }
  const response = await fetch(`${API_BASE}/analytics/submission-heatmap?${qs.toString()}`);
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<SubmissionHeatmapResponse>;
}

export async function fetchSubmissionHeatmapCell(params: {
  tag: string;
  rating_band: RatingBand;
  contest_only: 0 | 1;
  window_days: number | null;
}): Promise<SubmissionHeatmapCellDetailResponse> {
  const qs = new URLSearchParams({
    tag: params.tag,
    rating_band: params.rating_band,
    contest_only: String(params.contest_only),
  });
  if (params.window_days !== null) {
    qs.set("window_days", String(params.window_days));
  }
  const response = await fetch(
    `${API_BASE}/analytics/submission-heatmap/cell?${qs.toString()}`
  );
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<SubmissionHeatmapCellDetailResponse>;
}

export async function fetchWeaknessHeatmap(
  windowDays: number | null
): Promise<WeaknessHeatmapResponse> {
  const query = windowDays !== null ? `?window_days=${windowDays}` : "";
  const response = await fetch(`${API_BASE}/analytics/weakness-heatmap${query}`);
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<WeaknessHeatmapResponse>;
}

export async function fetchWeaknessHeatmapCell(
  tag: string,
  ratingBand: RatingBand,
  windowDays: number | null
): Promise<HeatmapCellDetailResponse> {
  const params = new URLSearchParams({
    tag,
    rating_band: ratingBand,
  });
  if (windowDays !== null) {
    params.set("window_days", String(windowDays));
  }
  const response = await fetch(
    `${API_BASE}/analytics/weakness-heatmap/cell?${params.toString()}`
  );
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<HeatmapCellDetailResponse>;
}

export async function syncCatalog(force = false): Promise<CatalogSyncResult> {
  const query = force ? "?force=true" : "";
  const response = await fetch(`${API_BASE}/catalog/sync${query}`, {
    method: "POST",
  });
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<CatalogSyncResult>;
}

export async function backfillDiagnostics(
  handle?: string
): Promise<{
  handle: string;
  fetched_submissions: number;
  updated_submissions: number;
}> {
  const query = handle?.trim() ? `?handle=${encodeURIComponent(handle.trim())}` : "";
  const response = await fetch(`${API_BASE}/sync/backfill-diagnostics${query}`, {
    method: "POST",
  });
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<{
    handle: string;
    fetched_submissions: number;
    updated_submissions: number;
  }>;
}

export async function fetchDiagnostics(
  windowDays: number | null = null
): Promise<DiagnosticsResponse> {
  const query = windowDays !== null ? `?window_days=${windowDays}` : "";
  const response = await fetch(`${API_BASE}/analytics/diagnostics${query}`);
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<DiagnosticsResponse>;
}

export async function createItem(payload: CreateItemPayload): Promise<UpsolveItem> {
  const response = await fetch(`${API_BASE}/items`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<UpsolveItem>;
}

export async function fetchSyncState(): Promise<SyncState | null> {
  const response = await fetch(`${API_BASE}/sync/state`);
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<SyncState | null>;
}

export async function triggerSync(handle: string): Promise<SyncResult> {
  const response = await fetch(`${API_BASE}/sync`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ handle }),
  });
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<SyncResult>;
}

export async function fetchQueue(): Promise<DailyQueue> {
  const response = await fetch(`${API_BASE}/queue`);
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<DailyQueue>;
}

export async function fetchItemHints(itemId: number): Promise<ProblemHint[]> {
  const response = await fetch(`${API_BASE}/items/${itemId}/hints`);
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<ProblemHint[]>;
}

export async function createItemHint(
  itemId: number,
  payload: { hint_type: HintType; content: string }
): Promise<ProblemHint> {
  const response = await fetch(`${API_BASE}/items/${itemId}/hints`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<ProblemHint>;
}

export async function updateHint(
  hintId: number,
  payload: { hint_type?: HintType; content?: string }
): Promise<ProblemHint> {
  const response = await fetch(`${API_BASE}/hints/${hintId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<ProblemHint>;
}

export async function deleteHint(hintId: number): Promise<void> {
  const response = await fetch(`${API_BASE}/hints/${hintId}`, {
    method: "DELETE",
  });
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
}

export async function fetchIntervalPreviews(
  itemId: number,
  params: {
    review_mode: ReviewMode;
    hints_used: number;
    used_solution_outline: boolean;
  }
): Promise<IntervalPreviewResponse> {
  const query = new URLSearchParams({
    review_mode: params.review_mode,
    hints_used: String(params.hints_used),
    used_solution_outline: String(params.used_solution_outline),
  });
  const response = await fetch(
    `${API_BASE}/items/${itemId}/preview-intervals?${query.toString()}`
  );
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<IntervalPreviewResponse>;
}

export async function undoReviewLog(logId: number): Promise<UndoReviewResponse> {
  const response = await fetch(`${API_BASE}/review-logs/${logId}/undo`, {
    method: "POST",
  });
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<UndoReviewResponse>;
}

export async function submitReview(
  itemId: number,
  payload: ReviewPayload
): Promise<ReviewResult> {
  const response = await fetch(`${API_BASE}/items/${itemId}/review`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<ReviewResult>;
}

export async function updateItemStatus(
  itemId: number,
  status: ItemStatus
): Promise<UpsolveItem> {
  const response = await fetch(`${API_BASE}/items/${itemId}/status`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status }),
  });
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<UpsolveItem>;
}

export async function updateItem(
  itemId: number,
  payload: { root_cause: RootCause | null; pitfall_note: string }
): Promise<UpsolveItem> {
  const response = await fetch(`${API_BASE}/items/${itemId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<UpsolveItem>;
}

export async function updateDailyReviewCap(
  dailyReviewCap: number
): Promise<{ daily_review_cap: number; target_rating: number | null }> {
  const response = await fetch(`${API_BASE}/sync/settings`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ daily_review_cap: dailyReviewCap }),
  });
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<{ daily_review_cap: number; target_rating: number | null }>;
}

export async function updateTargetRating(
  targetRating: number
): Promise<{ daily_review_cap: number; target_rating: number | null }> {
  const response = await fetch(`${API_BASE}/sync/settings`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ target_rating: targetRating }),
  });
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<{ daily_review_cap: number; target_rating: number | null }>;
}

export async function fetchRecommendations(): Promise<RecommendationListResponse> {
  const response = await fetch(`${API_BASE}/recommendations`);
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<RecommendationListResponse>;
}

export async function generateRecommendations(): Promise<RecommendationListResponse> {
  const response = await fetch(`${API_BASE}/recommendations/generate`, {
    method: "POST",
  });
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<RecommendationListResponse>;
}

export async function actOnRecommendation(
  recId: number,
  action: RecommendationAction,
  options?: { skip_reason?: string; snooze_days?: number }
): Promise<RecommendationActionResponse> {
  const response = await fetch(`${API_BASE}/recommendations/${recId}/action`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action,
      skip_reason: options?.skip_reason,
      snooze_days: options?.snooze_days ?? 7,
    }),
  });
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<RecommendationActionResponse>;
}

export async function fetchSessions(): Promise<TrainingSession[]> {
  const response = await fetch(`${API_BASE}/sessions`);
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<TrainingSession[]>;
}

export async function createSession(payload: {
  title?: string;
  session_type: SessionType;
  duration_min: number;
  problem_count: number;
  focus_tag?: string;
  target_rating?: number;
}): Promise<TrainingSession> {
  const response = await fetch(`${API_BASE}/sessions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<TrainingSession>;
}

export async function updateSession(
  sessionId: number,
  payload: {
    problem_refs?: SessionProblemRef[];
    reflection?: string;
    ended_at?: string;
  }
): Promise<TrainingSession> {
  const response = await fetch(`${API_BASE}/sessions/${sessionId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<TrainingSession>;
}

export async function checkSessionAc(sessionId: number): Promise<TrainingSession> {
  const response = await fetch(`${API_BASE}/sessions/${sessionId}/check-ac`, {
    method: "POST",
  });
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<TrainingSession>;
}

export async function fetchNotes(filters?: {
  q?: string;
  tag?: string;
  category?: NoteCategory | "";
}): Promise<ConceptNote[]> {
  const qs = new URLSearchParams();
  if (filters?.q?.trim()) qs.set("q", filters.q.trim());
  if (filters?.tag?.trim()) qs.set("tag", filters.tag.trim());
  if (filters?.category) qs.set("category", filters.category);
  const query = qs.toString();
  const response = await fetch(query ? `${API_BASE}/notes?${query}` : `${API_BASE}/notes`);
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<ConceptNote[]>;
}

export async function createNote(payload: {
  title: string;
  tag: string;
  category: NoteCategory;
  content_md: string;
}): Promise<ConceptNote> {
  const response = await fetch(`${API_BASE}/notes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<ConceptNote>;
}

export async function updateNote(
  noteId: number,
  payload: {
    title?: string;
    tag?: string;
    category?: NoteCategory;
    content_md?: string;
  }
): Promise<ConceptNote> {
  const response = await fetch(`${API_BASE}/notes/${noteId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
  return response.json() as Promise<ConceptNote>;
}

export async function deleteNote(noteId: number): Promise<void> {
  const response = await fetch(`${API_BASE}/notes/${noteId}`, {
    method: "DELETE",
  });
  if (!response.ok) {
    throw new ApiError(await parseErrorMessage(response), response.status);
  }
}
