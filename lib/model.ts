// Token Launch Radar — value model.
//
// Coverage rule (stated on the dashboard): rank EVERY protocol in the sealed
// snapshot that records no token and could plausibly launch one of its own —
// the 40-protocol watchlist, the above-floor protocols the house rule left
// out, and every eligible protocol below the $50M floor down to the $5M
// snapshot cut. Excluded from the ranking, and shown separately with the
// reason: exchanges (CEX), bridges, liquid-staking/restaking and wrapped or
// staked products (their "token" already trades), and versioned pools.
// Live-token protocols are never ranked; they are the comparable set.
//
// Value model (all inputs from the snapshot itself):
//   comp multiple  = median mcap/TVL of token-bearing peers in the same
//                    category (ratios winsorised to [0.005, 3]), shrunk in
//                    log space toward the global median with weight 6
//                    pseudo-peers, capped to [0.02, 0.90]. A category with
//                    one wild peer therefore borrows the market's multiple
//                    instead of importing that peer's outlier.
//   momentum       = 1 + clamp(change_7d, -40, 60)/100 * 0.35
//   seasoning      = 0.75 + 0.35 * min(age_days, 1095)/1095  (unknown: 0.92)
//                    — a protocol that has run for years with no token has
//                    a record a launch can price; a week-old one does not.
//   breadth        = 1 + 0.03 * log2(chain count), capped at 1.15
//   implied value  = TVL * comp multiple * momentum * seasoning * breadth
//   range          = implied * [0.45, 2.1], widened when the comp set is thin
// A separate 0–100 readiness score (age, momentum, scale, breadth) says how
// "due" a launch looks; it never enters the value, so value stays a price
// claim and readiness stays a timing claim. No name is special-cased.

export interface Protocol {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; mcap_usd: number | null;
  listed_at: string | null; gecko_id: string | null; symbol: string | null;
}
export interface Snapshot {
  as_of: string; source: string; floor_usd: number;
  protocols: Protocol[]; watchlist: string[];
}

const EXCLUDED_CATEGORIES = new Set([
  'CEX', 'Bridge', 'Canonical Bridge', 'Cross Chain Bridge',
  'Liquid Staking', 'Liquid Restaking', 'Restaked BTC',
]);
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED = /\b(wrapped|staked|staking)\b/i;
const DAY = 86_400_000;

export function recordsNoToken(p: Protocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Why a no-token protocol is set aside instead of ranked, or null if ranked. */
export function exclusionReason(p: Protocol): string | null {
  if (!recordsNoToken(p)) return 'token already trades';
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) {
    return p.category === 'CEX'
      ? 'exchange — balances, not a launch candidate'
      : `${p.category.toLowerCase()} product of a token that already trades`;
  }
  if (WRAPPED.test(p.name)) return 'wrapped/staked product of a traded token';
  if (VERSIONED.test(p.name)) return 'versioned pool of another protocol';
  return null;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (!listedAt) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY));
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const round = (n: number, d = 4) => Math.round(n * 10 ** d) / 10 ** d;

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}
function quantile(xs: number[], q: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[clamp(Math.floor(q * s.length), 0, s.length - 1)]!;
}

export interface CompSet {
  category: string; peers: number; median: number;
  p25: number; p75: number; multiple: number;
}

/** Category mcap/TVL multiples from the snapshot's token-bearing protocols. */
export function buildComps(snapshot: Snapshot): { global: CompSet; byCategory: Map<string, CompSet> } {
  const ratios = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.tvl_usd <= 0) continue;
    const r = clamp(p.mcap_usd / p.tvl_usd, 0.005, 3);
    all.push(r);
    const key = p.category ?? 'Uncategorised';
    ratios.set(key, [...(ratios.get(key) ?? []), r]);
  }
  const globalMedian = median(all);
  const make = (category: string, xs: number[]): CompSet => {
    const med = median(xs);
    // Geometric shrinkage: log-space blend with 6 pseudo-peers at the global
    // median, so one outlier peer cannot set a whole category's multiple.
    const shrunk = Math.exp((xs.length * Math.log(med) + 6 * Math.log(globalMedian)) / (xs.length + 6));
    return {
      category, peers: xs.length, median: round(med),
      p25: round(quantile(xs, 0.25)), p75: round(quantile(xs, 0.75)),
      multiple: round(clamp(shrunk, 0.02, 0.9)),
    };
  };
  const byCategory = new Map<string, CompSet>();
  for (const [cat, xs] of ratios) byCategory.set(cat, make(cat, xs));
  return { global: make('All token-bearing protocols', all), byCategory };
}

