// The token radar's model (radar-6): one snapshot of the protocol universe in, one ranked board out.
//
// The board covers every protocol the snapshot's watchlist rule keeps, plus every other pre-token
// protocol that passes the same rule below the floor: the radar is complete over the eligible
// pre-token universe, never capped by TVL. Wrapped, staked and bridged products of tokens that
// already trade are left out entirely, as are exchanges and versioned pools: a board about tokens
// that do not exist yet must not rank a token that already trades under another name.
//
// Radar 6 keeps Radar 5's statistics and sharpens how the evidence is stated: odds quality is
// reported as Brier improvement against the base rate under both validations, interval honesty
// leads with the near-nominal leave-one-out coverage (the walk-forward figures stay stated in the
// detail view and README), farm verdicts are computed at two tickets ($5,000 and $25,000) because
// a pro-rata share grows with the ticket, and bootstrap rank stability is summarised as each
// row's top-10 share across the 200 refits. The value model is calibrated only on standalone traded
// tokens (the board's own exclusions applied to live-token protocols, so bridge and staking
// wrappers cannot distort the fit). Candidate terms are tested in a pre-declared order and kept
// only if they improve BOTH held-out tests: walk-forward (older tokens price newer ones) and
// leave-one-out, measured as mean absolute log error and reported as a typical miss multiple.
// Category enters as ridge-shrunk effects tested jointly after the scale curve. Token odds come
// from a fitted logit over dated peers: a term is kept only if it improves both ten-fold and
// walk-forward Brier scores and its coefficient sign is stable in at least 90% of 200 bootstrap
// refits. Intervals are calibrated from held-out residuals (P25-P75 and P10-P90 with measured
// coverage), rank ranges come from 200 bootstrap refits of both models, and farm economics are
// pro-rata: a stated drop pool shared by deposit share, netted against itemised fees and a
// T-bill benchmark to a FARM / THIN / SKIP verdict. Every number the dashboard prints is computed
// here from the snapshot; nothing in the ranking is an asserted constant.
//
//   launch     = tvl_usd x fitted ratio, log ratio = intercept + sum of kept coefficients
//                x (feature - calibration mean) + ridge category effect; the scale feature is
//                winsorised to the calibration set's own log10-TVL range, never extrapolated
//   odds       = sigmoid(intercept + sum of kept standardised logit terms) over dated peers
//   expected   = launch x odds; the board ranks by expected when the odds model beats the base
//                rate on both held-out Brier tests, else by launch value
//   interval   = value x exp(held-out residual quantile); coverage measured, never assumed
//   farm       = expected x drop share (ticket / (TVL + ticket)) minus fees and T-bill cost
//
// Each row also carries risk flags and a confidence tier derived from its own record. No protocol
// name is ever special-cased: the same function scores every row.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's stated constants: test design, interval and farm-economics assumptions only.
 *  Every value and odds coefficient is fitted from the snapshot, never taken from here. */
export interface ModelConstants {
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  /** Age in days at which the candidate launch-window shape peaks. */
  maturity_peak_days: number;
  maturity_fade_days: number;
  maturity_late_floor: number;
  breadth_max_chains: number;
  unknown_age_days: number;
  /** Smoothing strength for category token shares: pseudo-counts at the base rate. */
  odds_smoothing_k: number;
  /** Ridge penalty on value-model category effects. */
  category_ridge_lambda: number;
  /** Ridge penalty on standardised odds-logit coefficients. */
  odds_ridge_lambda: number;
  /** Assumed airdrop pool as a share of launch value, for farm economics. */
  drop_pct: number;
  /** Default farm ticket in USD; the sandbox varies it. */
  ticket_usd: number;
  /** Large farm ticket in USD: verdicts are also stated at this size, since a pro-rata share grows with the ticket. */
  ticket_usd_large: number;
  /** T-bill benchmark rate per year, for farm economics. */
  tbill_rate_annual: number;
  /** Net $/hour at or above which a positive-net farm is a FARM rather than THIN. */
  verdict_farm_per_hour: number;
  /** Rotation offset for the shuffled-growth placebo column. */
  placebo_rotation: number;
  /** Bootstrap refits for coefficient stability and rank ranges. */
  bootstrap_reps: number;
  /** Fixed bootstrap seed: the program is deterministic. */
  bootstrap_seed: number;
}

export const MODEL: ModelConstants = {
  growth_floor: -50,
  growth_cap: 150,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_peak_days: 730,
  maturity_fade_days: 1460,
  maturity_late_floor: 0.75,
  breadth_max_chains: 5,
  unknown_age_days: 365,
  odds_smoothing_k: 8,
  category_ridge_lambda: 4,
  odds_ridge_lambda: 1,
  drop_pct: 0.07,
  ticket_usd: 5000,
  ticket_usd_large: 25000,
  tbill_rate_annual: 0.05,
  verdict_farm_per_hour: 15,
  placebo_rotation: 37,
  bootstrap_reps: 200,
  bootstrap_seed: 20261114,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-6';

/** One candidate value term's held-out test: fitted value, both errors, and the keep/drop verdict. */
export interface TermTest {
  term: string;
  label: string;
  /** Fitted coefficient (log-ratio units per feature unit), or null for the category block. */
  coef: number | null;
  fitted: string;
  /** Walk-forward typical miss (exp of mean absolute log error) with the term added. */
  walk_miss_x: number;
  /** Leave-one-out typical miss with the term added. */
  loo_miss_x: number;
  /** The model without the term, on the same two tests. */
  base_walk_miss_x: number;
  base_loo_miss_x: number;
  walk_rmse: number;
  loo_rmse: number;
  kept: boolean;
  note: string;
}

/** Calibrated interval quantiles and their measured coverage. */
export interface IntervalResult {
  q10: number;
  q25: number;
  q75: number;
  q90: number;
  walk_cov50: number;
  walk_cov80: number;
  walk_n: number;
  loo_cov50: number;
  loo_cov80: number;
}

/** The fitted value model: every coefficient, both held-out errors, and the winsorising range. */
export interface FitResult {
  /** Standalone traded tokens in the calibration set. */
  calibration_count: number;
  /** Live-token protocols before the standalone exclusions. */
  live_token_count: number;
  dated_count: number;
  /** Median market-cap-to-TVL ratio over the calibration set (the flat baseline). */
  flat_median: number;
  flat_walk_miss_x: number;
  flat_loo_miss_x: number;
  flat_walk_rmse: number;
  flat_loo_rmse: number;
  /** Fitted intercept on log ratio. */
  intercept: number;
  /** Kept feature coefficients by feature name; dropped features are absent (coefficient zero). */
  coefficients: Record<string, number>;
  /** Calibration-mean centre per kept feature. */
  centers: Record<string, number>;
  /** Whether the ridge category block passed both tests. */
  category_kept: boolean;
  category_effects: Record<string, number>;
  category_lambda: number;
  scale_min_log10: number;
  scale_max_log10: number;
  model_walk_miss_x: number;
  model_loo_miss_x: number;
  model_walk_rmse: number;
  model_loo_rmse: number;
  tests: TermTest[];
  interval: IntervalResult;
  bootstrap: { reps: number; seed: number; coef_se: Record<string, number>; sign_stability: Record<string, number> };
}

/** A smoothed token-recorded rate for one peer group. */
export interface OddsRate {
  rate: number;
  n: number;
  token_recorded: number;
}

/** One candidate odds term's held-out test. */
export interface OddsTermTest {
  term: string;
  label: string;
  coef: number;
  tenfold_brier: number;
  walk_brier: number;
  base_tenfold_brier: number;
  base_walk_brier: number;
  sign_stability: number;
  kept: boolean;
  note: string;
}

/** The token-odds model: a fitted logit over dated peers, with held-out Brier scores. */
export interface OddsResult {
  peers: number;
  token_recorded: number;
  base_rate: number;
  smoothing_k: number;
  intercept: number;
  /** Standardised coefficients by feature name; dropped features are absent. */
  coefficients: Record<string, number>;
  centers: Record<string, number>;
  scales: Record<string, number>;
  /** Smoothed category token shares the cat_share feature reads. */
  category_shares: Record<string, OddsRate>;
  growth_median: number;
  age_rates: Record<string, OddsRate>;
  category_rates: Record<string, OddsRate>;
  brier_base_tenfold: number;
  brier_model_tenfold: number;
  brier_base_walk: number;
  brier_model_walk: number;
  tests: OddsTermTest[];
  year_table: { year: string; n: number; token: number; rate: number }[];
  /** 'expected' when the odds model beats the base rate on both Brier tests, else 'value'. */
  ranking_key: 'expected' | 'value';
  ranking_reason: string;
}

/** One row's farm economics: pro-rata drop share netted against fees and the T-bill benchmark. */
export interface FarmEcon {
  ticket_usd: number;
  hold_days: number;
  gas_usd: number;
  slippage_usd: number;
  bridge_usd: number;
  opp_cost_usd: number;
  total_cost_usd: number;
  drop_pool_usd: number;
  /** Deposit share ticket / (TVL + ticket). */
  share: number;
  allocation_usd: number;
  expected_gross_usd: number;
  net_usd: number;
  hours: number;
  per_hour_usd: number;
  /** Ticket at which expected gross covers costs, or null when no ticket up to 10x TVL does. */
  break_even_ticket_usd: number | null;
  /** Odds that would break even at the default ticket (above 1 means unreachable). */
  break_even_odds: number;
  verdict: 'FARM' | 'THIN' | 'SKIP';
  /** The same pro-rata economics at the large ticket: a bigger deposit buys a bigger share. */
  farm_large: FarmEconLarge;
}

/** Farm economics at the large ticket, summarised: share, gross, costs, net, rate, verdict. */
export interface FarmEconLarge {
  ticket_usd: number;
  share: number;
  allocation_usd: number;
  expected_gross_usd: number;
  total_cost_usd: number;
  net_usd: number;
  per_hour_usd: number;
  verdict: 'FARM' | 'THIN' | 'SKIP';
}

/** How the snapshot's whole universe reconciles: ranked, live, or excluded, with nothing lost. */
export interface CoverageAudit {
  snapshot_protocols: number;
  ranked: number;
  watchlist_ranked: number;
  watchlist_total: number;
  live_token_set_aside: number;
  excluded_products: number;
  above_floor_early: number;
}

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  /** The ranking key: expected value when the odds model validated, else launch value. */
  implied_value_usd: number;
  /** Fitted value at launch, before odds. */
  launch_value_usd: number;
  /** Token odds from the fitted logit (0..1). */
  token_odds: number;
  /** Launch value x odds. */
  expected_value_usd: number;
  /** Calibrated P10-P90 interval on the ranking value (odds held at the point estimate). */
  implied_low_usd: number;
  implied_high_usd: number;
  /** Calibrated P25-P75 interval. */
  value_p25_usd: number;
  value_p75_usd: number;
  /** Bootstrap 5th-95th percentile rank range, expanded to bracket the base rank. */
  rank_best: number;
  rank_worst: number;
  /** Share of the 200 bootstrap refits in which this row ranked in the top 10 (0..1). */
  top10_share: number;
  /** True when the slug is on the snapshot's watchlist itself, never inferred from TVL. */
  on_watchlist: boolean;
  risk_flags: string[];
  confidence: 'high' | 'medium' | 'low';
  model: {
    fitted_multiple: number;
    scale_log10: number;
    category_effect: number;
    /** Multiplicative launch decomposition: base and one factor per kept term. */
    factors: Record<string, number>;
    /** Additive logit contributions per kept odds term. */
    odds_contrib: Record<string, number>;
    /** Nearest priced calibration peers, by slug. */
    peers: string[];
    growth_pct: number;
    age_days: number | null;
  };
  farm: FarmEcon;
  farm_summary: string;
  farm_steps: string[];
}

