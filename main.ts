// Token Launch Radar — make.fun bounty token-radar-01
// Reads a DefiLlama protocol snapshot (sealed kit snapshot if provided,
// otherwise the public DefiLlama protocols endpoint), finds protocols that
// still record no token and are not wrapped/staked products of a traded
// token, ranks them by implied launch value, and writes:
//   board.json, dossier.json, dashboard/index.html (static, no network)
// Usage: node main.ts [--snapshot <file>] [--out <dir>] [--limit 150]
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { makeDossier } from "./vendor/makefun-board.ts";

const ROOT = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const arg = (k: string, d = "") => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const OUT = arg("--out", ROOT);
const LIMIT = Math.max(100, Number(arg("--limit", "150")) || 150);

type P = Record<string, any>;
const num = (v: any) => (typeof v === "number" && isFinite(v) ? v : 0);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const median = (xs: number[]) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

// Categories that are wrappers / staking products / custodial, not
// independent tokenless protocols awaiting a launch.
const EXCLUDE_CATEGORIES = new Set([
  "CEX", "Liquid Staking", "Liquid Restaking", "Staking", "Restaking",
  "Yield Aggregator", "Bridge", "Canonical Bridge", "Cross Chain Bridge",
  "Chain", "Reserve Currency", "Indexes", "NFT Lending",
  // Curators/allocators: TVL is other protocols' vaults they curate
  // (double-counted), not a product users farm for a future token.
  "Risk Curators", "Onchain Capital Allocator",
  // Wrapped-asset products of a traded underlying.
  "Stablecoin Wrapper", "Anchor BTC", "Restaked BTC", "Decentralized BTC",
  "Staking Pool", "CeDeFi",
]);
const WRAPPED_NAME = /\b(wrapped|staked|liquid staking|liquid restaking|restaked|bridged)\b/i;

export function isTokenless(p: P): boolean {
  const sym = String(p.symbol ?? "").trim();
  const hasSymbol = sym !== "" && sym !== "-" && sym.toLowerCase() !== "null";
  if (hasSymbol) return false;
  if (p.gecko_id) return false;
  if (num(p.mcap) > 0) return false;
  if (EXCLUDE_CATEGORIES.has(String(p.category ?? ""))) return false;
  if (WRAPPED_NAME.test(String(p.name ?? ""))) return false;
  // Child of a parent protocol usually inherits the parent's token.
  if (p.parentProtocol) return false;
  return num(p.tvl) > 0;
}

const FARM: Record<string, string[]> = {
  Dexs: ["Swap on the protocol weekly (vary pairs and size)", "Provide LP in a core pool and keep it for 30+ days", "Use limit orders / perps if offered", "Vote or delegate if a points/governance program opens"],
  Lending: ["Supply a major asset and borrow against it (keep health factor > 1.5)", "Maintain the position 30+ days; top up monthly", "Try every market/chain the protocol supports", "Repay and re-borrow once to show repeat usage"],
  "Yield": ["Deposit into a flagship vault", "Compound rewards weekly", "Spread across 2-3 vaults/chains", "Keep a balance through a full month"],
  Derivatives: ["Trade perps/options with modest size, several sessions", "Provide liquidity to the counterparty vault if offered", "Avoid wash trading: vary direction, size and timing", "Use referral / season programs only via official links"],
  default: ["Use the core product weekly with real, varied activity", "Keep funds deposited 30+ days where applicable", "Try each chain/feature the protocol ships", "Join official community channels and testnet/beta programs", "Never Sybil: one genuine wallet, no wash volume"],
};
const farmPlan = (cat: string) => FARM[cat] ?? FARM.default;

