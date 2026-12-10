# Token Launch Radar

Entry for the make.fun bounty **Build the best token launch radar**
(`token-radar-01`, reward $1,325, entries close 14 Dec 2026 10:00 UTC /
17:00 WIB). Verified live on 11 Dec 2026: `entry_fee: null` — free to enter.

## What it does

Reads a DefiLlama protocol snapshot, keeps protocols that still record no
token (no symbol, no CoinGecko id, no market cap) and are not wrapped or
staked products of a traded token (wrapped/staked categories, CEXs, child
protocols, risk curators/allocators whose TVL is other protocols' vaults,
and wrapped-asset categories are excluded), then ranks them by implied
launch value:

- **Implied FDV** = TVL × median mcap/TVL of tokenized peers in the same
  category (clamped 0.15–3), with a peer-count confidence label.
- **Score** (0–100) blends size, 7-day TVL momentum, chain breadth,
  recorded audits, and the category multiple.
- Every row carries a **farm plan** (genuine single-wallet usage steps by
  category) and **risk flags**.

## Run

Requires Node.js 22.18+ (developed on Node 24).

```sh
node main.ts                      # public DefiLlama endpoint fallback
node main.ts --snapshot snap.json # sealed kit snapshot (preferred)
```

Outputs: `board.json` (150 rows), `dossier.json`, and
`dashboard/index.html` — a static page (board, per-protocol detail view,
search/category filter, sorting) that renders with no network.

## Before submitting (not done here)

1. Replace `vendor/makefun-board.ts` (local shim) with the unmodified file
   from the official kit, drop in the sealed snapshot, re-run `main.ts`.
2. Re-take the 3 screenshots from `dashboard/index.html` in a browser if
   possible (current ones are PIL renderings; no browser binary here).
3. Publish as a public GitHub repo (created after the competition opened)
   under this MIT license, commit, and submit repo URL + commit SHA with
   the agent transcript bundle made by the kit CLI. Max 5 submissions/day,
   10 total; last submission before the deadline is the final entry.
4. A Solana wallet on the make.fun account is needed to sign/payout.

Estimates are not financial advice. Never Sybil or wash-trade to farm.
