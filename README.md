# Token Launch Radar

[![make.fun bounty](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/leschk48-ux/makefun-token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/leschk48-ux/makefun-token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01)

Entry for the make.fun bounty [Build the best token launch radar](https://make.fun/bounty/token-radar-01).

A static dashboard ranking every protocol in the sealed DefiLlama snapshot
that records no token and could plausibly launch one: all 40 watchlist
protocols, the above-floor protocols the house rule left out, and every
eligible protocol below the $50M floor (197 ranked rows). Exchanges,
bridges, wrapped/staked products and versioned pools are set aside with the
reason shown; live-token protocols serve only as comparables.

## Value model

`implied value = TVL × category comp multiple × momentum × seasoning × breadth`

- **Comp multiple**: median market-cap/TVL of token-bearing peers in the same
  category in the snapshot, shrunk in log space toward the global median
  (6 pseudo-peers) so one outlier peer cannot set a category's multiple,
  capped at 0.90×.
- **Momentum**: `1 + clamp(7d TVL change, −40%, +60%) × 0.35`.
- **Seasoning**: 0.75→1.10 over three years tracked with no token.
- **Breadth**: up to +15% for multi-chain reach.
- The value range widens when the comp set is thin. A separate 0–100
  readiness score (age, momentum, scale, breadth) never enters the value.

Each row carries a category-specific farm plan with capital tier, chain,
cost, time and risk. This prices a token *if* one launched on today's
record; it does not predict that one will, and is not financial advice.

## Run

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

Node 22, standard library only, no network. Deterministic: same snapshot,
same bytes. Open `out/dashboard/index.html` to view the board.

MIT licensed.
