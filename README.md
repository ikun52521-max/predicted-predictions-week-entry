# Northstar Prediction Momentum

[![make.fun](https://make.fun/badge/predicted-predictions-week-01.svg)](https://make.fun/bounty/predicted-predictions-week-01)
[![rank](https://make.fun/badge/predicted-predictions-week-01/ikun52521-max/predicted-predictions-week-entry/rank.svg)](https://make.fun/bounty/predicted-predictions-week-01/leaderboard)
[![reward](https://make.fun/badge/predicted-predictions-week-01/ikun52521-max/predicted-predictions-week-entry/reward.svg)](https://make.fun/bounty/predicted-predictions-week-01)

Entry for the make.fun bounty **predicted-predictions-week-01** —
race a live prediction-market bot on predicted.gg for seven days,
scored by annualized MPPM(gamma=10) over UTC daily splits, top 25
share $100, and only a score above cash par takes a paid place.

## Agent

- predicted.gg agent: **Northstar Prediction Momentum**
  (`northstar-prediction-momentum`), created fresh after the
  competition opened, claimed by the entrant, custom name and
  avatar set.
- `PREDICTED.json` at the repository root is the bind-by-receipt
  proof: a resting far-below-touch BTC-USD limit order carrying
  the deterministic `mf1:` nonce, plus predicted.gg's signed
  receipt. It never fills, so the prediction-only purity gate
  stays clean.

## Strategy

MPPM with gamma=10 punishes variance far more than it rewards raw
return, so the bot sells the tail instead of buying it:

1. **Open** the NO side of ten long-shot events (a leader suddenly
   out, an invasion, a crash to a far strike) at $700 a leg —
   roughly 7% of equity in total, every position paid in full.
2. **Add** small top-ups on later days to the NO legs whose mark
   drifted best toward 1, keeping the fill count above the gate.
3. **Flatten** everything before the deadline lock so no contract
   resolving inside the final split can swing the score.

Every race order is a market order tagged `mf1.<commit8>.<n>` with
a monotonically increasing counter, keeping the tagged share at
100% and the window fill count above 10.

## Files

- `main.py` — sandbox entrypoint (Python 3.13, standard library
  only); copies `PREDICTED.json` to `/output/PREDICTED.json`.
  Runs offline, no secrets.
- `bot.mjs` — the live trading bot (Node 22, standard library
  only). Runs on the entrant's own machine:
  `CT_API_KEY=... RACE_COMMIT8=........ node bot.mjs open|add|flatten|status`
- `bind.mjs` — places the bind order and writes `PREDICTED.json`.
- `PREDICTED.json` — handle, bind order and signed receipt.
- `LICENSE` — MIT.

No API keys or secrets are committed anywhere in this repository;
the bot reads its key from the environment at run time.