async function loadSnapshot(): Promise<{ rows: P[]; source: string }> {
  const candidates = [arg("--snapshot"), process.env.SNAPSHOT_PATH ?? "",
    join(ROOT, "snapshot.json"), join(ROOT, "data/snapshot.json"),
    join(ROOT, "in/snapshot.json"), join(ROOT, "vendor/snapshot.json")].filter(Boolean);
  for (const c of candidates) {
    if (existsSync(c)) {
      const raw = JSON.parse(readFileSync(c, "utf8"));
      const rows = Array.isArray(raw) ? raw : raw.protocols ?? raw.data ?? [];
      if (rows.length) return { rows, source: `snapshot file: ${c}` };
    }
  }
  const url = "https://api.llama.fi/protocols";
  const res = await fetch(url, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`DefiLlama fetch failed: ${res.status}`);
  const rows = await res.json();
  return { rows, source: `public DefiLlama endpoint ${url} (no sealed snapshot found)` };
}

export function buildBoard(all: P[], limit = LIMIT) {
  // Category multiple: median mcap/TVL of tokenized peers in same category.
  const byCat = new Map<string, number[]>();
  for (const p of all) {
    const t = num(p.tvl), m = num(p.mcap);
    if (t > 1e6 && m > 0 && p.category) {
      const r = m / t; if (r > 0.01 && r < 20) byCat.set(p.category, [...(byCat.get(p.category) ?? []), r]);
    }
  }
  const globalMult = clamp(median([...byCat.values()].flat()), 0.2, 3) || 0.8;
  const watch = all.filter(isTokenless).sort((a, b) => num(b.tvl) - num(a.tvl));
  const rows = watch.slice(0, limit).map((p, i) => {
    const tvl = num(p.tvl);
    const peers = byCat.get(p.category) ?? [];
    const mult = clamp(median(peers) || globalMult, 0.15, 3);
    const confidence = peers.length >= 8 ? "high" : peers.length >= 3 ? "medium" : "low";
    const impliedFdvUsd = Math.round(tvl * mult);
    const chains: string[] = Array.isArray(p.chains) ? p.chains : [];
    const ch7 = num(p.change_7d), ch1 = num(p.change_1d);
    const audits = num(p.audits);
    // Score 0-100: size dominates, then momentum, breadth, audits.
    const score = Math.round(clamp(
      clamp((Math.log10(tvl + 1) - 5) / 5, 0, 1) * 55 +
      clamp((ch7 + 20) / 60, 0, 1) * 15 +
      clamp(chains.length / 8, 0, 1) * 10 +
      clamp(audits / 3, 0, 1) * 10 +
      clamp(mult / 2, 0, 1) * 10, 0, 100) * 10) / 10;
    const risks: string[] = [];
    if (ch7 < -10) risks.push(`TVL down ${ch7.toFixed(1)}% in 7d`);
    if (chains.length <= 1) risks.push("Single-chain concentration");
    if (!audits) risks.push("No audits recorded on DefiLlama");
    if (tvl < 1e7) risks.push("Small TVL: launch value is speculative");
    return {
      rank: i + 1, slug: String(p.slug ?? p.name), name: String(p.name),
      category: String(p.category ?? "Other"), chains, tvlUsd: Math.round(tvl),
      change1dPct: Math.round(ch1 * 100) / 100, change7dPct: Math.round(ch7 * 100) / 100,
      audits, url: String(p.url ?? ""), twitter: String(p.twitter ?? ""),
      categoryMultiple: Math.round(mult * 1000) / 1000, peerCount: peers.length, confidence, impliedFdvUsd,
      impliedValueNote: `TVL x ${mult.toFixed(2)} (median mcap/TVL of tokenized ${p.category ?? "peer"} protocols, clamped 0.15-3)`,
      score, farmPlan: farmPlan(String(p.category ?? "")), risks,
      whyTokenless: "DefiLlama records no symbol, no CoinGecko id and no market cap; not a wrapped/staked product category and no parent protocol.",
    };
  });
  // Re-rank by score-weighted implied value, keep TVL rank visible via order.
  const confW = (r: (typeof rows)[number]) => r.confidence === "high" ? 1 : r.confidence === "medium" ? 0.85 : 0.6;
  rows.sort((a, b) => b.impliedFdvUsd * (0.5 + b.score / 100) * confW(b) - a.impliedFdvUsd * (0.5 + a.score / 100) * confW(a));
  rows.forEach((r, i) => (r.rank = i + 1));
  return { rows, watchlistTotal: watch.length, globalMult };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const usd = (v: number) => v >= 1e9 ? `$${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : `$${Math.round(v).toLocaleString("en-US")}`;

export function dashboardHtml(rows: ReturnType<typeof buildBoard>["rows"], meta: any): string {
  const cats = [...new Set(rows.map((r) => r.category))].sort();
  const data = JSON.stringify(rows).replace(/</g, "\\u003c");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Token Launch Radar</title><style>
:root{--bg:#0b1020;--card:#141b33;--ink:#e8ecf8;--mut:#93a0c2;--acc:#5eead4;--warn:#fbbf24}
*{box-sizing:border-box}body{margin:0;font:15px/1.5 system-ui,sans-serif;background:var(--bg);color:var(--ink)}
header,main{max-width:1180px;margin:auto;padding:20px}h1{margin:0;font-size:30px}.sub{color:var(--mut)}
.stats{display:flex;gap:12px;flex-wrap:wrap;margin:16px 0}.stat{background:var(--card);border-radius:12px;padding:12px 16px}
.stat b{font-size:20px;color:var(--acc)} .controls{display:flex;gap:10px;flex-wrap:wrap;margin:14px 0}
input,select{background:var(--card);color:var(--ink);border:1px solid #2a3557;border-radius:8px;padding:9px 12px}
table{width:100%;border-collapse:collapse;background:var(--card);border-radius:12px;overflow:hidden}
th,td{padding:10px 12px;text-align:left;border-bottom:1px solid #232c4a}th{color:var(--mut);font-size:12px;text-transform:uppercase}
tr.row{cursor:pointer}tr.row:hover{background:#1a2342}.bar{height:6px;background:#232c4a;border-radius:3px}.bar i{display:block;height:6px;background:var(--acc);border-radius:3px}
.pos{color:var(--acc)}.neg{color:#f87171}#detail{background:var(--card);border-radius:12px;padding:18px;margin-top:16px;display:none}
.tag{background:#232c4a;border-radius:20px;padding:2px 10px;font-size:12px;margin-right:6px}.risk{color:var(--warn)}
footer{color:var(--mut);font-size:13px;padding:20px;max-width:1180px;margin:auto}</style></head><body>
<header><h1>🛰️ Token Launch Radar</h1><p class="sub">Tokenless DefiLlama protocols ranked by implied launch value. Source: ${esc(meta.source)} · Generated ${esc(meta.generatedAt)} · Static page, no network needed.</p>
<div class="stats"><div class="stat"><b>${rows.length}</b><br>board rows</div>
<div class="stat"><b>${meta.watchlistTotal}</b><br>tokenless watchlist</div>
<div class="stat"><b>${usd(rows.reduce((a, r) => a + r.tvlUsd, 0))}</b><br>board TVL</div>
<div class="stat"><b>${usd(rows.reduce((a, r) => a + r.impliedFdvUsd, 0))}</b><br>implied FDV</div></div>
<div class="controls"><input id="q" type="search" placeholder="Search name, slug, chain…" aria-label="Search">
<select id="cat" aria-label="Category"><option value="">All categories</option>${cats.map((c) => `<option>${esc(c)}</option>`).join("")}</select>
<select id="sort" aria-label="Sort"><option value="rank">Sort: rank</option><option value="tvlUsd">TVL</option>
<option value="impliedFdvUsd">Implied FDV</option><option value="score">Score</option><option value="change7dPct">7d change</option></select>
<span id="count" class="sub"></span></div></header>
<main><table><thead><tr><th>#</th><th>Protocol</th><th>Category</th><th>TVL</th><th>7d</th><th>Implied FDV</th><th>Score</th></tr></thead>
<tbody id="tbody"></tbody></table><section id="detail" aria-live="polite"></section></main>
<footer>Method: tokenless = no symbol, CoinGecko id or market cap on DefiLlama; wrapped/staked-product categories, CEXs and child protocols excluded. Implied FDV = TVL × median mcap/TVL of tokenized peers in the same category (clamped). Estimates, not financial advice. Farm plans assume genuine single-wallet usage; never Sybil.</footer>
<script>const ROWS=${data};const $=id=>document.getElementById(id);
const usd=v=>v>=1e9?'$'+(v/1e9).toFixed(2)+'B':v>=1e6?'$'+(v/1e6).toFixed(1)+'M':'$'+Math.round(v).toLocaleString();
function render(){const q=$('q').value.toLowerCase(),cat=$('cat').value,sort=$('sort').value;
let r=ROWS.filter(x=>(!cat||x.category===cat)&&(!q||(x.name+' '+x.slug+' '+x.chains.join(' ')).toLowerCase().includes(q)));
r=[...r].sort((a,b)=>sort==='rank'?a.rank-b.rank:b[sort]-a[sort]);
$('count').textContent=r.length+' shown';
$('tbody').innerHTML=r.map(x=>'<tr class="row" data-slug="'+x.slug+'"><td>'+x.rank+'</td><td><b>'+x.name+'</b><br><small>'+x.chains.slice(0,3).join(', ')+'</small></td><td>'+x.category+'</td><td>'+usd(x.tvlUsd)+'</td><td class="'+(x.change7dPct>=0?'pos':'neg')+'">'+x.change7dPct+'%</td><td>'+usd(x.impliedFdvUsd)+'</td><td>'+x.score+'<div class="bar"><i style="width:'+x.score+'%"></i></div></td></tr>').join('');
document.querySelectorAll('tr.row').forEach(tr=>tr.onclick=()=>detail(tr.dataset.slug));}
function detail(slug){const x=ROWS.find(r=>r.slug===slug);if(!x)return;const d=$('detail');d.style.display='block';
d.innerHTML='<h2>#'+x.rank+' '+x.name+'</h2><p>'+x.chains.map(c=>'<span class="tag">'+c+'</span>').join('')+'</p>'
+'<p><b>TVL</b> '+usd(x.tvlUsd)+' · <b>Implied FDV</b> '+usd(x.impliedFdvUsd)+' · <b>Score</b> '+x.score+'/100 · <b>Audits</b> '+x.audits+'</p>'
+'<p>'+x.whyTokenless+'</p><p><i>'+x.impliedValueNote+'</i></p>'
+(x.url?'<p><a href="'+x.url+'" style="color:var(--acc)">Official site</a></p>':'')
+'<h3>Farm plan</h3><ol>'+x.farmPlan.map(s=>'<li>'+s+'</li>').join('')+'</ol>'
+(x.risks.length?'<h3>Risks</h3><ul>'+x.risks.map(s=>'<li class="risk">'+s+'</li>').join('')+'</ul>':'');
d.scrollIntoView({behavior:'smooth'});}
['q','cat','sort'].forEach(id=>$(id).addEventListener('input',render));render();
if(location.hash)detail(decodeURIComponent(location.hash.slice(1)));</script></body></html>`;
}

async function main() {
  const { rows: all, source } = await loadSnapshot();
  const { rows, watchlistTotal } = buildBoard(all);
  if (rows.length < 100) throw new Error(`board has only ${rows.length} rows (<100)`);
  const meta = { source, generatedAt: new Date().toISOString(), protocolsScanned: all.length, watchlistTotal };
  mkdirSync(join(OUT, "dashboard"), { recursive: true });
  writeFileSync(join(OUT, "board.json"), JSON.stringify({ meta, rows }, null, 2));
  writeFileSync(join(OUT, "dossier.json"), JSON.stringify(makeDossier(rows, meta), null, 2));
  writeFileSync(join(OUT, "dashboard/index.html"), dashboardHtml(rows, meta));
  console.log(`board rows=${rows.length} watchlist=${watchlistTotal} scanned=${all.length}`);
  console.log(`top: ${rows.slice(0, 5).map((r) => `${r.name} ${usd(r.impliedFdvUsd)}`).join(" | ")}`);
  console.log(`source: ${source}`);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
