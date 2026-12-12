// Token Launch Radar - make.fun bounty token-radar-01 (Node 22, stdlib only).
//
// Reads the sealed DefiLlama snapshot at /input/snapshot.json (or
// --input <file|dir>), ranks the protocols that still record no token by
// implied launch value, and writes to /output (or MAKEFUN_OUTPUT_DIR):
//   board.json    ranked rows: slug, name, rank, implied_value_usd, farm_steps
//   data.js       window.RADAR, the same board for the dashboard page
//   dashboard/    index.html + app.css + app.js (static, renders offline)
//   screenshots/  board, detail and filtered views of the dashboard
//   dossier.json  buildDossier from vendor/makefun-board.ts (the kit library)
//
// The value model is one function for every protocol, from snapshot figures
// only: implied value = TVL x the median mcap/TVL of tokenized peers in the
// same category (clamped 0.15-3), nudged by 7-day TVL momentum and by how
// long the protocol has run while recording no token. The snapshot's
// watchlist is a floor: every watchlist protocol is on the board, and the
// rest of the board is the strongest pre-token protocols below the floor.
// Protocols whose token already trades are counted and set aside, never
// ranked. Two runs on the same snapshot write the same bytes.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDossier } from "./vendor/makefun-board.ts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const BOARD_ROWS = 200;

type Protocol = {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; mcap_usd: number | null;
  listed_at: string | null; gecko_id: string | null; symbol: string | null;
};
type Snapshot = { as_of: string; source: string; floor_usd: number; protocols: Protocol[]; watchlist: string[] };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};
const round2 = (v: number) => Math.round(v * 100) / 100;

// Wrapped, staked, bridged or custodial products of a token that already
// trades are not pre-token launches, however large their TVL.
const EXCLUDE_CATEGORIES = new Set([
  "Bridge", "Canonical Bridge", "Cross Chain Bridge", "Liquid Staking",
  "Liquid Restaking", "Restaked BTC", "CEX", "CeDeFi", "Stablecoin Wrapper",
  "Anchor BTC", "Decentralized BTC",
]);
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const VERSION_TAIL = /\s(v\d+(\.\d+)?|\d+\.\d+)$/i;
const EXCHANGE_HEAD = /^(binance|coinbase|bybit|kraken|bitget|okx|bitfinex|gemini)\b/i;

export const recordsNoToken = (p: Protocol) => p.gecko_id === null && p.symbol === null;

export function isPreToken(p: Protocol): boolean {
  if (!recordsNoToken(p)) return false;
  if (p.category !== null && EXCLUDE_CATEGORIES.has(p.category)) return false;
  if (WRAPPED_WORD.test(p.name) || VERSION_TAIL.test(p.name) || EXCHANGE_HEAD.test(p.name)) return false;
  return p.tvl_usd > 0;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (!listedAt) return null;
  const ms = Date.parse(asOf + "T00:00:00Z") - Date.parse(listedAt + "T00:00:00Z");
  return Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 86_400_000)) : null;
}

/** Median mcap/TVL of tokenized peers per category, plus a global fallback. */
export function categoryMultiples(protocols: Protocol[]) {
  const byCat = new Map<string, number[]>();
  for (const p of protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd < 5_000_000 || !p.category) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (ratio <= 0.01 || ratio >= 20) continue;
    byCat.set(p.category, [...(byCat.get(p.category) ?? []), ratio]);
  }
  const global = clamp(median([...byCat.values()].flat()), 0.2, 3) || 0.8;
  return { byCat, global };
}

export type Valued = {
  implied: number; multiple: number; peerCount: number; confidence: string;
  momentumFactor: number; maturityFactor: number; age: number | null;
};

/** The one value function: TVL x peer multiple x momentum x maturity. */
export function impliedValue(p: Protocol, asOf: string, mults: ReturnType<typeof categoryMultiples>): Valued {
  const peers = p.category ? (mults.byCat.get(p.category) ?? []) : [];
  // Shrink a thin category toward the global median (6 pseudo-peers): one
  // tokenized peer must not set a whole category's multiple on its own.
  const shrunk = peers.length
    ? (peers.length * median(peers) + 6 * mults.global) / (peers.length + 6)
    : mults.global;
  const multiple = clamp(shrunk, 0.15, 3);
  const confidence = peers.length >= 8 ? "high" : peers.length >= 3 ? "medium" : "low";
  // A protocol gaining TVL this week is worth more at launch than one bleeding it.
  const momentumFactor = 1 + clamp(p.change_7d ?? 0, -30, 30) / 200;
  // The longer it has run recording no token, the more overdue a launch is.
  const age = ageDays(asOf, p.listed_at);
  const maturityFactor = age === null ? 1 : 0.9 + (Math.min(age, 1095) / 1095) * 0.25;
  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * momentumFactor * maturityFactor));
  return { implied, multiple, peerCount: peers.length, confidence, momentumFactor, maturityFactor, age };
}