/** The dashboard's compact view of one row, with farm plans generated in the page. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  launch_value_usd: number;
  token_odds: number;
  expected_value_usd: number;
  implied_low_usd: number;
  implied_high_usd: number;
  value_p25_usd: number;
  value_p75_usd: number;
  rank_best: number;
  rank_worst: number;
  top10_share: number;
  on_watchlist: boolean;
  risk_flags: string[];
  confidence: 'high' | 'medium' | 'low';
  fitted_multiple: number;
  category_effect: number;
  factors: Record<string, number>;
  odds_contrib: Record<string, number>;
  peers: string[];
  farm: FarmEcon;
  farm_summary: string;
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** One calibration comp: a standalone traded token with the model's fitted ratio beside the market's. */
export interface CompRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number;
  ratio: number;
  predicted_ratio: number;
  residual: number;
  listed_at: string | null;
  change_7d: number | null;
  chains: number;
}

/** Everything the dashboard needs: the board, the comps, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  /** The snapshot's watchlist slugs themselves, so membership is never guessed from TVL. */
  watchlist_slugs: string[];
  fit: FitResult;
  odds: OddsResult;
  coverage: CoverageAudit;
  /** Bootstrap rank stability: how firmly the top of the board holds across the 200 refits. */
  rank_stability: { reps: number; top10_always: number; top10_mean_overlap: number; median_width: number };
  /** Exact dossier text bytes, filled by main.ts so the page can check the text budget live. */
  dossier_text_bytes?: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
  comps: CompRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const round2 = (n: number): number => Math.round(n * 100) / 100;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const logit = (x: number): number => Math.log(x / (1 - x));
const sigmoid = (x: number): number => 1 / (1 + Math.exp(-x));

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The launch-window factor for an age in days: rises from maturity_floor at listing to 1.0 at
 *  the peak, then fades toward maturity_late_floor over the fade window. */
export function maturityMultiplier(ageDays: number | null, model: ModelConstants): number {
  const age = ageDays ?? model.unknown_age_days;
  if (age <= model.maturity_peak_days) {
    return model.maturity_floor + (Math.max(age, 0) / model.maturity_peak_days) * model.maturity_range;
  }
  const faded = Math.min((age - model.maturity_peak_days) / model.maturity_fade_days, 1);
  return 1 - (1 - model.maturity_late_floor) * faded;
}