export interface Scored {
  p: Protocol; tier: 'watchlist' | 'above-floor' | 'early';
  age: number | null; comp: CompSet; implied: number;
  low: number; high: number; readiness: number;
  momentum: number; seasoning: number; breadth: number;
  poolPer1k: number;
}

export function score(p: Protocol, snapshot: Snapshot, watch: Set<string>,
  comps: ReturnType<typeof buildComps>): Scored {
  const comp = comps.byCategory.get(p.category ?? 'Uncategorised') ?? comps.global;
  const age = ageDays(snapshot.as_of, p.listed_at);
  const momentum = 1 + (clamp(p.change_7d ?? 0, -40, 60) / 100) * 0.35;
  const seasoning = age === null ? 0.92 : 0.75 + 0.35 * (Math.min(age, 1095) / 1095);
  const breadth = Math.min(1.15, 1 + 0.03 * Math.log2(Math.max(1, p.chains.length)));
  const implied = Math.max(1, Math.round(p.tvl_usd * comp.multiple * momentum * seasoning * breadth));
  // Thin comp sets get a wider honest range.
  const spread = comp.peers >= 8 ? [0.5, 1.9] : comp.peers >= 3 ? [0.45, 2.1] : [0.35, 2.6];
  const readiness = Math.round(clamp(
    30 * Math.min((age ?? 365) / 730, 1) +                       // seasoned, still no token
    25 * clamp(((p.change_7d ?? 0) + 20) / 50, 0, 1) +           // TVL momentum
    25 * clamp(Math.log10(Math.max(p.tvl_usd, 1) / 5e6) / 2.3, 0, 1) + // scale
    20 * clamp(Math.log2(Math.max(1, p.chains.length)) / 4, 0, 1),      // breadth
    0, 100));
  return {
    p, age, comp, implied, readiness,
    tier: watch.has(p.slug) ? 'watchlist' : p.tvl_usd >= snapshot.floor_usd ? 'above-floor' : 'early',
    low: Math.max(1, Math.round(implied * spread[0]!)),
    high: Math.round(implied * spread[1]!),
    momentum: round(momentum), seasoning: round(seasoning), breadth: round(breadth),
    // Scenario, stated as one: if 5% of supply went to users pro-rata to TVL,
    // each $1,000 farmed would claim this much of the implied value.
    poolPer1k: round((implied * 0.05 * 1000) / Math.max(p.tvl_usd, 1), 2),
  };
}

// ---- Farm plans -----------------------------------------------------------
// Differentiated by category: the qualifying action, the capital tier (scaled
// to the protocol's size so a position is neither dust nor dominant), the
// cheapest sensible chain from its own list, a category-specific risk, and
// the claim/exit discipline. Every step carries a cost and a time.

const CHEAP_CHAINS = ['Base', 'Arbitrum', 'Optimism', 'Polygon', 'Solana', 'BSC', 'Binance', 'Avalanche', 'Sonic', 'Berachain', 'Unichain', 'Katana', 'Monad', 'Plasma', 'Ink', 'Flare', 'Sui', 'Stellar', 'Tron'];
function farmChain(p: Protocol): string {
  return CHEAP_CHAINS.find((c) => p.chains.includes(c)) ?? p.chains[0] ?? 'its main chain';
}
function capitalTier(p: Protocol): number {
  if (p.tvl_usd >= 1e9) return 500;
  if (p.tvl_usd >= 2.5e8) return 250;
  if (p.tvl_usd >= 5e7) return 150;
  if (p.tvl_usd >= 2e7) return 100;
  return 50;
}