const FARM_BY_CATEGORY: Record<string, string[]> = {
  Dexs: [
    "Swap on {name} once a week for 8+ weeks, varying pairs and size ($20-$200 a trade is enough; budget ~$5-$30 in fees and spread).",
    "Provide liquidity in one core {name} pool for 30+ days; $100-$1,000 parked, and note the position can lose a few percent to impermanent loss.",
    "Use every {name} surface that exists - limit orders, perps, aggregator routes - at least twice each over the first month.",
    "Keep the same wallet active on {chains} and claim any points or season rewards only through {name}'s official links.",
  ],
  Lending: [
    "Supply a major asset on {name} and borrow against it, keeping health factor above 1.5; $200-$2,000 supplied for 30+ days is a credible footprint.",
    "Hold the {name} position through a full month, topping up weekly; budget ~$2-$15 in gas on {chains} and watch liquidation prices daily in volatile weeks.",
    "Repeat in a second {name} market or chain, then repay and re-borrow once to show repeat usage rather than a one-off deposit.",
    "Vote, delegate or join {name}'s points program if one opens, and keep records of balances in case a snapshot is announced.",
  ],
  Derivatives: [
    "Trade on {name} in several separate sessions over 4+ weeks with modest size; risk only what a $50-$500 margin account can lose, never wash-trade.",
    "Provide liquidity to {name}'s counterparty or vault side if offered, $100-$1,000 for 30+ days, accepting that LP returns can go negative.",
    "Vary direction, size and timing on {name} so the activity reads as genuine use, and use referral or season programs only via official links.",
    "Stay active on {chains} through at least one full season or epoch if {name} runs one; snapshots usually reward duration over volume spikes.",
  ],
  RWA: [
    "Complete {name}'s onboarding or KYC if it asks - real-world-asset protocols often gate eligibility there; allow 15-60 minutes and keep documents ready.",
    "Hold a position in {name}'s flagship product for 60+ days; $100-$2,500 is typical, and read the redemption terms before depositing.",
    "Reinvest yield or add monthly on {name} to build a balance history on {chains}, budgeting ~$2-$20 in fees.",
    "Follow {name}'s official channels for a points, governance or token announcement; RWA launches often reward verified holders first.",
  ],
  Yield: [
    "Deposit into a flagship {name} vault and leave it 30+ days; $100-$1,000 earns the track record, and vault yield can still be negative in bad weeks.",
    "Compound {name} rewards weekly and spread across 2-3 vaults or chains ({chains}) over the first month; budget ~$5-$25 in gas.",
    "Add a second deposit after 2-3 weeks so {name} sees a growing, retained balance rather than a single snapshot-day deposit.",
    "Join {name}'s official community and testnet or beta programs; early vault users are the usual first eligibility ring.",
  ],
  "Risk Curators": [
    "Deposit into a {name}-curated vault and hold 30+ days; $100-$2,000 is a credible size, and curator vaults carry the underlying protocols' risk too.",
    "Spread across two {name} vaults or chains ({chains}) and compound rewards weekly; budget ~$5-$25 in gas over the first month.",
    "Keep the balance through a full month and add once mid-way, so {name} sees retention rather than snapshot-day capital.",
    "Follow {name}'s official announcements for points or governance; curators often distribute to vault depositors first.",
  ],
  CDP: [
    "Open a {name} vault or CDP with conservative collateral (200%+ ratio) and mint a modest amount; $200-$2,000 of collateral for 30+ days.",
    "Use the minted stablecoin in one or two real places, then repay part and re-mint once over 4+ weeks to show repeat usage.",
    "Keep the {name} position healthy through volatility - check the ratio weekly; liquidation would erase both capital and farming history.",
    "Stay active on {chains} and watch {name}'s official channels for governance or points announcements.",
  ],
  Chain: [
    "Bridge a small amount to {name} through its official bridge and use 3+ apps on it weekly for 8+ weeks; budget $50-$500 in activity and ~$5-$30 in fees.",
    "Hold a balance on {name} for 60+ days and make transactions in different weeks - chain snapshots reward sustained, varied use over one busy day.",
    "Try {name}'s native staking, swaps and lending if they exist, each at least twice, from one genuine wallet.",
    "Join {name}'s testnet, quest or community programs only via official links, and never buy 'airdrop checker' tools or share a seed phrase.",
  ],
};
const FARM_DEFAULT = [
  "Use {name}'s core product weekly for 8+ weeks with real, varied activity; $50-$500 of genuine usage beats a single large snapshot-day deposit.",
  "Keep funds deposited on {name} for 30+ days where the product allows it, on {chains}; budget ~$5-$25 in gas and fees over the first month.",
  "Try each chain and feature {name} ships at least twice, so eligibility does not hinge on one surface you skipped.",
  "Join {name}'s official community, testnet or beta programs, and claim points only through official links - never share a seed phrase.",
];