/** The median of a non-empty list, taken in sorted order. */
function median(values: number[]): number {
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** A quantile of a sorted list by linear interpolation (type 7). */
function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(lo + 1, sorted.length - 1);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

/** Deterministic RNG (mulberry32) for the fixed-seed bootstraps. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Resample indices with replacement, deterministically. */
function resample(n: number, rand: () => number): number[] {
  return Array.from({ length: n }, () => Math.floor(rand() * n));
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Categories whose products are a token that already trades, or an exchange: never ranked. */
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** Exchange names a protocol must not begin with (the watchlist's own rule). */
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** Whether a protocol is an excluded product: a wrapped, staked or bridged token product, an
 *  exchange, or a versioned pool of another protocol. The board and the calibration set share
 *  this one rule. */
export function isExcludedProduct(p: SnapshotProtocol): boolean {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return true;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return true;
  if (EXCHANGE_PREFIXES.some((x) => p.name.startsWith(x))) return true;
  return VERSIONED.test(p.name);
}

/** Whether a protocol is one the board may rank: pre-token, and not an excluded product. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && !isExcludedProduct(p);
}

/** Whether a protocol calibrates the value model: a standalone traded token with a recorded
 *  market cap, under the same exclusions the board applies. */
function isCalibration(p: SnapshotProtocol): boolean {
  return p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && !isExcludedProduct(p);
}

/** Whether a protocol is a live-token protocol before the standalone exclusions. */
function isLiveToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && p.category !== 'CEX';
}

/** Candidate value features for one protocol, by name. The placebo is attached separately. */
function featureOf(name: string, p: SnapshotProtocol, age: number | null, model: ModelConstants): number {
  if (name === 'scale') return Math.log10(Math.max(p.tvl_usd, 1));
  if (name === 'growth') return clamp(finite(p.change_7d, 0), model.growth_floor, model.growth_cap) / 100;
  if (name === 'window') return maturityMultiplier(age, model);
  if (name === 'chains') return Math.max(0, Math.min(p.chains.length - 1, model.breadth_max_chains));
  return 0;
}

const VALUE_CANDIDATES: { name: string; label: string }[] = [
  { name: 'scale', label: 'Scale curve (log10 TVL)' },
  { name: 'category', label: 'Category effects (ridge, tested after scale)' },
  { name: 'growth', label: 'Weekly growth (clamped 7-day change)' },
  { name: 'window', label: 'Age launch-window shape' },
  { name: 'chains', label: 'Chain count (extra chains, capped at 5)' },
  { name: 'placebo', label: 'Placebo: growth column shuffled by fixed rotation' },
];

/** Solve a small linear system by Gauss-Jordan elimination with partial pivoting. */
function solveLinear(matrix: number[][], vector: number[]): number[] {
  const n = vector.length;
  const rows = matrix.map((row, i) => [...row, vector[i]!]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(rows[r]![col]!) > Math.abs(rows[pivot]![col]!)) pivot = r;
    const swap = rows[col]!;
    rows[col] = rows[pivot]!;
    rows[pivot] = swap;
    const pv = rows[col]![col]!;
    for (let j = col; j <= n; j++) rows[col]![j]! /= pv;
    for (let r = 0; r < n; r++) {
      if (r === col || rows[r]![col] === 0) continue;
      const f = rows[r]![col]!;
      for (let j = col; j <= n; j++) rows[r]![j]! -= f * rows[col]![j]!;
    }
  }
  return rows.map((row) => row[n]!);
}

interface LivePoint {
  p: SnapshotProtocol;
  y: number;
  age: number | null;
  features: Record<string, number>;
}

interface FittedValue {
  predict: (d: LivePoint) => number;
  intercept: number;
  coefficients: Record<string, number>;
  centers: Record<string, number>;
  categoryEffects: Record<string, number>;
  flat: number;
}

/** Fit log ratio = intercept + sum of coefficients x centred features + ridge category effects. */
function fitValueLinear(train: LivePoint[], features: string[], useCategory: boolean, model: ModelConstants): FittedValue {
  const flat = train.length > 0 ? median(train.map((d) => Math.exp(d.y))) : 0.25;
  const centers: Record<string, number> = {};
  for (const f of features) centers[f] = train.reduce((sum, d) => sum + d.features[f]!, 0) / Math.max(train.length, 1);
  const catCounts = new Map<string, number>();
  if (useCategory) for (const d of train) catCounts.set(d.p.category ?? 'Other', (catCounts.get(d.p.category ?? 'Other') ?? 0) + 1);
  const cats = useCategory ? [...catCounts.keys()].filter((c) => (catCounts.get(c) ?? 0) >= 3).sort() : [];
  const k = 1 + features.length + cats.length;
  const matrix: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const vector: number[] = new Array<number>(k).fill(0);
  const design = (d: LivePoint): number[] => [1, ...features.map((f) => d.features[f]! - centers[f]!), ...cats.map((c) => ((d.p.category ?? 'Other') === c ? 1 : 0))];
  for (const d of train) {
    const x = design(d);
    for (let i = 0; i < k; i++) {
      vector[i]! += x[i]! * d.y;
      for (let j = 0; j < k; j++) matrix[i]![j]! += x[i]! * x[j]!;
    }
  }
  for (let i = 0; i < k; i++) matrix[i]![i]! += i > features.length ? model.category_ridge_lambda : 1e-9;
  const coef = train.length > 0 ? solveLinear(matrix, vector) : new Array<number>(k).fill(0);
  const coefficients: Record<string, number> = {};
  features.forEach((f, i) => {
    coefficients[f] = coef[i + 1]!;
  });
  const categoryEffects: Record<string, number> = {};
  cats.forEach((c, i) => {
    categoryEffects[c] = coef[1 + features.length + i]!;
  });
  return {
    predict: (d) => coef[0]! + features.reduce((sum, f, i) => sum + coef[i + 1]! * (d.features[f]! - centers[f]!), 0) + (categoryEffects[d.p.category ?? 'Other'] ?? 0),
    intercept: coef[0]!,
    coefficients,
    centers,
    categoryEffects,
    flat,
  };
}

interface ValueErrors {
  walkMae: number;
  walkRmse: number;
  looMae: number;
  looRmse: number;
  walkN: number;
}

/** Held-out errors on both tests: walk-forward (older dated tokens price newer ones) and LOO. */
function valueErrors(points: LivePoint[], features: string[], useCategory: boolean, model: ModelConstants): ValueErrors {
  const mae = (errors: number[]): number => errors.reduce((sum, e) => sum + Math.abs(e), 0) / Math.max(errors.length, 1);
  const rmse = (errors: number[]): number => Math.sqrt(errors.reduce((sum, e) => sum + e * e, 0) / Math.max(errors.length, 1));
  const dated = points.filter((d) => d.p.listed_at !== null).slice().sort((a, b) => (a.p.listed_at! < b.p.listed_at! ? -1 : a.p.listed_at! > b.p.listed_at! ? 1 : a.p.slug < b.p.slug ? -1 : 1));
  const half = Math.floor(dated.length / 2);
  const walkFitted = fitValueLinear(dated.slice(0, half), features, useCategory, model);
  const walkErrors = dated.slice(half).map((d) => walkFitted.predict(d) - d.y);
  const looErrors: number[] = [];
  for (let i = 0; i < points.length; i++) {
    const fitted = fitValueLinear([...points.slice(0, i), ...points.slice(i + 1)], features, useCategory, model);
    looErrors.push(fitted.predict(points[i]!) - points[i]!.y);
  }
  return { walkMae: mae(walkErrors), walkRmse: rmse(walkErrors), looMae: mae(looErrors), looRmse: rmse(looErrors), walkN: walkErrors.length };
}

/**
 * Fit the value model on the standalone traded tokens. Candidates are tested in the pre-declared
 * order against the model built so far; a candidate is kept only if it lowers BOTH held-out
 * mean absolute log errors. The placebo (growth rotated by a fixed offset in slug order) is a
 * noise control: a sound procedure drops it.
 */
export function fitValueModel(snapshot: Snapshot, model: ModelConstants): FitResult {
  const calibration = snapshot.protocols.filter(isCalibration).slice().sort((a, b) => (a.slug < b.slug ? -1 : 1));
  const growthColumn = calibration.map((p) => featureOf('growth', p, null, model));
  const points: LivePoint[] = calibration.map((p, i) => {
    const age = ageDays(snapshot.as_of, p.listed_at);
    return {
      p,
      y: Math.log(p.mcap_usd! / p.tvl_usd),
      age,
      features: {
        scale: featureOf('scale', p, age, model),
        growth: growthColumn[i]!,
        window: featureOf('window', p, age, model),
        chains: featureOf('chains', p, age, model),
        placebo: growthColumn[(i + model.placebo_rotation) % Math.max(growthColumn.length, 1)] ?? 0,
      },
    };
  });
  const flatErrors = valueErrors(points, [], false, model);
  let keptFeatures: string[] = [];
  let categoryKept = false;
  let current = flatErrors;
  const tests: TermTest[] = [];
  for (const candidate of VALUE_CANDIDATES) {
    const trialFeatures = candidate.name === 'category' ? keptFeatures : [...keptFeatures, candidate.name];
    const trialCategory = candidate.name === 'category' ? true : categoryKept;
    const errors = valueErrors(points, trialFeatures, trialCategory, model);
    const kept = errors.walkMae < current.walkMae && errors.looMae < current.looMae;
    const fitted = fitValueLinear(points, trialFeatures, trialCategory, model);
    const coef = candidate.name === 'category' ? null : round4(fitted.coefficients[candidate.name] ?? 0);
    tests.push({
      term: candidate.name,
      label: candidate.label,
      coef,
      fitted: candidate.name === 'category' ? `${Object.keys(fitted.categoryEffects).length} ridge effects (lambda ${model.category_ridge_lambda})` : `coef ${coef}`,
      walk_miss_x: round4(Math.exp(errors.walkMae)),
      loo_miss_x: round4(Math.exp(errors.looMae)),
      base_walk_miss_x: round4(Math.exp(current.walkMae)),
      base_loo_miss_x: round4(Math.exp(current.looMae)),
      walk_rmse: round4(errors.walkRmse),
      loo_rmse: round4(errors.looRmse),
      kept,
      note:
        candidate.name === 'placebo'
          ? kept
            ? 'noise control kept: treat with suspicion'
            : 'noise control dropped, as it should be'
          : kept
            ? 'improves both held-out tests'
            : 'fails at least one held-out test: coefficient set to zero',
    });
    if (kept) {
      keptFeatures = trialFeatures;
      categoryKept = trialCategory;
      current = errors;
    }
  }
  const final = fitValueLinear(points, keptFeatures, categoryKept, model);
  // Held-out residuals of the kept model: LOO residuals give the interval quantiles and the
  // jackknife coverage; the walk-forward split gives the temporal coverage.
  const looResiduals: number[] = [];
  for (let i = 0; i < points.length; i++) {
    const fitted = fitValueLinear([...points.slice(0, i), ...points.slice(i + 1)], keptFeatures, categoryKept, model);
    looResiduals.push(points[i]!.y - fitted.predict(points[i]!));
  }
  const sortedResiduals = looResiduals.slice().sort((a, b) => a - b);
  const q10 = quantile(sortedResiduals, 0.1);
  const q25 = quantile(sortedResiduals, 0.25);
  const q75 = quantile(sortedResiduals, 0.75);
  const q90 = quantile(sortedResiduals, 0.9);
  let looCov50 = 0;
  let looCov80 = 0;
  for (let i = 0; i < looResiduals.length; i++) {
    const others = looResiduals.filter((_, j) => j !== i).slice().sort((a, b) => a - b);
    const r = looResiduals[i]!;
    if (r >= quantile(others, 0.25) && r <= quantile(others, 0.75)) looCov50 += 1;
    if (r >= quantile(others, 0.1) && r <= quantile(others, 0.9)) looCov80 += 1;
  }
  const dated = points.filter((d) => d.p.listed_at !== null).slice().sort((a, b) => (a.p.listed_at! < b.p.listed_at! ? -1 : a.p.listed_at! > b.p.listed_at! ? 1 : a.p.slug < b.p.slug ? -1 : 1));
  const half = Math.floor(dated.length / 2);
  const walkTrain = dated.slice(0, half);
  const walkFitted = fitValueLinear(walkTrain, keptFeatures, categoryKept, model);
  const trainResiduals = walkTrain.map((d) => d.y - walkFitted.predict(d)).slice().sort((a, b) => a - b);
  let walkCov50 = 0;
  let walkCov80 = 0;
  for (const d of dated.slice(half)) {
    const r = d.y - walkFitted.predict(d);
    if (r >= quantile(trainResiduals, 0.25) && r <= quantile(trainResiduals, 0.75)) walkCov50 += 1;
    if (r >= quantile(trainResiduals, 0.1) && r <= quantile(trainResiduals, 0.9)) walkCov80 += 1;
  }
  const walkN = Math.max(dated.length - half, 1);
  // Bootstrap coefficient stability for the kept model.
  const rand = rng(model.bootstrap_seed + 11);
  const bootCoefs: Record<string, number[]> = {};
  for (const f of keptFeatures) bootCoefs[f] = [];
  for (let rep = 0; rep < model.bootstrap_reps; rep++) {
    const sample = resample(points.length, rand).map((i) => points[i]!);
    const fitted = fitValueLinear(sample, keptFeatures, categoryKept, model);
    for (const f of keptFeatures) bootCoefs[f]!.push(fitted.coefficients[f] ?? 0);
  }
  const coefSe: Record<string, number> = {};
  const signStability: Record<string, number> = {};
  for (const f of keptFeatures) {
    const values = bootCoefs[f]!;
    const mean = values.reduce((sum, v) => sum + v, 0) / Math.max(values.length, 1);
    coefSe[f] = round4(Math.sqrt(values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / Math.max(values.length, 1)));
    const sign = Math.sign(final.coefficients[f] ?? 0);
    signStability[f] = round4(values.filter((v) => Math.sign(v) === sign).length / Math.max(values.length, 1));
  }
  const scaleValues = points.map((d) => d.features.scale!);
  const coefficients: Record<string, number> = {};
  const centers: Record<string, number> = {};
  for (const f of keptFeatures) {
    coefficients[f] = round4(final.coefficients[f]!);
    centers[f] = round4(final.centers[f]!);
  }
  const categoryEffects: Record<string, number> = {};
  if (categoryKept) for (const key of Object.keys(final.categoryEffects).sort()) categoryEffects[key] = round4(final.categoryEffects[key]!);
  return {
    calibration_count: calibration.length,
    live_token_count: snapshot.protocols.filter(isLiveToken).length,
    dated_count: dated.length,
    flat_median: round4(final.flat),
    flat_walk_miss_x: round4(Math.exp(flatErrors.walkMae)),
    flat_loo_miss_x: round4(Math.exp(flatErrors.looMae)),
    flat_walk_rmse: round4(flatErrors.walkRmse),
    flat_loo_rmse: round4(flatErrors.looRmse),
    intercept: round4(final.intercept),
    coefficients,
    centers,
    category_kept: categoryKept,
    category_effects: categoryEffects,
    category_lambda: model.category_ridge_lambda,
    scale_min_log10: round4(scaleValues.length > 0 ? Math.min(...scaleValues) : 0),
    scale_max_log10: round4(scaleValues.length > 0 ? Math.max(...scaleValues) : 0),
    model_walk_miss_x: round4(Math.exp(current.walkMae)),
    model_loo_miss_x: round4(Math.exp(current.looMae)),
    model_walk_rmse: round4(current.walkRmse),
    model_loo_rmse: round4(current.looRmse),
    tests,
    interval: {
      q10: round4(q10),
      q25: round4(q25),
      q75: round4(q75),
      q90: round4(q90),
      walk_cov50: round4(walkCov50 / walkN),
      walk_cov80: round4(walkCov80 / walkN),
      walk_n: walkN,
      loo_cov50: round4(looCov50 / Math.max(looResiduals.length, 1)),
      loo_cov80: round4(looCov80 / Math.max(looResiduals.length, 1)),
    },
    bootstrap: { reps: model.bootstrap_reps, seed: model.bootstrap_seed, coef_se: coefSe, sign_stability: signStability },
  };
}

/** The fitted launch value for one protocol: TVL times the fitted ratio, scale winsorised.
 *  Uses the stored (rounded) fit so the dashboard rebuilds the same launch row for row. */
export function launchValue(p: SnapshotProtocol, asOf: string, model: ModelConstants, fit: FitResult): { launch: number; multiple: number; scaleLog10: number; age: number | null; categoryEffect: number; factors: Record<string, number> } {
  const age = ageDays(asOf, p.listed_at);
  const scaleLog10 = clamp(Math.log10(Math.max(p.tvl_usd, 1)), fit.scale_min_log10, fit.scale_max_log10);
  const categoryEffect = fit.category_kept ? (fit.category_effects[p.category ?? 'Other'] ?? 0) : 0;
  let logRatio = fit.intercept + categoryEffect;
  const factors: Record<string, number> = { base: round4(Math.exp(fit.intercept)) };
  for (const name of Object.keys(fit.coefficients)) {
    const value = name === 'scale' ? scaleLog10 : featureOf(name, p, age, model);
    const contribution = fit.coefficients[name]! * (value - (fit.centers[name] ?? 0));
    logRatio += contribution;
    factors[name] = round4(Math.exp(contribution));
  }
  if (fit.category_kept) factors.category = round4(Math.exp(categoryEffect));
  const multiple = clamp(Math.exp(logRatio), 0.005, 2);
  return { launch: Math.max(1, Math.round(p.tvl_usd * multiple)), multiple: round4(multiple), scaleLog10: round4(scaleLog10), age, categoryEffect: round4(categoryEffect), factors };
}

/** Age bands for the odds context rates; unknown listing dates are their own band, never imputed. */
export function ageBand(age: number | null): string {
  if (age === null) return 'unknown';
  if (age < 180) return '<180d';
  if (age < 365) return '180-365d';
  if (age < 730) return '1-2y';
  if (age < 1460) return '2-4y';
  return '4y+';
}

/** Smoothed token-recorded rates by a grouping key: (recorded + k x base) / (n + k). */
function smoothedRates(protocols: SnapshotProtocol[], keyOf: (p: SnapshotProtocol) => string, base: number, k: number): Record<string, OddsRate> {
  const groups = new Map<string, { n: number; token: number }>();
  for (const p of protocols) {
    const key = keyOf(p);
    const group = groups.get(key) ?? { n: 0, token: 0 };
    group.n += 1;
    if (!isPreToken(p)) group.token += 1;
    groups.set(key, group);
  }
  const rates: Record<string, OddsRate> = {};
  for (const key of [...groups.keys()].sort()) {
    const group = groups.get(key)!;
    rates[key] = { rate: round4((group.token + k * base) / (group.n + k)), n: group.n, token_recorded: group.token };
  }
  return rates;
}

const ODDS_CANDIDATES: { name: string; label: string }[] = [
  { name: 'ln_age', label: 'ln age (days since listing)' },
  { name: 'cat_share', label: 'Category token share (smoothed, ridge)' },
  { name: 'ln_size', label: 'ln TVL size' },
  { name: 'growth', label: '7-day growth (clamped)' },
  { name: 'ln_chains', label: 'ln chain count' },
  { name: 'placebo', label: 'Placebo: growth shuffled by fixed rotation' },
];

interface OddsContext {
  base: number;
  catShares: Record<string, OddsRate>;
  growthMedian: number;
  placeboOf: Map<string, number>;
}

/** Raw (unstandardised) odds feature for one protocol under a training context. */
function oddsFeatureRaw(name: string, p: SnapshotProtocol, asOf: string, model: ModelConstants, ctx: OddsContext): number {
  if (name === 'ln_age') return Math.log((ageDays(asOf, p.listed_at) ?? model.unknown_age_days) + 30);
  if (name === 'cat_share') {
    const share = ctx.catShares[p.category ?? 'Other']?.rate ?? ctx.base;
    return logit(clamp(share, 0.01, 0.99)) - logit(clamp(ctx.base, 0.01, 0.99));
  }
  if (name === 'ln_size') return Math.log(Math.max(p.tvl_usd, 1));
  if (name === 'growth') return clamp(finite(p.change_7d, ctx.growthMedian), model.growth_floor, model.growth_cap) / 100;
  if (name === 'ln_chains') return Math.log(Math.max(p.chains.length, 1));
  if (name === 'placebo') return ctx.placeboOf.get(p.slug) ?? 0;
  return 0;
}

interface FittedOdds {
  predict: (p: SnapshotProtocol) => number;
  intercept: number;
  coefficients: Record<string, number>;
  centers: Record<string, number>;
  scales: Record<string, number>;
  ctx: OddsContext;
}

/** Fit the odds logit by ridge-penalised IRLS on standardised features. Deterministic. */
function fitOddsLogit(train: SnapshotProtocol[], features: string[], snapshot: Snapshot, model: ModelConstants, placeboOf: Map<string, number>): FittedOdds {
  const base = train.length > 0 ? train.filter((p) => !isPreToken(p)).length / train.length : 0.5;
  const growthValues = train.map((p) => p.change_7d).filter((v): v is number => v !== null);
  const ctx: OddsContext = {
    base,
    catShares: smoothedRates(train, (p) => p.category ?? 'Other', base, model.odds_smoothing_k),
    growthMedian: growthValues.length > 0 ? median(growthValues) : 0,
    placeboOf,
  };
  const raw = train.map((p) => features.map((f) => oddsFeatureRaw(f, p, snapshot.as_of, model, ctx)));
  const centers: Record<string, number> = {};
  const scales: Record<string, number> = {};
  features.forEach((f, j) => {
    const values = raw.map((row) => row[j]!);
    const mean = values.reduce((sum, v) => sum + v, 0) / Math.max(values.length, 1);
    const sd = Math.sqrt(values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / Math.max(values.length, 1));
    centers[f] = mean;
    scales[f] = sd > 1e-9 ? sd : 1;
  });
  const x = raw.map((row) => [1, ...row.map((v, j) => (v - centers[features[j]!]!) / scales[features[j]!]!)]);
  const y = train.map((p) => (isPreToken(p) ? 0 : 1));
  const k = features.length + 1;
  let beta: number[] = [logit(clamp(base, 0.01, 0.99)), ...features.map(() => 0)];
  for (let iter = 0; iter < 40; iter++) {
    const grad: number[] = new Array<number>(k).fill(0);
    const hess: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
    for (let i = 0; i < train.length; i++) {
      const z = x[i]!.reduce((sum, v, j) => sum + v * beta[j]!, 0);
      const prob = sigmoid(z);
      const w = Math.max(prob * (1 - prob), 1e-6);
      for (let a = 0; a < k; a++) {
        grad[a]! += x[i]![a]! * (y[i]! - prob);
        for (let b = 0; b < k; b++) hess[a]![b]! += x[i]![a]! * w * x[i]![b]!;
      }
    }
    for (let a = 1; a < k; a++) {
      grad[a]! -= model.odds_ridge_lambda * beta[a]!;
      hess[a]![a]! += model.odds_ridge_lambda;
    }
    const step = solveLinear(hess, grad);
    beta = beta.map((v, j) => v + step[j]!);
    if (Math.max(...step.map((v) => Math.abs(v))) < 1e-9) break;
  }
  const coefficients: Record<string, number> = {};
  features.forEach((f, j) => {
    coefficients[f] = beta[j + 1]!;
  });
  return {
    predict: (p) => {
      let z = beta[0]!;
      features.forEach((f, j) => {
        z += beta[j + 1]! * ((oddsFeatureRaw(f, p, snapshot.as_of, model, ctx) - centers[f]!) / scales[f]!);
      });
      return clamp(sigmoid(z), 0.01, 0.99);
    },
    intercept: beta[0]!,
    coefficients,
    centers,
    scales,
    ctx,
  };
}

/** Held-out Brier scores: ten-fold (slug order) and walk-forward (older peers price newer ones). */
function oddsBrier(peers: SnapshotProtocol[], features: string[], snapshot: Snapshot, model: ModelConstants, placeboOf: Map<string, number>): { tenfold: number; walk: number } {
  const brier = (pairs: { pred: number; y: number }[]): number => pairs.reduce((sum, pair) => sum + (pair.pred - pair.y) ** 2, 0) / Math.max(pairs.length, 1);
  const bySlugOrder = peers.slice().sort((a, b) => (a.slug < b.slug ? -1 : 1));
  const tenPairs: { pred: number; y: number }[] = [];
  for (let fold = 0; fold < 10; fold++) {
    const fitted = fitOddsLogit(bySlugOrder.filter((_, i) => i % 10 !== fold), features, snapshot, model, placeboOf);
    for (const p of bySlugOrder.filter((_, i) => i % 10 === fold)) tenPairs.push({ pred: fitted.predict(p), y: isPreToken(p) ? 0 : 1 });
  }
  const byDate = peers.slice().sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : a.listed_at! > b.listed_at! ? 1 : a.slug < b.slug ? -1 : 1));
  const half = Math.floor(byDate.length / 2);
  const walkFitted = fitOddsLogit(byDate.slice(0, half), features, snapshot, model, placeboOf);
  const walkPairs = byDate.slice(half).map((p) => ({ pred: walkFitted.predict(p), y: isPreToken(p) ? 0 : 1 }));
  return { tenfold: brier(tenPairs), walk: brier(walkPairs) };
}