interface Play { action: string; repeat: string; risk: string }
function playFor(p: Protocol, cap: number, chain: string): Play {
  const c = (p.category ?? '').toLowerCase();
  const n = p.name;
  if (c.includes('curator') || c.includes('allocator') || c.includes('liquidity manager'))
    return { action: `Deposit $${cap} of stablecoins into a ${n} vault on ${chain}; pick the vault with the longest track record, not the highest headline yield, and keep the vault shares in the farming wallet.`,
      repeat: 'Add a small top-up or rebalance between two of its vaults every two weeks so the wallet shows continuing, not one-off, use.',
      risk: 'Curator risk is strategy risk: check what the vault lends against and exit if its collateral mix changes under you.' };
  if (c.includes('dex') || c === 'farm' || c.includes('leveraged'))
    return { action: `Provide $${cap} to a stablecoin pair on ${n} (${chain}) to limit impermanent loss, and make a few real swaps through the same wallet.`,
      repeat: 'Swap a small amount weekly and keep the LP position open; volume plus liquidity usually both count.',
      risk: 'LP positions can lose to holding: stable pairs cap that, but watch pool incentives ending.' };
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral') || c.includes('uncollateralized'))
    return { action: `Supply $${cap} of USDC to ${n} on ${chain}, then borrow a small amount against it and repay within the week — supply-only wallets often score below two-sided users.`,
      repeat: 'Repeat the supply/borrow/repay cycle monthly at small size; never let health factor approach liquidation for points.',
      risk: 'Borrowing adds liquidation risk: keep loan-to-value under 40% and set a price alert.' };
  if (c.includes('derivative') || c.includes('perpetual') || c.includes('options') || c.includes('interest rate'))
    return { action: `Deposit $${cap} margin on ${n} (${chain}) and trade small, hedged size — a delta-neutral pair of trades builds volume without directional bets.`,
      repeat: 'Trade a little each week rather than one burst; consistency across weeks is the usual snapshot pattern.',
      risk: 'Fees and funding can exceed any future drop: cap total fees at a fixed budget (e.g. $30) and stop when it is spent.' };
  if (c.includes('basis'))
    return { action: `Deposit $${cap} into ${n} on ${chain} and hold its yield-bearing position through at least one full funding cycle.`,
      repeat: 'Keep the position through rate swings instead of chasing exits; duration is the signal here.',
      risk: 'Basis trades unwind when funding flips negative: check the position weekly and exit on a sustained flip.' };
  if (c.includes('rwa') || c.includes('otc'))
    return { action: `Mint or buy $${cap} of ${n}'s yield asset on ${chain} and hold it in the farming wallet; complete any identity step only on the protocol's own site.`,
      repeat: 'Hold rather than trade: RWA snapshots reward balances held over time, and mint/redeem fees punish churn.',
      risk: 'Redemption may be gated or slow: confirm exit terms and minimums before depositing, not after.' };
  if (c.includes('yield'))
    return { action: `Deposit $${cap} into ${n}'s core vault on ${chain} and leave the receipt token unstaked unless staking is the protocol's own points mechanic.`,
      repeat: 'Compound or top up monthly; a growing balance reads better than a static one.',
      risk: 'Yield vaults stack smart-contract risk: prefer the oldest vault and avoid brand-new strategies.' };
  if (c.includes('restak') || c.includes('staking pool') || c.includes('anchor') || c.includes('decentralized btc'))
    return { action: `Stake or restake $${cap} through ${n} on ${chain} and keep the receipt asset in the wallet that staked it.`,
      repeat: 'Add small amounts monthly; early, long-held stake is what restaking snapshots have rewarded.',
      risk: 'Slashing and lock-up terms apply: read the unbonding period before staking size you may need.' };
  if (c.includes('stable') || c.includes('dual-token'))
    return { action: `Mint $${cap} of ${n}'s stable asset on ${chain} and use it in one partner pool rather than leaving it idle.`,
      repeat: 'Keep a working balance and transact monthly; stablecoin programmes reward circulation, not parked mints.',
      risk: 'Peg risk is the whole risk: size it like an experiment and watch the peg weekly.' };
  if (c.includes('prediction'))
    return { action: `Fund $${cap} on ${n} and take several small, genuinely-held market positions instead of wash volume.`,
      repeat: 'Trade in different weeks and categories; breadth of markets is harder to fake and likelier counted.',
      risk: 'Prediction positions can go to zero: treat the $${cap} as spent entertainment, not savings.' };
  if (c.includes('chain'))
    return { action: `Bridge $${cap} to ${n} and use two or three of its native apps (swap, lend, stake) from the same wallet.`,
      repeat: 'Transact monthly on-chain; chain-level drops reward wallets active across many weeks.',
      risk: 'Bridging is the risky step: use the official bridge and test with a small amount first.' };
  if (c.includes('insurance'))
    return { action: `Buy $${cap} of cover through ${n} on ${chain} for a position you actually hold, and keep the policy active.`,
      repeat: 'Renew cover rather than letting it lapse; continuous coverage is the measurable behaviour.',
      risk: 'Cover pays only on defined events: read exclusions so the premium is not wasted.' };
  if (c.includes('payment') || c.includes('crypto card'))
    return { action: `Route $${cap} of real payments through ${n} on ${chain} over several weeks instead of one test transaction.`,
      repeat: 'Use it weekly for small real payments; payment programmes count distinct active weeks.',
      risk: 'Keep only spending money in the wallet; never farm with funds you cannot afford to have frozen.' };
  return { action: `Deposit $${cap} into ${n} on ${chain} and use its core feature once a week from the same wallet.`,
    repeat: 'Repeat the core action monthly so the wallet shows a history, not a single visit.',
    risk: 'Unaudited or new contracts can fail: start at this size and only scale after a month of clean operation.' };
}