export function farmSteps(p: Protocol): string[] {
  const chains = p.chains.slice(0, 3).join(", ") || "its home chain";
  const template = (p.category && FARM_BY_CATEGORY[p.category]) || FARM_DEFAULT;
  const steps = template.map((s) => s.replaceAll("{name}", p.name).replaceAll("{chains}", chains));
  steps.push(
    `One genuine wallet only: Sybil or wash activity on ${p.name} is the fastest way to be filtered out of any future distribution.`,
  );
  return steps;
}

export function riskFlags(p: Protocol, v: Valued): string[] {
  const risks: string[] = [];
  if ((p.change_7d ?? 0) < -10) risks.push(`TVL down ${Math.abs(p.change_7d!).toFixed(1)}% in 7 days - momentum is against it.`);
  if (p.chains.length <= 1) risks.push(`Single-chain concentration (${p.chains[0] ?? "one chain"}): one chain's fate is the protocol's fate.`);
  if (p.tvl_usd < 10_000_000) risks.push("Small TVL: the implied value is speculative and peer multiples are noisy here.");
  if (v.confidence === "low") risks.push(`Only ${v.peerCount} tokenized peer(s) in ${p.category ?? "its category"}: the multiple leans on the global fallback.`);
  if (v.age !== null && v.age < 90) risks.push(`Listed ${v.age} days ago: a young protocol, and young protocols rarely launch a token immediately.`);
  if (p.category === "Risk Curators" || p.category === "Onchain Capital Allocator")
    risks.push("Curator/allocator TVL is other protocols' vaults it manages, so part of this value may be double-counted.");
  return risks;
}

export type Row = ReturnType<typeof toRow>;
function toRow(p: Protocol, v: Valued, watchlist: boolean) {
  return {
    slug: p.slug,
    name: p.name,
    rank: 0,
    implied_value_usd: v.implied,
    farm_steps: farmSteps(p),
    category: p.category ?? "Other",
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d_pct: p.change_7d,
    listed_at: p.listed_at,
    age_days: v.age,
    watchlist,
    category_multiple: Math.round(v.multiple * 1000) / 1000,
    peer_count: v.peerCount,
    confidence: v.confidence,
    momentum_factor: round2(v.momentumFactor),
    maturity_factor: round2(v.maturityFactor),
    score: 0,
    risks: riskFlags(p, v),
    model_note:
      `TVL x ${v.multiple.toFixed(2)} (median mcap/TVL of ${v.peerCount} tokenized ${p.category ?? "peer"} protocols, shrunk toward the global median when peers are few, clamped 0.15-3)` +
      ` x ${v.momentumFactor.toFixed(2)} momentum x ${v.maturityFactor.toFixed(2)} maturity.`,
    why_pre_token:
      "DefiLlama records no token for it (no CoinGecko id, no symbol)" +
      (watchlist ? " and it is on the snapshot watchlist." : "; ranked here as an early find below the watchlist floor."),
  };
}

function scoreOf(r: Row): number {
  const size = clamp((Math.log10(r.tvl_usd + 1) - 5) / 5, 0, 1) * 50;
  const momentum = clamp(((r.change_7d_pct ?? 0) + 20) / 60, 0, 1) * 15;
  const breadth = clamp(r.chains.length / 8, 0, 1) * 10;
  const maturity = r.age_days === null ? 5 : clamp(r.age_days / 730, 0, 1) * 10;
  const confidence = r.confidence === "high" ? 15 : r.confidence === "medium" ? 10 : 5;
  return Math.round(clamp(size + momentum + breadth + maturity + confidence, 0, 100) * 10) / 10;
}

