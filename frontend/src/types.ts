export type RootCause =
  | "observation"
  | "edge_case"
  | "implementation"
  | "algorithm_gap"
  | "math_proof"
  | "time_management";

export type ItemSource = "auto_contest" | "auto_practice" | "manual";
export type ItemStatus = "to_upsolve" | "reviewing" | "mastered" | "archived";
export type HintType = "observation" | "key_idea" | "complexity" | "solution_outline";
export type ReviewMode = "mental" | "full_code";

export interface UpsolveItem {
  id: number;
  problem_id: number;
  contest_id: number;
  problem_index: string;
  code: string;
  name: string;
  rating: number | null;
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
  last_synced_at: string | null;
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

export const SOURCE_LABELS: Record<ItemSource, string> = {
  auto_contest: "Auto Contest",
  auto_practice: "Auto Practice",
  manual: "Manual",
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