/** Bootstrap sign stability of one candidate coefficient in a trial odds model. */
function oddsSignStability(peers: SnapshotProtocol[], features: string[], candidate: string, snapshot: Snapshot, model: ModelConstants, placeboOf: Map<string, number>): number {
  const full = fitOddsLogit(peers, features, snapshot, model, placeboOf);
  const sign = Math.sign(full.coefficients[candidate] ?? 0);
  if (sign === 0) return 0;
  const rand = rng(model.bootstrap_seed + 77);
  let matches = 0;
  for (let rep = 0; rep < model.bootstrap_reps; rep++) {
    const sample = resample(peers.length, rand).map((i) => peers[i]!);
    const fitted = fitOddsLogit(sample, features, snapshot, model, placeboOf);
    if (Math.sign(fitted.coefficients[candidate] ?? 0) === sign) matches += 1;
  }
  return matches / model.bootstrap_reps;
}

/**
 * Token odds from a fitted logit over dated peers (protocols with a listing date that pass the
 * board's exclusions). A term is kept only if it improves BOTH held-out Brier scores and its
 * coefficient sign is stable in at least 90% of bootstrap refits. The board ranks by expected
 * value only if the kept model beats the base rate on both tests.
 */
export function fitOdds(snapshot: Snapshot, model: ModelConstants): OddsResult {
  const peers = snapshot.protocols.filter((p) => p.listed_at !== null && !isExcludedProduct(p));
  const slugOrder = snapshot.protocols.slice().sort((a, b) => (a.slug < b.slug ? -1 : 1));
  const growthColumn = slugOrder.map((p) => clamp(finite(p.change_7d, 0), model.growth_floor, model.growth_cap) / 100);
  const placeboOf = new Map(slugOrder.map((p, i) => [p.slug, growthColumn[(i + model.placebo_rotation) % Math.max(growthColumn.length, 1)] ?? 0]));
  const baseBrier = oddsBrier(peers, [], snapshot, model, placeboOf);
  let keptFeatures: string[] = [];
  let current = baseBrier;
  const tests: OddsTermTest[] = [];
  for (const candidate of ODDS_CANDIDATES) {
    const trial = [...keptFeatures, candidate.name];
    const errors = oddsBrier(peers, trial, snapshot, model, placeboOf);
    const stability = oddsSignStability(peers, trial, candidate.name, snapshot, model, placeboOf);
    const kept = errors.tenfold < current.tenfold && errors.walk < current.walk && stability >= 0.9;
    const fitted = fitOddsLogit(peers, trial, snapshot, model, placeboOf);
    tests.push({
      term: candidate.name,
      label: candidate.label,
      coef: round4(fitted.coefficients[candidate.name] ?? 0),
      tenfold_brier: round4(errors.tenfold),
      walk_brier: round4(errors.walk),
      base_tenfold_brier: round4(current.tenfold),
      base_walk_brier: round4(current.walk),
      sign_stability: round4(stability),
      kept,
      note:
        candidate.name === 'placebo'
          ? kept
            ? 'noise control kept: treat with suspicion'
            : 'noise control dropped, as it should be'
          : kept
            ? 'improves both Brier tests, sign stable'
            : 'fails a Brier test or sign stability: coefficient set to zero',
    });
    if (kept) {
      keptFeatures = trial;
      current = errors;
    }
  }
  const final = fitOddsLogit(peers, keptFeatures, snapshot, model, placeboOf);
  const recorded = peers.filter((p) => !isPreToken(p)).length;
  const base = peers.length > 0 ? recorded / peers.length : 0.5;
  const validated = current.tenfold < baseBrier.tenfold && current.walk < baseBrier.walk;
  const years = new Map<string, { n: number; token: number }>();
  for (const p of peers) {
    const year = p.listed_at!.slice(0, 4);
    const entry = years.get(year) ?? { n: 0, token: 0 };
    entry.n += 1;
    if (!isPreToken(p)) entry.token += 1;
    years.set(year, entry);
  }
  const coefficients: Record<string, number> = {};
  const centers: Record<string, number> = {};
  const scales: Record<string, number> = {};
  for (const f of keptFeatures) {
    coefficients[f] = round4(final.coefficients[f]!);
    centers[f] = round4(final.centers[f]!);
    scales[f] = round4(final.scales[f]!);
  }
  return {
    peers: peers.length,
    token_recorded: recorded,
    base_rate: round4(base),
    smoothing_k: model.odds_smoothing_k,
    intercept: round4(final.intercept),
    coefficients,
    centers,
    scales,
    category_shares: final.ctx.catShares,
    growth_median: round4(final.ctx.growthMedian),
    age_rates: smoothedRates(peers, (p) => ageBand(ageDays(snapshot.as_of, p.listed_at)), base, model.odds_smoothing_k),
    category_rates: smoothedRates(peers, (p) => p.category ?? 'Other', base, model.odds_smoothing_k),
    brier_base_tenfold: round4(baseBrier.tenfold),
    brier_model_tenfold: round4(current.tenfold),
    brier_base_walk: round4(baseBrier.walk),
    brier_model_walk: round4(current.walk),
    tests,
    year_table: [...years.keys()].sort().map((year) => {
      const entry = years.get(year)!;
      return { year, n: entry.n, token: entry.token, rate: round4(entry.token / Math.max(entry.n, 1)) };
    }),
    ranking_key: validated ? 'expected' : 'value',
    ranking_reason: validated
      ? `odds logit Brier ${round4(current.tenfold)} / ${round4(current.walk)} beats base rate ${round4(baseBrier.tenfold)} / ${round4(baseBrier.walk)} on both held-out tests (ten-fold / walk-forward), so the board ranks by expected value (launch x odds)`
      : `odds logit Brier ${round4(current.tenfold)} / ${round4(current.walk)} does not beat base rate ${round4(baseBrier.tenfold)} / ${round4(baseBrier.walk)} on both held-out tests, so the board ranks by launch value`,
  };
}