export function buildBoard(snapshot: Snapshot) {
  const mults = categoryMultiples(snapshot.protocols);
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const watch = new Set(snapshot.watchlist);
  const valued = new Map<string, Row>();
  for (const p of snapshot.protocols) {
    if (!watch.has(p.slug) && !isPreToken(p)) continue;
    valued.set(p.slug, toRow(p, impliedValue(p, snapshot.as_of, mults), watch.has(p.slug)));
  }
  const early = [...valued.values()]
    .filter((r) => !r.watchlist)
    .sort((a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : 1));
  const rows = [
    ...snapshot.watchlist.map((slug) => valued.get(slug)!),
    ...early.slice(0, Math.max(0, BOARD_ROWS - snapshot.watchlist.length)),
  ].sort((a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : 1));
  rows.forEach((r, i) => { r.rank = i + 1; r.score = scoreOf(r); });
  const live = snapshot.protocols.filter((p) => !recordsNoToken(p)).length;
  return {
    rows,
    stats: {
      as_of: snapshot.as_of,
      floor_usd: snapshot.floor_usd,
      protocols_scanned: snapshot.protocols.length,
      watchlist_size: snapshot.watchlist.length,
      pre_token_count: snapshot.protocols.filter(isPreToken).length,
      live_token_count: live,
      board_rows: rows.length,
      early_rows: rows.filter((r) => !r.watchlist).length,
      bySlugSize: bySlug.size,
    },
  };
}

/** The gate's board rules, checked before anything is written. */
export function boardIssue(rows: Row[], snapshot: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `board has ${rows.length} rows, outside 100-4000`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  for (const r of rows) {
    if (!slugs.has(r.slug)) return `slug ${r.slug} is not in the snapshot`;
    if (seen.has(r.slug)) return `slug ${r.slug} appears twice`;
    seen.add(r.slug);
    if (!r.name.trim()) return `row ${r.slug} has no name`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `row ${r.slug} implied value`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `row ${r.slug} farm_steps count`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `row ${r.slug} farm step length`;
  }
  for (const slug of snapshot.watchlist) if (!seen.has(slug)) return `watchlist slug ${slug} missing from board`;
  const byRank = [...rows].sort((a, b) => a.rank - b.rank);
  for (let i = 0; i < byRank.length; i++) {
    if (byRank[i]!.rank !== i + 1) return `ranks are not exactly 1..${rows.length}`;
    if (i > 0 && byRank[i]!.implied_value_usd > byRank[i - 1]!.implied_value_usd)
      return `implied value rises at rank ${i + 1}`;
  }
  if (new Set(rows.map((r) => r.implied_value_usd)).size < 2) return "every implied value is the same";
  return null;
}

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith(".")) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

function main() {
  const inputArg = arg("input", arg("snapshot", "/input"));
  const inputFile = inputArg.endsWith(".json") ? inputArg : join(inputArg, "snapshot.json");
  if (!existsSync(inputFile)) {
    process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory>\n`);
    process.exit(2);
  }
  const out = arg("output", arg("out", process.env.MAKEFUN_OUTPUT_DIR ?? "/output"));
  const snapshot = JSON.parse(readFileSync(inputFile, "utf8")) as Snapshot;
  const { rows, stats } = buildBoard(snapshot);
  const issue = boardIssue(rows, snapshot);
  if (issue) {
    process.stderr.write(`token radar: board the gate refuses: ${issue}\n`);
    process.exit(1);
  }
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "board.json"), `${JSON.stringify({ rows }, null, 2)}\n`);
  const radar = { ...stats, rows };
  writeFileSync(join(out, "data.js"), `window.RADAR = ${JSON.stringify(radar)};\n`);
  const dash = copyFiles(join(HERE, "dashboard"), join(out, "dashboard"));
  const shots = copyFiles(join(HERE, "screenshots"), join(out, "screenshots"));
  if (!dash.includes("index.html") || !dash.some((n) => n.endsWith(".css")) || !dash.some((n) => n.endsWith(".js"))) {
    process.stderr.write(`token radar: dashboard/ must hold index.html, a .css and a .js (found: ${dash.join(", ")})\n`);
    process.exit(1);
  }
  if (shots.length < 3 || shots.length > 4) {
    process.stderr.write(`token radar: screenshots/ holds ${shots.length} images, hand in 3 (board, detail, filtered)\n`);
    process.exit(1);
  }
  writeFileSync(
    join(out, "dossier.json"),
    buildDossier(out, {
      text_max_bytes: 65_536,
      screenshots: { max: 4, max_bytes: 524_288 },
      dashboard: { max_files: 400, max_bytes: 4_194_304 },
    }),
  );
  const top = rows.slice(0, 5).map((r) => `${r.name} $${r.implied_value_usd.toLocaleString("en-US")}`).join(" | ");
  process.stdout.write(
    `token radar: ${stats.protocols_scanned} protocols, ${stats.watchlist_size} watchlist, ${rows.length} rows (${stats.early_rows} early, ${stats.live_token_count} live set aside)\n` +
      `token radar: top: ${top}\n` +
      `token radar: wrote board.json, data.js, dashboard/ (${dash.length} files), screenshots/ (${shots.length}) and dossier.json to ${out}\n`,
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
