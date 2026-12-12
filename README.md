# Token Launch Radar

Entry for the make.fun bounty **Build the best token launch radar**
(`token-radar-01`, reward $1,325, entries close 14 Dec 2026 10:00 UTC /
17:00 WIB). Free to enter (`entry_fee: null`).

[![make.fun](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/corocyber99/makefun-token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/corocyber99/makefun-token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01)

## What it does

`main.ts` (Node 22, standard library only) reads the sealed DefiLlama
snapshot at `/input/snapshot.json` - 758 protocols, 40 on the watchlist -
and ranks the protocols that still record no token (no CoinGecko id, no
symbol) by implied launch value. Wrapped, staked, bridged and custodial
products of a token that already trades are excluded; protocols whose
token already trades are counted and set aside, never ranked. Every
watchlist protocol is on the board, and the rest of the board is the
strongest pre-token protocols below the $50M watchlist floor: 191 rows.

**The model, one function for every protocol:** implied value = TVL x the
median mcap/TVL of tokenized peers in the same category (shrunk toward
the global median when a category has few peers, clamped 0.15-3), nudged
by 7-day TVL momentum and by how long the protocol has run while
recording no token. Each row carries a concrete farm plan (steps, costs,
duration), risk flags, and the model inputs behind its number.

The dashboard (`dashboard/index.html` + `app.css` + `app.js`) is a static
page that renders with no network: the ranked board, a detail view per
protocol, and search / category / watchlist filters with five sort
orders. It reads `data.js`, which `main.ts` writes from the same board
as `board.json`.

## Run

Requires Node.js 22.18+ (developed on Node 24).

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
node tests/board.test.mjs   # local checks on board.json / dossier.json
```

Outputs in the output directory: `board.json`, `data.js`, `dashboard/`,
`screenshots/` (board, detail, filtered) and `dossier.json` written by
`buildDossier` from `vendor/makefun-board.ts`, the kit library copied
byte for byte. Two runs on the same snapshot write the same bytes.

Implied values are estimates of what a launch would be worth if the
record stayed as it is - not a prediction that a token will be issued,
and not financial advice. Farm plans assume one genuine wallet; never
Sybil or wash-trade.