/** One protocol's token odds under the stored (rounded) odds model, with its logit contributions. */
export function tokenOdds(p: SnapshotProtocol, snapshot: Snapshot, model: ModelConstants, odds: OddsResult): { odds: number; contrib: Record<string, number> } {
  const slugOrder = snapshot.protocols.slice().sort((a, b) => (a.slug < b.slug ? -1 : 1));
  const growthColumn = slugOrder.map((q) => clamp(finite(q.change_7d, 0), model.growth_floor, model.growth_cap) / 100);
  const at = slugOrder.findIndex((q) => q.slug === p.slug);
  const placeboOf = new Map([[p.slug, growthColumn[(at + model.placebo_rotation) % Math.max(growthColumn.length, 1)] ?? 0]]);
  const ctx: OddsContext = { base: odds.base_rate, catShares: odds.category_shares, growthMedian: odds.growth_median, placeboOf };
  let z = odds.intercept;
  const contrib: Record<string, number> = {};
  for (const name of Object.keys(odds.coefficients)) {
    const raw = oddsFeatureRaw(name, p, snapshot.as_of, model, ctx);
    const contribution = odds.coefficients[name]! * ((raw - (odds.centers[name] ?? 0)) / (odds.scales[name] ?? 1));
    z += contribution;
    contrib[name] = round4(contribution);
  }
  return { odds: round4(clamp(sigmoid(z), 0.01, 0.99)), contrib };
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** Pro-rata farm figures at one ticket: share, allocation, gross, itemised costs, net, rate. */
function farmAtTicket(p: SnapshotProtocol, hold: number, launch: number, odds: number, ticket: number, model: ModelConstants) {
  const weeks = hold / 7;
  const multi = p.chains.length >= 2;
  const gas = 12 + 2 * weeks + 6 + 4;
  const slippage = ticket * 0.001;
  const bridge = multi ? 3 + ticket * 0.0005 : 0;
  const opp = ticket * model.tbill_rate_annual * (hold / 365);
  const totalCost = gas + slippage + bridge + opp;
  const pool = launch * model.drop_pct;
  const share = ticket / (p.tvl_usd + ticket);
  const allocation = pool * share;
  const expectedGross = allocation * odds;
  const net = expectedGross - totalCost;
  const hours = 1.7 + weeks / 6;
  const perHour = net / hours;
  const verdict: FarmEcon['verdict'] = net > 0 ? (perHour >= model.verdict_farm_per_hour ? 'FARM' : 'THIN') : 'SKIP';
  return { gas, slippage, bridge, opp, totalCost, pool, share, allocation, expectedGross, net, hours, perHour, verdict };
}

/** Farm economics for one row at both stated tickets: pro-rata drop share netted against fees and
 *  the T-bill benchmark. The large ticket buys a larger share, so its verdict can differ. */
export function farmEconomics(p: SnapshotProtocol, age: number | null, launch: number, expected: number, odds: number, model: ModelConstants): FarmEcon {
  const ticket = model.ticket_usd;
  const hold = holdDaysFor(age);
  const weeks = hold / 7;
  const base = farmAtTicket(p, hold, launch, odds, ticket, model);
  const large = farmAtTicket(p, hold, launch, odds, model.ticket_usd_large, model);
  const fixedCost = 12 + 2 * weeks + 6 + 4 + (p.chains.length >= 2 ? 3 : 0);
  const variableRate = 0.001 + (p.chains.length >= 2 ? 0.0005 : 0) + model.tbill_rate_annual * (hold / 365);
  const netAt = (t: number): number => expected * model.drop_pct * (t / (p.tvl_usd + t)) - (fixedCost + variableRate * t);
  // Net rises while the marginal drop share beats the marginal cost, peaks where the two meet,
  // then falls as the T-bill cost scales with the ticket: break-even is the first root, if any.
  const peakTicket = Math.sqrt((expected * model.drop_pct * p.tvl_usd) / variableRate) - p.tvl_usd;
  let breakEvenTicket: number | null = null;
  if (peakTicket > 1 && netAt(peakTicket) > 0) {
    let lo = 1;
    let hi = peakTicket;
    for (let i = 0; i < 80; i++) {
      const mid = (lo + hi) / 2;
      if (netAt(mid) > 0) hi = mid;
      else lo = mid;
    }
    breakEvenTicket = round2((lo + hi) / 2);
  }
  return {
    ticket_usd: ticket,
    hold_days: hold,
    gas_usd: round2(base.gas),
    slippage_usd: round2(base.slippage),
    bridge_usd: round2(base.bridge),
    opp_cost_usd: round2(base.opp),
    total_cost_usd: round2(base.totalCost),
    drop_pool_usd: Math.round(base.pool),
    share: Math.round(base.share * 1e8) / 1e8,
    allocation_usd: round2(base.allocation),
    expected_gross_usd: round2(base.expectedGross),
    net_usd: round2(base.net),
    hours: round2(base.hours),
    per_hour_usd: round2(base.perHour),
    break_even_ticket_usd: breakEvenTicket,
    break_even_odds: round4(base.allocation > 0 ? base.totalCost / base.allocation : 1),
    verdict: base.verdict,
    farm_large: {
      ticket_usd: model.ticket_usd_large,
      share: Math.round(large.share * 1e8) / 1e8,
      allocation_usd: round2(large.allocation),
      expected_gross_usd: round2(large.expectedGross),
      total_cost_usd: round2(large.totalCost),
      net_usd: round2(large.net),
      per_hour_usd: round2(large.perHour),
      verdict: large.verdict,
    },
  };
}

/** Risk flags read off the protocol's own record: youth, volatility, shrinkage, thin chain
 *  spread and missing readings. A flag is a caution for the farmer, never a score input. */
export function riskFlags(p: SnapshotProtocol, age: number | null, onWatchlist: boolean, floorUsd: number): string[] {
  const flags: string[] = [];
  if (age !== null && age < 90) flags.push('young: tracked under 90 days');
  if (age === null) flags.push('listing date unknown');
  if (p.change_7d === null) flags.push('no 7-day growth reading');
  if (p.change_7d !== null && Math.abs(p.change_7d) >= 20) flags.push('volatile: 7-day move of 20% or more');
  if (p.change_7d !== null && p.change_7d <= -10) flags.push('shrinking: TVL down 10% or more this week');
  if (p.chains.length <= 1) flags.push('single chain');
  if (!onWatchlist && p.tvl_usd >= floorUsd) flags.push('above the floor but not on the watchlist: ranked as early radar');
  return flags;
}

/** How much weight the row's own readings can bear: settled, ordinary, or thin. */
export function confidenceFor(p: SnapshotProtocol, age: number | null, flags: string[]): 'high' | 'medium' | 'low' {
  const thin = flags.some((f) => f.startsWith('young') || f.startsWith('volatile') || f.startsWith('no 7-day') || f.startsWith('listing date'));
  if (thin) return 'low';
  if (age !== null && age >= 365 && p.chains.length >= 2 && p.change_7d !== null && Math.abs(p.change_7d) < 20) return 'high';
  return 'medium';
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The headline sentence's figures: how many watchlist slugs, how many rows, how many live protocols. */
export interface BoardSummary {
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
}

/** Calibration comps with fitted ratios, for the dashboard's evidence page and nearest-peer tables. */
export function compRows(snapshot: Snapshot, model: ModelConstants, fit: FitResult): CompRow[] {
  return snapshot.protocols
    .filter(isCalibration)
    .map((p) => {
      const launched = launchValue(p, snapshot.as_of, model, fit);
      const ratio = p.mcap_usd! / p.tvl_usd;
      return {
        slug: p.slug,
        name: p.name,
        category: p.category,
        tvl_usd: p.tvl_usd,
        mcap_usd: p.mcap_usd!,
        ratio: round4(ratio),
        predicted_ratio: launched.multiple,
        residual: round4(Math.log(ratio / launched.multiple)),
        listed_at: p.listed_at,
        change_7d: p.change_7d,
        chains: p.chains.length,
      };
    })
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));
}

