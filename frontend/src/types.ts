export type RootCause =
  | "observation"
  | "edge_case"
  | "implementation"
  | "algorithm_gap"
  | "math_proof"
  | "time_management";

export type ItemSource = "auto_contest" | "auto_practice" | "manual" | "companion";
export type ItemStatus = "to_upsolve" | "reviewing" | "mastered" | "archived";
export type ProblemPlatform =
  | "codeforces"
  | "codeforces_gym"
  | "atcoder"
  | "cses"
  | "tlx"
  | "other";
export type HintType = "observation" | "key_idea" | "complexity" | "solution_outline";
export type ReviewMode = "mental" | "full_code";

export interface UpsolveItem {
  id: number;
  problem_id: number;
  platform: ProblemPlatform;
  external_id: string | null;
  contest_id: number | null;
  problem_index: string | null;
  code: string;
  name: string;
  rating: number | null;
  group_name: string | null;
  time_limit_ms: number | null;
  memory_limit_mb: number | null;
  url: string;
  source: ItemSource;
  status: ItemStatus;
  root_cause: RootCause | null;
  pitfall_note: string;
  contest_attempted_at: string | null;
  first_ac_at: string | null;
  tags: string[];
  sr_repetitions: number;
  sr_interval_days: number;
  sr_ease_factor: number;
  sr_lapses: number;
  last_reviewed_at: string | null;
  next_due_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProblemHint {
  id: number;
  upsolve_item_id: number;
  hint_order: number;
  hint_type: HintType;
  content: string;
}

export interface QueueItem extends UpsolveItem {
  priority_score: number;
  overdue_days: number;
  hints: ProblemHint[];
}

export interface DailyQueue {
  daily_review_cap: number;
  reviewed_today: number;
  remaining_quota: number;
  total_due: number;
  items: QueueItem[];
}

export interface ReviewPayload {
  review_mode: ReviewMode;
  quality_raw: number;
  hints_used: number;
  used_solution_outline: boolean;
  solve_minutes: number | null;
  notes: string;
}

export interface ReviewResult {
  review_log_id: number;
  item: UpsolveItem;
  quality_raw: number;
  quality_eff: number;
  prev_interval_days: number;
  new_interval_days: number;
  prev_ease_factor: number;
  new_ease_factor: number;
  next_due_at: string;
  suggest_mastered: boolean;
}

export interface IntervalPreviewEntry {
  quality_raw: number;
  quality_eff: number;
  interval_days: number;
  ease_factor: number;
  is_lapse: boolean;
  suggest_mastered: boolean;
}

export interface IntervalPreviewResponse {
  item_id: number;
  review_mode: ReviewMode;
  hints_used: number;
  used_solution_outline: boolean;
  previews: IntervalPreviewEntry[];
}

export interface UndoReviewResponse {
  reverted_log_id: number;
  reverted_at: string;
  item: UpsolveItem;
}

export type ReviewCardPhase = "thinking" | "grading" | "submitting";

export interface CreateItemPayload {
  url: string;
  name: string | null;
  rating: number | null;
  root_cause: RootCause | null;
  pitfall_note: string;
}

export interface SyncState {
  handle: string;
  current_rating: number | null;
  last_submission_id: number;
  daily_review_cap: number;
  target_rating: number | null;
  last_synced_at: string | null;
  last_catalog_synced_at: string | null;
}

export interface SyncResult {
  handle: string;
  current_rating: number | null;
  last_submission_id: number;
  last_synced_at: string;
  fetched_submissions: number;
  new_submissions: number;
  new_upsolve_items: number;
  updated_ratings: number;
  newly_ac_count: number;
}

export interface HealthStatus {
  status: "ok";
  database: "ok";
}

export interface ItemFilters {
  status: ItemStatus | "";
  source: ItemSource | "";
  root_cause: RootCause | "";
  tag: string;
  min_rating: string;
  max_rating: string;
}

export const EMPTY_FILTERS: ItemFilters = {
  status: "",
  source: "",
  root_cause: "",
  tag: "",
  min_rating: "",
  max_rating: "",
};

export interface RootCauseStat {
  root_cause: RootCause | null;
  count: number;
}

export interface WeakTagStat {
  tag: string;
  unresolved_count: number;
  total_lapses: number;
}

export interface StatusCounts {
  to_upsolve: number;
  reviewing: number;
  mastered: number;
  archived: number;
}

export interface AnalyticsSummary {
  total_items: number;
  reviews_last_7_days: number;
  status_counts: StatusCounts;
  root_cause_counts: RootCauseStat[];
  top_weak_tags: WeakTagStat[];
  available_tags: string[];
}

export type RatingBand =
  | "lt_1200"
  | "1200_1399"
  | "1400_1599"
  | "1600_1799"
  | "1800_1999"
  | "gte_2000"
  | "unrated";

export type ConfidenceLevel = "none" | "low" | "medium" | "high";
export type DominantVerdict = "WA" | "TLE" | "RE" | "MLE";
export type HeatmapMode = "submissions" | "hybrid";
export type HeatmapMetric =
  | "weakness"
  | "solve_rate"
  | "solved"
  | "wa"
  | "tle"
  | "re"
  | "mle";

export interface HeatmapCell {
  tag: string;
  rating_band: RatingBand;
  total_items: number;
  to_upsolve_count: number;
  review_count: number;
  lapse_count: number;
  smoothed_lapse_rate: number;
  smoothed_quality_deficit: number;
  backlog_pressure: number;
  weakness_score: number;
  confidence: ConfidenceLevel;
}

export interface WeaknessHeatmapResponse {
  window_days: number | null;
  alpha: number;
  prior_lapse_rate: number;
  prior_quality_deficit: number;
  rating_bands: RatingBand[];
  tags: string[];
  cells: HeatmapCell[];
}

export interface HeatmapCellDetailResponse {
  tag: string;
  rating_band: RatingBand;
  window_days: number | null;
  root_cause_counts: RootCauseStat[];
  items: UpsolveItem[];
}

export interface SubmissionHeatmapCell {
  tag: string;
  rating_band: RatingBand;
  solved: number;
  attempted: number;
  unsolved: number;
  wa_cnt: number;
  tle_cnt: number;
  re_cnt: number;
  mle_cnt: number;
  solve_rate_pct: number;
  smoothed_unsolved: number;
  smoothed_error: number;
  weakness_score: number;
  submission_weakness_score: number;
  relative_weakness: number;
  dominant_verdict: DominantVerdict | null;
  confidence: "low" | "medium" | "high";
}

export interface TagWeaknessSummary {
  tag: string;
  relative_score: number;
  solved: number;
  attempted: number;
  solve_rate_pct: number;
  dominant_verdict: DominantVerdict | null;
  weakest_band: RatingBand;
}

export interface SubmissionHeatmapResponse {
  handle: string | null;
  contest_only: number;
  window_days: number | null;
  mode: HeatmapMode;
  alpha: number;
  prior_unsolved_rate: number;
  prior_error_score: number;
  total_attempted_unique: number;
  total_solved_unique: number;
  rating_bands: RatingBand[];
  tags: string[];
  tag_summaries: TagWeaknessSummary[];
  cells: SubmissionHeatmapCell[];
}

export interface SubmissionHeatmapProblem {
  problem_id: number;
  code: string;
  name: string;
  rating: number | null;
  url: string;
  is_solved: boolean;
  wa_cnt: number;
  tle_cnt: number;
  re_cnt: number;
  mle_cnt: number;
  in_upsolve: boolean;
  upsolve_item_id: number | null;
  status: ItemStatus | null;
}

export interface SubmissionHeatmapCellDetailResponse {
  tag: string;
  rating_band: RatingBand;
  contest_only: number;
  window_days: number | null;
  solved: number;
  attempted: number;
  unsolved: number;
  wa_cnt: number;
  tle_cnt: number;
  re_cnt: number;
  mle_cnt: number;
  problems: SubmissionHeatmapProblem[];
}

export const RATING_BAND_LABELS: Record<RatingBand, string> = {
  lt_1200: "<1200",
  "1200_1399": "1200–1399",
  "1400_1599": "1400–1599",
  "1600_1799": "1600–1799",
  "1800_1999": "1800–1999",
  gte_2000: "2000+",
  unrated: "Unrated",
};

export const RATING_BAND_RANGES: Record<RatingBand, { min: string; max: string }> = {
  lt_1200: { min: "", max: "1199" },
  "1200_1399": { min: "1200", max: "1399" },
  "1400_1599": { min: "1400", max: "1599" },
  "1600_1799": { min: "1600", max: "1799" },
  "1800_1999": { min: "1800", max: "1999" },
  gte_2000: { min: "2000", max: "" },
  unrated: { min: "", max: "" },
};

export const SOURCE_LABELS: Record<ItemSource, string> = {
  auto_contest: "Auto Contest",
  auto_practice: "Auto Practice",
  manual: "Manual",
  companion: "Companion",
};

export const PLATFORM_LABELS: Record<ProblemPlatform, string> = {
  codeforces: "Codeforces",
  codeforces_gym: "CF Gym",
  atcoder: "AtCoder",
  cses: "CSES",
  tlx: "TLX",
  other: "Other",
};

export interface CompanionStatus {
  enabled: boolean;
  running: boolean;
  port: number;
  last_captured_at: string | null;
  total_captured: number;
  last_error: string | null;
}

export interface CompanionProblemEvent {
  item_id: number;
  problem_id: number;
  platform: ProblemPlatform;
  external_id: string;
  name: string;
  group_name: string | null;
  url: string;
  batch_id: string;
  batch_size: number;
  created: boolean;
  captured_at: string;
}

export interface CatalogSyncResult {
  status: "synced" | "cached";
  problems_cached: number;
  tags_cached: number;
  enriched_problems: number;
  last_catalog_synced_at: string;
}

export interface PassedTestBucket {
  bucket: "test_1" | "early_2_5" | "mid_6_15" | "late_16_plus";
  label: string;
  count: number;
}

export interface SolveSpeedBandStat {
  rating_band: RatingBand;
  solve_count: number;
  median_minutes: number;
}

export interface CoverageGapItem {
  tag: string;
  catalog_count: number;
  ac_count: number;
  target_count: number;
  tag_freq_weight: number;
  coverage_gap: number;
}

export interface DiagnosticsResponse {
  rating_base: number;
  rating_max: number;
  catalog_count: number;
  last_catalog_synced_at: string | null;
  avg_attempts_before_ac: number | null;
  wa_with_test_count: number;
  passed_test_buckets: PassedTestBucket[];
  solve_speed_by_band: SolveSpeedBandStat[];
  coverage_gaps: CoverageGapItem[];
}

export type RecommendationMode = "weakness_attack" | "speed_drill" | "stretch" | "mashup";
export type RecommendationStatus =
  | "suggested"
  | "accepted"
  | "skipped"
  | "snoozed"
  | "completed";
export type RecommendationAction = "accept" | "skip" | "snooze" | "reroll";

export interface RecommendationItem {
  id: number;
  contest_id: number;
  problem_index: string;
  code: string;
  name: string;
  rating: number | null;
  solved_count: number;
  url: string;
  mode: RecommendationMode;
  score: number;
  reasons: string[];
  tags: string[];
  status: RecommendationStatus;
  skip_reason: string | null;
  snooze_until: string | null;
  created_at: string;
}

export interface RecommendationListResponse {
  rating_base: number;
  target_rating: number;
  catalog_count: number;
  items: RecommendationItem[];
}

export interface RecommendationActionResponse {
  recommendation: RecommendationItem;
  added_item_id: number | null;
  replacement: RecommendationItem | null;
}

export const RECOMMENDATION_MODE_LABELS: Record<RecommendationMode, string> = {
  weakness_attack: "Weakness Attack",
  speed_drill: "Speed Drill",
  stretch: "Blind Spot / Stretch",
  mashup: "Mashup",
};

export type SessionType = "speed_drill" | "mashup" | "virtual_contest";

export interface SessionProblemRef {
  contest_id: number;
  index: string;
  name: string;
  rating: number | null;
  url: string;
  solved: boolean;
}

export interface TrainingSession {
  id: number;
  title: string;
  session_type: SessionType;
  duration_min: number;
  started_at: string | null;
  ended_at: string | null;
  problem_refs: SessionProblemRef[];
  reflection: string;
}

export const SESSION_TYPE_LABELS: Record<SessionType, string> = {
  speed_drill: "Speed Drill",
  mashup: "Mini-Mashup",
  virtual_contest: "Virtual Contest",
};

export type NoteCategory = "pattern" | "lemma" | "pitfall" | "template";

export interface ConceptNote {
  id: number;
  title: string;
  tag: string;
  category: NoteCategory;
  content_md: string;
  updated_at: string;
}

export const NOTE_CATEGORY_LABELS: Record<NoteCategory, string> = {
  pattern: "Pattern",
  lemma: "Lemma",
  pitfall: "Pitfall",
  template: "Template",
};

export const ROOT_CAUSE_OPTIONS: { value: RootCause; label: string }[] = [
  { value: "observation", label: "Observation" },
  { value: "edge_case", label: "Edge Case" },
  { value: "implementation", label: "Implementation" },
  { value: "algorithm_gap", label: "Algorithm Gap" },
  { value: "math_proof", label: "Math Proof" },
  { value: "time_management", label: "Time Management" },
];

export const ROOT_CAUSE_LABELS: Record<RootCause, string> = {
  observation: "Observation",
  edge_case: "Edge Case",
  implementation: "Implementation",
  algorithm_gap: "Algorithm Gap",
  math_proof: "Math Proof",
  time_management: "Time Management",
};

export const STATUS_LABELS: Record<ItemStatus, string> = {
  to_upsolve: "To Upsolve",
  reviewing: "Reviewing",
  mastered: "Mastered",
  archived: "Archived",
};

export const HINT_TYPE_OPTIONS: { value: HintType; label: string; helper: string }[] = [
  { value: "observation", label: "Observation", helper: "Initial direction or small pattern without spoiling the core idea" },
  { value: "key_idea", label: "Key Idea", helper: "Data structure, DP state, or core lemma" },
  { value: "complexity", label: "Complexity", helper: "Target complexity or memory/64-bit bounds" },
  { value: "solution_outline", label: "Solution Outline", helper: "Full solution summary (last resort)" },
];

export const HINT_TYPE_LABELS: Record<HintType, string> = {
  observation: "Observation",
  key_idea: "Key Idea",
  complexity: "Complexity",
  solution_outline: "Solution Outline",
};

export const QUALITY_OPTIONS: { score: number; short: string; detail: string }[] = [
  { score: 0, short: "0", detail: "Complete blank, could not recall the approach." },
  { score: 1, short: "1", detail: "Only recognized the idea after opening the solution outline." },
  { score: 2, short: "2", detail: "Stuck on the core observation or failed main cases." },
  { score: 3, short: "3", detail: "Found the main direction, but needed 1 hint or missed an edge case." },
  { score: 4, short: "4", detail: "Solved smoothly without hints with minor hesitation or debugging." },
  { score: 5, short: "5", detail: "Clean recall without hints, including complexity and pitfalls." },
];

export interface UpcomingContest {
  id: number;
  name: string;
  contest_type: string;
  phase: "BEFORE" | "CODING";
  duration_seconds: number;
  start_time_seconds: number;
  start_time_iso: string;
  end_time_iso: string;
  relative_time_seconds: number | null;
  url: string;
  google_calendar_url: string;
}

export interface UpcomingContestsResponse {
  contests: UpcomingContest[];
  cached: boolean;
  fetched_at: string;
}

export interface RecentContest {
  id: number;
  name: string;
  phase: string;
  start_time_seconds: number;
  start_time_iso: string;
  duration_seconds: number;
  url: string;
}

export interface NearbyRatingPrediction {
  rank: number;
  handle: string;
  points: number;
  old_rating: number;
  predicted_delta: number;
  predicted_new_rating: number;
  is_target: boolean;
}

export interface RatingPrediction {
  contest_id: number;
  contest_name: string;
  phase: string;
  handle: string;
  rank: number;
  points: number;
  penalty: number;
  total_participants: number;
  old_rating: number;
  predicted_delta: number;
  predicted_new_rating: number;
  seed: number;
  performance: number;
  is_new_user: boolean;
  is_official: boolean;
  nearby_standings: NearbyRatingPrediction[];
}
