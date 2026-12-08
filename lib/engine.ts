// The bridge between the shared model and the program.
//
// dashboard/model.js is the one implementation of the valuation model: the page loads it as a classic
// script, and this file loads the same bytes into a sandboxed context and hands back the same object.
// One file, two runtimes, so the number in board.json and the number a reader sees cannot drift apart.
//
// Node 22 has no way to import a classic script, and `vm` is standard library, so the file is read once
// and evaluated in a fresh context: `globalThis` there is the context, which is where it writes
// `RadarModel`.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createContext, runInContext } from 'node:vm';

/** The shape dashboard/model.js exposes. Declared here so the program is typed against it. */
export interface RadarModel {
  MODEL_VERSION: string;
  MODEL: {
    base_multiple: number;
    growth_weight: number;
    growth_floor: number;
    growth_cap: number;
    maturity_floor: number;
    maturity_range: number;
    maturity_days: number;
    unknown_age_days: number;
  };
  PRIOR_PEERS: number;
  BAND_LOW: number;
  BAND_HIGH: number;
  COMMUNITY_SHARE: number;
  FARM_WALLETS: number;
  median(values: number[]): number | null;
  mcapPerTvl(p: { mcap_usd: number | null; tvl_usd: number }): number | null;
  peerTable(protocols: unknown[]): PeerTable;
  ageDays(asOf: string, listedAt: string | null): number | null;
  impliedValue(
    protocol: unknown,
    asOf: string,
    model: RadarModel['MODEL'],
    multiple: number,
  ): { implied: number; growthPct: number; growthMult: number; maturityMult: number; age: number | null };
  isPreToken(p: { mcap_usd: number | null; gecko_id: string | null; symbol: string | null }): boolean;
  isRankable(p: unknown): boolean;
  usd(n: number): string;
  capitalFor(p: { tvl_usd: number }): number;
  farmEconomics(p: unknown, implied: number): { capital_usd: number; per_wallet_usd: number; payoff_x: number };
  farmSteps(
    p: unknown,
    age: number | null,
    implied: number,
  ): { text: string; cost: string; time: string }[];
  stepText(step: { text: string; cost: string; time: string }): string;
}

/** One category's launched peers and the multiple its pre-token protocols are valued at. */
export interface CategoryPeers {
  category: string;
  count: number;
  median: number;
  p25: number;
  p75: number;
  multiple: number;
  band_low: number;
  band_high: number;
}

/** The whole market's multiple and the per-category ones, with the arithmetic exposed. */
export interface PeerTable {
  global_count: number;
  global_median: number;
  prior_peers: number;
  multiples: CategoryPeers[];
  multipleFor(category: string | null): { multiple: number; count: number; category: string | null };
}

let cached: RadarModel | null = null;

/** dashboard/model.js, evaluated once, from beside this file. */
export function loadModel(): RadarModel {
  if (cached !== null) return cached;
  const file = join(import.meta.dirname, '..', 'dashboard', 'model.js');
  const source = readFileSync(file, 'utf8');
  const sandbox: Record<string, unknown> = {};
  runInContext(source, createContext(sandbox), { filename: 'dashboard/model.js' });
  const model = sandbox.RadarModel as RadarModel | undefined;
  if (model === undefined) throw new Error('dashboard/model.js did not define RadarModel');
  cached = model;
  return model;
}