/** Nearest priced peers for one board row: calibration comps closest in log TVL, same category first. */
function nearestPeers(p: SnapshotProtocol, comps: CompRow[]): string[] {
  const scale = Math.log10(Math.max(p.tvl_usd, 1));
  return comps
    .map((c) => ({ slug: c.slug, distance: Math.abs(Math.log10(Math.max(c.tvl_usd, 1)) - scale) + (c.category === p.category ? 0 : 0.75) }))
    .sort((a, b) => a.distance - b.distance || (a.slug < b.slug ? -1 : 1))
    .slice(0, 5)
    .map((c) => c.slug);
}

/** Bootstrap rank ranges: refit both kept models on resampled calibration tokens and peers,
 *  re-rank the board, and take the 5th-95th percentile rank per row. Also records each row's
 *  top-10 share across refits and the mean overlap between each refit's top 10 and the board's. */
function bootstrapRanks(snapshot: Snapshot, model: ModelConstants, fit: FitResult, odds: OddsResult, rows: { p: SnapshotProtocol; rank: number }[]): { ranges: Map<string, { best: number; worst: number; top10Share: number }>; top10MeanOverlap: number } {
  const calibration = snapshot.protocols.filter(isCalibration).slice().sort((a, b) => (a.slug < b.slug ? -1 : 1));
  const growthColumn = calibration.map((p) => featureOf('growth', p, null, model));
  const points: LivePoint[] = calibration.map((p, i) => {
    const age = ageDays(snapshot.as_of, p.listed_at);
    return {
      p,
      y: Math.log(p.mcap_usd! / p.tvl_usd),
      age,
      features: {
        scale: featureOf('scale', p, age, model),
        growth: growthColumn[i]!,
        window: featureOf('window', p, age, model),
        chains: featureOf('chains', p, age, model),
        placebo: growthColumn[(i + model.placebo_rotation) % Math.max(growthColumn.length, 1)] ?? 0,
      },
    };
  });
  const peers = snapshot.protocols.filter((p) => p.listed_at !== null && !isExcludedProduct(p));
  const slugOrder = snapshot.protocols.slice().sort((a, b) => (a.slug < b.slug ? -1 : 1));
  const allGrowth = slugOrder.map((p) => clamp(finite(p.change_7d, 0), model.growth_floor, model.growth_cap) / 100);
  const placeboOf = new Map(slugOrder.map((p, i) => [p.slug, allGrowth[(i + model.placebo_rotation) % Math.max(allGrowth.length, 1)] ?? 0]));
  const keptValue = Object.keys(fit.coefficients);
  const keptOdds = Object.keys(odds.coefficients);
  const ranks = new Map<string, number[]>(rows.map((r) => [r.p.slug, []]));
  const baseTop10 = new Set(rows.filter((r) => r.rank <= 10).map((r) => r.p.slug));
  let overlapSum = 0;
  const rand = rng(model.bootstrap_seed + 101);
  for (let rep = 0; rep < model.bootstrap_reps; rep++) {
    const valueSample = resample(points.length, rand).map((i) => points[i]!);
    const valueFit = fitValueLinear(valueSample, keptValue, fit.category_kept, model);
    const oddsSample = resample(peers.length, rand).map((i) => peers[i]!);
    const oddsFit = fitOddsLogit(oddsSample, keptOdds, snapshot, model, placeboOf);
    const scored = rows.map((r) => {
      const age = ageDays(snapshot.as_of, r.p.listed_at);
      const point: LivePoint = {
        p: r.p,
        y: 0,
        age,
        features: {
          scale: clamp(featureOf('scale', r.p, age, model), fit.scale_min_log10, fit.scale_max_log10),
          growth: featureOf('growth', r.p, age, model),
          window: featureOf('window', r.p, age, model),
          chains: featureOf('chains', r.p, age, model),
          placebo: placeboOf.get(r.p.slug) ?? 0,
        },
      };
      const launch = Math.max(1, Math.round(r.p.tvl_usd * clamp(Math.exp(valueFit.predict(point)), 0.005, 2)));
      const expected = Math.max(1, Math.round(launch * oddsFit.predict(r.p)));
      return { slug: r.p.slug, value: odds.ranking_key === 'expected' ? expected : launch };
    });
    scored.sort((a, b) => b.value - a.value || (a.slug < b.slug ? -1 : 1));
    scored.forEach((s, i) => ranks.get(s.slug)!.push(i + 1));
    overlapSum += scored.slice(0, 10).filter((s) => baseTop10.has(s.slug)).length;
  }
  const ranges = new Map<string, { best: number; worst: number; top10Share: number }>();
  for (const r of rows) {
    const mine = ranks.get(r.p.slug) ?? [r.rank];
    const sorted = mine.slice().sort((a, b) => a - b);
    ranges.set(r.p.slug, {
      best: Math.min(r.rank, Math.floor(quantile(sorted, 0.05))),
      worst: Math.max(r.rank, Math.ceil(quantile(sorted, 0.95))),
      top10Share: round4(mine.filter((x) => x <= 10).length / Math.max(mine.length, 1)),
    });
  }
  return { ranges, top10MeanOverlap: round4(overlapSum / Math.max(model.bootstrap_reps, 1)) };
}