export function farmSteps(s: Scored): string[] {
  const p = s.p;
  const cap = capitalTier(p);
  const chain = farmChain(p);
  const play = playFor(p, cap, chain);
  const hold = (s.age ?? 365) < 180 ? 90 : (s.age ?? 365) < 365 ? 60 : 45;
  const steps = [
    `Start from a dedicated wallet funded on ${chain}; verify ${p.name}'s app address from its own site or docs before connecting. Cost: under $3 gas. Time: 10 minutes.`,
    `${play.action} Cost: $${cap} capital plus about $${cap >= 250 ? 6 : 3} gas. Time: 20 minutes.`,
    `${play.repeat} Cost: about $1–2 gas each time. Time: 10 minutes a week.`,
    `Hold for at least ${hold} days${s.readiness >= 70 ? ' — readiness is high, so do not be late' : ''}; a position spanning several weekly snapshots is worth more than a larger one-day deposit. Cost: capital stays deployed. Time: ${hold} days.`,
    `${play.risk} Cost: nothing to check. Time: 15 minutes before depositing.`,
    `Log wallet, dates, amounts and transaction hashes; claim only from links ${p.name} itself publishes and never pay a claim fee. Cost: no fee to check. Time: 10 minutes.`,
  ];
  return steps.map((t) => (t.length > 600 ? `${t.slice(0, 596)}...` : t));
}

// ---- Board + dashboard data ----------------------------------------------

export function buildAll(snapshot: Snapshot) {
  const watch = new Set(snapshot.watchlist);
  const comps = buildComps(snapshot);
  const ranked: Scored[] = [];
  const excluded: { p: Protocol; reason: string }[] = [];
  const live: Protocol[] = [];
  for (const p of snapshot.protocols) {
    const reason = exclusionReason(p);
    if (reason === null) ranked.push(score(p, snapshot, watch, comps));
    else if (recordsNoToken(p)) excluded.push({ p, reason });
    else live.push(p);
  }
  ranked.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : 1));
  const rows = ranked.map((s, i) => ({
    rank: i + 1, slug: s.p.slug, name: s.p.name, category: s.p.category,
    chains: s.p.chains, tvl_usd: s.p.tvl_usd, change_7d: s.p.change_7d,
    listed_at: s.p.listed_at, age_days: s.age, tier: s.tier,
    token_status: 'records-no-token', implied_value_usd: s.implied,
    value_range_usd: [s.low, s.high], readiness: s.readiness,
    model: {
      comp_category: s.comp.category, comp_peers: s.comp.peers,
      comp_median_mcap_tvl: s.comp.median, multiple_used: s.comp.multiple,
      momentum: s.momentum, seasoning: s.seasoning, breadth: s.breadth,
      scenario_pool_per_1k_usd: s.poolPer1k,
    },
    farm_steps: farmSteps(s),
  }));
  const compTable = [...comps.byCategory.values()]
    .filter((c) => c.peers >= 2)
    .sort((a, b) => b.peers - a.peers || (a.category < b.category ? -1 : 1));
  const data = {
    as_of: snapshot.as_of, source: snapshot.source, floor_usd: snapshot.floor_usd,
    universe: snapshot.protocols.length, watchlist_size: snapshot.watchlist.length,
    board_size: rows.length,
    tiers: {
      watchlist: rows.filter((r) => r.tier === 'watchlist').length,
      above_floor: rows.filter((r) => r.tier === 'above-floor').length,
      early: rows.filter((r) => r.tier === 'early').length,
    },
    excluded_size: excluded.length, live_size: live.length,
    global_comp: comps.global, comps: compTable, rows,
    excluded: excluded.sort((a, b) => b.p.tvl_usd - a.p.tvl_usd).slice(0, 30)
      .map(({ p, reason }) => ({ name: p.name, category: p.category, tvl_usd: p.tvl_usd, reason })),
    live: live.filter((p) => p.mcap_usd !== null)
      .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0)).slice(0, 20)
      .map((p) => ({ name: p.name, category: p.category, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, symbol: p.symbol })),
  };
  return { rows, data };
}

export function parseSnapshot(text: string): Snapshot {
  const o = JSON.parse(text) as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !Array.isArray(o.protocols) || !Array.isArray(o.watchlist)) {
    throw new Error('snapshot.json is not the sealed shape');
  }
  return o as unknown as Snapshot;
}

export function boardIssue(rows: ReturnType<typeof buildAll>['rows'], snapshot: Snapshot): string | null {
  const slugs = new Set(rows.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length) return `misses watchlist: ${missing.slice(0, 5).join(', ')}`;
  if (rows.length < 100) return `only ${rows.length} rows`;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (r.rank !== i + 1) return `rank gap at ${i + 1}`;
    if (i > 0 && r.implied_value_usd > rows[i - 1]!.implied_value_usd) return `value rises at rank ${r.rank}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} farm step count`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug} farm step length ${s.length}`;
  }
  return null;
}
