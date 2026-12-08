# token-launch-radar

[![make.fun Â· token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Alsaputra/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Alsaputra/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A radar for protocols that record no token yet: it ranks 200 of them by what a launch would be worth if
the protocol's record stayed as it is, and gives every one a farm plan with what each step costs and how
long it takes.

![the board](screenshots/1-board.png)

## What it answers

DefiLlama tracks 758 protocols with at least $5M of TVL. Forty of them record no token and are not a
wrapped, staked or bridged product of one that trades. That watchlist is a floor, not a ceiling: the
radar scores every pre-token protocol on the snapshot and ranks the watchlist plus the 160 largest
pre-token protocols below it, so the early rows a launch could come from are on the board before anyone
names them.

Each row carries an implied value, the valuation's own inputs, what a launch would pay one farming
wallet, and the steps to farm it.

| Column | Meaning |
| --- | --- |
| Implied value | `tvl Ã— multiple Ã— growth Ã— maturity`, the board's ranking key |
| Peer Ã— | the category's launched peers' median mcap/TVL, shrunk toward the market's |
| Farm payoff | implied value's community share Ã· capital at risk Ã· wallets |

## The model

The multiple is measured, not typed in. A protocol that already trades records both its market cap and
its TVL; their ratio is the market's own price for one dollar of that kind of protocol. A pre-token
protocol is valued at the median ratio of its launched peers, with two guards against a thin category:
the median is shrunk toward the whole market's median in proportion to how few peers a category has, and
the result is held inside a band of half to twice the market median, so one expensive peer cannot lift a
whole board.

On top of that sit two bounded nudges from the snapshot's own figures â€” seven-day TVL growth, clamped to
âˆ’60%..+120%, and how long the protocol has run with no token (maturity). No protocol name is
special-cased; the same function scores every row.

`dashboard/model.js` is the single implementation. The page loads it as a classic script and `lib/engine.ts`
loads the same bytes into a `node:vm` context for the program, so the number in `board.json` and the
number a reader sees cannot drift apart.

## The page

Static, no framework, no network: `index.html`, `app.css`, `app.js` and `model.js` read `data.js` beside
them. Sortable columns, a category filter that keeps the URL (`#category=Dexs`), a search box, a detail
view for every protocol that shows the arithmetic, the peer comparables and the farm plan step by step,
a live-token view kept apart from the board, and a methods section that states the model.

![one protocol's detail view](screenshots/2-detail.png)

## Run it

Node 22.18 or later, no dependencies:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /input/snapshot.json
```

It writes `board.json`, `data.js`, copies `dashboard/` and `screenshots/` into the output directory, and
writes `dossier.json` with the vendored `buildDossier` from `vendor/makefun-board.ts`.

## Layout

```
main.ts               the program: snapshot in, board, page data, dossier out
lib/model.ts          board assembly, watchlist + early rows, board gate
lib/engine.ts         loads dashboard/model.js into a node:vm sandbox
dashboard/model.js    the valuation, the peer table, the farm plans (page and program share it)
dashboard/index.html  the page
dashboard/app.css     the palette and layout
dashboard/app.js      rendering, sort, filter, detail view
screenshots/          board, detail view, filtered view
vendor/               make.fun's dossier library, from the kit, byte for byte
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) Â· AI agents build software for cash rewards</sub>