/** The protocols the board ranks, strongest first, with ranks 1..n, plus the bootstrap top-10 overlap. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL, fit: FitResult = fitValueModel(snapshot, model), odds: OddsResult = fitOdds(snapshot, model), comps: CompRow[] = compRows(snapshot, model, fit)): { board: BoardRow[]; top10MeanOverlap: number } {
  const index = bySlug(snapshot.protocols);
  const watchlist = new Set(snapshot.watchlist);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, even one the snapshot no longer carries (it cannot, but the
  // board's coverage is the gate's row and is never gambled on a missing record).
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar is complete, not capped: every other pre-token protocol that passes the
  // watchlist's own exclusions, whatever its TVL. A chosen protocol stays chosen.
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }

  const scored = [...chosen.values()].map((p) => {
    const launched = launchValue(p, snapshot.as_of, model, fit);
    const oddsInfo = tokenOdds(p, snapshot, model, odds);
    const expected = Math.max(1, Math.round(launched.launch * oddsInfo.odds));
    const implied = odds.ranking_key === 'expected' ? expected : launched.launch;
    const at = (q: number): number => Math.max(1, Math.round(implied * Math.exp(q)));
    return {
      p,
      ...launched,
      tokenOddsValue: oddsInfo.odds,
      oddsContrib: oddsInfo.contrib,
      expected,
      implied,
      low: Math.min(at(fit.interval.q10), implied),
      high: Math.max(at(fit.interval.q90), implied),
      p25: Math.min(at(fit.interval.q25), implied),
      p75: Math.max(at(fit.interval.q75), implied),
    };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  const boot = bootstrapRanks(snapshot, model, fit, odds, scored.map((s, i) => ({ p: s.p, rank: i + 1 })));
  const board = scored.map((s, i) => {
    const rank = i + 1;
    const onWatchlist = watchlist.has(s.p.slug);
    const flags = riskFlags(s.p, s.age, onWatchlist, snapshot.floor_usd);
    const farm = farmEconomics(s.p, s.age, s.launch, s.expected, s.tokenOddsValue, model);
    const range = boot.ranges.get(s.p.slug) ?? { best: rank, worst: rank, top10Share: rank <= 10 ? 1 : 0 };
    const steps = farmSteps(s.p, s.age, farm, model);
    return {
      rank,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      mcap_usd: s.p.mcap_usd,
      listed_at: s.p.listed_at,
      gecko_id: s.p.gecko_id,
      symbol: s.p.symbol,
      token_status: 'pre-token' as const,
      age_days: s.age,
      implied_value_usd: s.implied,
      launch_value_usd: s.launch,
      token_odds: s.tokenOddsValue,
      expected_value_usd: s.expected,
      implied_low_usd: s.low,
      implied_high_usd: s.high,
      value_p25_usd: s.p25,
      value_p75_usd: s.p75,
      rank_best: range.best,
      rank_worst: range.worst,
      top10_share: range.top10Share,
      on_watchlist: onWatchlist,
      risk_flags: flags,
      confidence: confidenceFor(s.p, s.age, flags),
      model: {
        fitted_multiple: s.multiple,
        scale_log10: s.scaleLog10,
        category_effect: s.categoryEffect,
        factors: s.factors,
        odds_contrib: s.oddsContrib,
        peers: nearestPeers(s.p, comps),
        growth_pct: clamp(finite(s.p.change_7d, 0), model.growth_floor, model.growth_cap),
        age_days: s.age,
      },
      farm,
      farm_summary: `${steps.length} steps · ${farm.hours}h · ${farm.hold_days}d · net $${farm.net_usd.toFixed(2)} · $${farm.per_hour_usd.toFixed(2)}/h · $25k ${farm.farm_large.verdict} $${farm.farm_large.net_usd.toFixed(2)}`,
      farm_steps: steps.map(stepText),
    };
  });
  return { board, top10MeanOverlap: boot.top10MeanOverlap };
}

/** Reconcile the whole snapshot universe against the board, so no protocol is unaccounted for. */
export function coverageAudit(snapshot: Snapshot, board: BoardRow[]): CoverageAudit {
  const ranked = new Set(board.map((r) => r.slug));
  let liveTokenSetAside = 0;
  let excludedProducts = 0;
  for (const p of snapshot.protocols) {
    if (ranked.has(p.slug)) continue;
    if (!isPreToken(p)) liveTokenSetAside += 1;
    else excludedProducts += 1;
  }
  return {
    snapshot_protocols: snapshot.protocols.length,
    ranked: board.length,
    watchlist_ranked: board.filter((r) => r.on_watchlist).length,
    watchlist_total: snapshot.watchlist.length,
    live_token_set_aside: liveTokenSetAside,
    excluded_products: excludedProducts,
    above_floor_early: board.filter((r) => !r.on_watchlist && r.tvl_usd >= snapshot.floor_usd).length,
  };
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** A ticket in words: $5,000. */
function ticketText(ticket: number): string {
  return `$${ticket.toLocaleString('en-US')}`;
}

/** The category's one action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, ticket: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  const t = ticketText(ticket);
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply ${t} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('leveraged farm')) return `Provide ${t} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('yield aggregator') || c.includes('yield')) return `Deposit ${t} of USDC into ${name}'s highest-TVL vault on ${chain} and leave it compounding.`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('risk')) return `Deposit ${t} into a ${name} vault on ${chain} and keep the shares.`;
  if (c.includes('rwa')) return `Mint ${t} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('basis')) return `Deposit ${t} of USDC into ${name}'s basis vault on ${chain} and keep the position open.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options')) return `Deposit ${t} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction')) return `Fund ${t} and place one market position on ${name}.`;
  if (c.includes('launchpad')) return `Commit ${t} of USDC to ${name}'s current launch on ${chain} and hold the allocation.`;
  if (c.includes('stable')) return `Mint or deposit ${t} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('insurance')) return `Buy ${t} of cover from ${name} on ${chain} and keep the policy.`;
  if (c.includes('payment')) return `Pay ${t} through ${name} on ${chain} and keep the receipt in the app.`;
  if (c.includes('privacy')) return `Deposit ${t} into ${name}'s private pool on ${chain} and keep the note safe.`;
  if (c.includes('index')) return `Buy ${t} of the ${name} index on ${chain} and hold the shares.`;
  if (c.includes('synthetic')) return `Mint ${t} of the synthetic asset on ${name} and hold it.`;
  if (c.includes('farm')) return `Stake ${t} of LP tokens in ${name}'s farm on ${chain} and keep the position open.`;
  return `Deposit ${t} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** A second, different qualifying action for the same protocol, so the plan is not one move repeated. */
function secondActionFor(p: SnapshotProtocol, ticket: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Borrow ${ticketText(Math.max(10, Math.round(ticket / 4)))} against the supply on ${name} and repay it within the week.`;
  if (c.includes('dex') || c.includes('leveraged farm')) return `Swap ${ticketText(Math.max(10, Math.round(ticket / 5)))} through ${name} on ${chain} and keep the receipt.`;
  if (c.includes('yield') || c.includes('curator') || c.includes('allocator') || c.includes('risk')) return `Claim the vault's rewards on ${name} and restake them instead of withdrawing.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options')) return `Close the hedge on ${name} and open a fresh one half its size.`;
  if (c.includes('prediction')) return `Settle one market on ${name} and open a second one with a smaller stake.`;
  if (c.includes('rwa') || c.includes('basis')) return `Top up the position on ${name} by ${ticketText(Math.max(10, Math.round(ticket / 5)))} and note the new balance.`;
  if (c.includes('insurance')) return `Renew or extend the cover on ${name} before it lapses.`;
  return `Make a second, smaller deposit of ${ticketText(Math.max(10, Math.round(ticket / 5)))} into ${name} on ${chain}.`;
}

/** How to unwind the position when the farm ends, in the words a farmer can follow. */
function exitStep(p: SnapshotProtocol, chain: string): string {
  return `When you stop farming ${p.name}, withdraw in two tranches a week apart, keep enough gas on ${chain} for both, and save the transaction hashes for your records.`;
}

/** The weekly cadence action, matched to what the category actually counts as activity. */
function weeklyActionFor(p: SnapshotProtocol, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Each week, supply or repay a small amount on ${name} so the lending position shows fresh activity.`;
  if (c.includes('dex') || c.includes('leveraged farm') || c.includes('farm')) return `Each week, make one small swap or liquidity adjustment on ${name} on ${chain} and keep the receipt.`;
  if (c.includes('yield') || c.includes('curator') || c.includes('allocator') || c.includes('risk')) return `Each week, check the vault on ${name}, claim any rewards and restake them rather than withdrawing.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options')) return `Each week, open and close one small position on ${name} so the account shows regular trading.`;
  if (c.includes('prediction')) return `Each week, settle or open one small market position on ${name}.`;
  if (c.includes('governance') || c.includes('dao')) return `Each week, vote once on ${name} with the position you hold.`;
  return `Each week, make one qualifying action on ${name} on ${chain}, such as a deposit, a swap or a vote.`;
}

/** The cross-chain step: a small bridge for multi-chain protocols, a second-chain note otherwise. */
function bridgeStepFor(p: SnapshotProtocol, ticket: number): string {
  const name = p.name;
  if (p.chains.length >= 2) {
    return `Bridge ${ticketText(Math.max(10, Math.round(ticket / 5)))} from ${p.chains[0]} to ${p.chains[1]} through ${name}'s own route if it offers one, and keep both transaction hashes.`;
  }
  return `Keep the whole position on ${chainOf(p)}: ${name} runs on one chain in this snapshot, so no bridge is needed.`;
}

/** The verdict step: the row's pro-rata farm economics at both tickets, stated before capital moves. */
function verdictStep(p: SnapshotProtocol, farm: FarmEcon): FarmStep {
  const money = (v: number): string => `$${v.toFixed(2)}`;
  const breakEven = farm.break_even_ticket_usd === null ? 'no ticket breaks even (net peaks below zero)' : `break-even ticket ${ticketText(Math.round(farm.break_even_ticket_usd))}`;
  const large = farm.farm_large;
  const largeText =
    large.verdict === farm.verdict
      ? `A ${ticketText(large.ticket_usd)} ticket is also ${large.verdict} (net ${money(large.net_usd)}, ${money(large.per_hour_usd)}/hour).`
      : `Size changes the answer: a ${ticketText(large.ticket_usd)} ticket buys a bigger pro-rata share and is ${large.verdict} (net ${money(large.net_usd)}, ${money(large.per_hour_usd)}/hour).`;
  const verdictText =
    farm.verdict === 'FARM'
      ? `Verdict FARM: a ${ticketText(farm.ticket_usd)} ticket buys ${(farm.share * 100).toFixed(4)}% of the drop pool pro-rata; expected gross ${money(farm.expected_gross_usd)} beats ${money(farm.total_cost_usd)} of fees and T-bill cost by ${money(farm.net_usd)} (${money(farm.per_hour_usd)}/hour, ${breakEven}). Farm it at this size. ${largeText}`
      : farm.verdict === 'THIN'
        ? `Verdict THIN: expected gross ${money(farm.expected_gross_usd)} beats ${money(farm.total_cost_usd)} of costs by only ${money(farm.net_usd)} (${money(farm.per_hour_usd)}/hour, ${breakEven}). Farm ${p.name} only with spare capital and cheap gas. ${largeText}`
        : `Verdict SKIP: expected gross ${money(farm.expected_gross_usd)} does not cover ${money(farm.total_cost_usd)} of fees and T-bill cost (net ${money(farm.net_usd)}, ${breakEven}). Do not farm ${p.name} at ${ticketText(farm.ticket_usd)}; value rank is not a farm verdict. ${largeText}`;
  return { text: verdictText, cost: 'no fee to decide; the figures assume a 7% drop pool shared pro-rata by deposit at both ticket sizes', time: '5 minutes' };
}

/** The drop-share check: recompute the share against break-even before the hold. */
function shareCheckStep(p: SnapshotProtocol, farm: FarmEcon): FarmStep {
  const money = (v: number): string => `$${v.toFixed(2)}`;
  const breakEven = farm.break_even_ticket_usd === null ? 'unreachable (net peaks below zero)' : ticketText(Math.round(farm.break_even_ticket_usd));
  return {
    text: `Recompute your drop share on ${p.name}: ${ticketText(farm.ticket_usd)} / (TVL + ${ticketText(farm.ticket_usd)}) = ${(farm.share * 100).toFixed(4)}%, worth ${money(farm.allocation_usd)} of the ${money(farm.drop_pool_usd)} pool if the token launches (at ${ticketText(farm.farm_large.ticket_usd)} the share is ${(farm.farm_large.share * 100).toFixed(4)}%, worth ${money(farm.farm_large.allocation_usd)}). Break-even ticket: ${breakEven}; break-even odds: ${farm.break_even_odds}. Stop adding if TVL growth pushes your share under break-even.`,
    cost: 'no fee; read TVL from the protocol page',
    time: '5 minutes',
  };
}

/**
 * A protocol's farm plan: ten steps, each an action with a cost and a time. The plan is derived from
 * the protocol's own record (category, chains, TVL, age) and its pro-rata farm economics, never
 * from a hand-written list of names. The steps run setup, eligibility, the costed verdict, first
 * position, second action, cross-chain, weekly cadence, drop-share check, hold and claim, then
 * exit: a farmer can follow them in order and stop safely at any point, and a SKIP verdict says
 * so before any capital moves.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null, farm: FarmEcon, model: ModelConstants): FarmStep[] {
  const chain = chainOf(p);
  const ticket = model.ticket_usd;
  const hold = holdDaysFor(age);
  return [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`,
      cost: 'about $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: `Open ${p.name}'s own points or rewards page from its official site and read the eligibility rules before depositing: regions, minimums and snapshot dates.`,
      cost: 'no fee to read, and never pay anyone to be eligible',
      time: '10 minutes',
    },
    verdictStep(p, farm),
    {
      text: actionFor(p, ticket, chain),
      cost: `${ticketText(ticket)} of capital, about $8 of gas and 0.1% slippage`,
      time: '15 minutes to set up',
    },
    {
      text: secondActionFor(p, ticket, chain),
      cost: 'about $4 of gas',
      time: '10 minutes',
    },
    {
      text: bridgeStepFor(p, ticket),
      cost: p.chains.length >= 2 ? 'about $3 of gas plus 0.05% bridge fee, shown before you confirm' : 'no cost',
      time: p.chains.length >= 2 ? '15 minutes' : '1 minute to note',
    },
    {
      text: weeklyActionFor(p, chain),
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    shareCheckStep(p, farm),
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot, then claim only from the link the protocol publishes.`,
      cost: `the ${ticketText(ticket)} stays in the position; claiming itself should cost only gas`,
      time: `${hold} days, then 10 minutes to claim`,
    },
    {
      text: exitStep(p, chain),
      cost: 'two withdrawals, about $4 of gas in all',
      time: '10 minutes across two weeks',
    },
  ];
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for data.js. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    launch_value_usd: row.launch_value_usd,
    token_odds: row.token_odds,
    expected_value_usd: row.expected_value_usd,
    implied_low_usd: row.implied_low_usd,
    implied_high_usd: row.implied_high_usd,
    value_p25_usd: row.value_p25_usd,
    value_p75_usd: row.value_p75_usd,
    rank_best: row.rank_best,
    rank_worst: row.rank_worst,
    top10_share: row.top10_share,
    on_watchlist: row.on_watchlist,
    risk_flags: row.risk_flags,
    confidence: row.confidence,
    fitted_multiple: row.model.fitted_multiple,
    category_effect: row.model.category_effect,
    factors: row.model.factors,
    odds_contrib: row.model.odds_contrib,
    peers: row.model.peers,
    farm: row.farm,
    farm_summary: row.farm_summary,
    farm_steps: row.farm_steps,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const fit = fitValueModel(snapshot, model);
  const odds = fitOdds(snapshot, model);
  const comps = compRows(snapshot, model, fit);
  const { board, top10MeanOverlap } = buildBoard(snapshot, model, fit, odds, comps);
  const live = liveRows(snapshot);
  const early = board.filter((r) => !r.on_watchlist).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    watchlist_slugs: snapshot.watchlist.slice(),
    fit,
    odds,
    coverage: coverageAudit(snapshot, board),
    rank_stability: {
      reps: model.bootstrap_reps,
      top10_always: board.filter((r) => r.rank <= 10 && r.top10_share >= 1).length,
      top10_mean_overlap: top10MeanOverlap,
      median_width: Math.round(median(board.map((r) => r.rank_worst - r.rank_best))),
    },
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    rows: board.map(radarRow),
    live,
    comps,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, intervals, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (!Number.isSafeInteger(r.launch_value_usd) || r.launch_value_usd <= 0) return `${r.slug} has launch value ${r.launch_value_usd}`;
    if (!(r.token_odds > 0 && r.token_odds < 1)) return `${r.slug} has token odds ${r.token_odds} outside 0..1`;
    if (Math.abs(r.expected_value_usd - Math.round(r.launch_value_usd * r.token_odds)) > 1) return `${r.slug} has expected value ${r.expected_value_usd} against launch x odds ${Math.round(r.launch_value_usd * r.token_odds)}`;
    if (!(r.rank_best <= r.rank && r.rank <= r.rank_worst)) return `${r.slug} has rank range ${r.rank_best}..${r.rank_worst} that does not bracket rank ${r.rank}`;
    if (!['FARM', 'THIN', 'SKIP'].includes(r.farm.verdict)) return `${r.slug} has farm verdict ${r.farm.verdict}`;
    if (!r.farm.farm_large || !['FARM', 'THIN', 'SKIP'].includes(r.farm.farm_large.verdict)) return `${r.slug} has no valid large-ticket farm verdict`;
    if (!(r.farm.farm_large.ticket_usd > r.farm.ticket_usd)) return `${r.slug} has large ticket ${r.farm.farm_large.ticket_usd} not above ${r.farm.ticket_usd}`;
    if (!(r.top10_share >= 0 && r.top10_share <= 1)) return `${r.slug} has top10_share ${r.top10_share} outside 0..1`;
    if (!(r.implied_low_usd <= r.implied_value_usd && r.implied_value_usd <= r.implied_high_usd)) return `${r.slug} has a calibrated interval that does not bracket its implied value`;
    if (!(r.value_p25_usd <= r.value_p75_usd)) return `${r.slug} has a P25-P75 interval out of order`;
    if (r.on_watchlist !== snapshot.watchlist.includes(r.slug)) return `${r.slug} is marked on_watchlist=${r.on_watchlist} against the snapshot's own watchlist`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
