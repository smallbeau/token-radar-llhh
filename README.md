# Token Radar 6 — fitted value × peer odds, every claim held-out tested

[![Token Radar](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![Rank](https://make.fun/badge/token-radar-01/smallbeau/token-radar-llhh/rank.svg)](https://make.fun/bounty/token-radar-01)
[![Reward](https://make.fun/badge/token-radar-01/smallbeau/token-radar-llhh/reward.svg)](https://make.fun/bounty/token-radar-01)

A token launch radar for [make.fun's token-radar-01 bounty](https://make.fun/bounty/token-radar-01):
every eligible pre-token protocol in the sealed DefiLlama snapshot, ranked by expected
value — a fitted launch value multiplied by token odds from a logit over the snapshot's
own dated peers. The value model calibrates only on standalone traded tokens and keeps a
term only if it improves both walk-forward and leave-one-out held-out tests; the odds
logit keeps a term only if it improves both ten-fold and walk-forward Brier scores with a
bootstrap-stable sign, and its quality is stated as Brier improvement against the base
rate under both validations. Intervals are calibrated from held-out residuals with
measured coverage, rank ranges and top-10 stability come from 200 bootstrap refits, and
every farm plan is netted pro-rata to a FARM / THIN / SKIP verdict at two tickets
($5,000 and $25,000), because a pro-rata share grows with the ticket. The dashboard
reconciles all 758 snapshot protocols (198 ranked + 416 whose token is recorded + 144
excluded products) and lists all 40 watchlist slugs with their ranks.

## The model (radar-6)

```
launch   = round( tvl_usd x exp( -1.4246 - 1.4099 x (log10_tvl - 7.5521)
                                 - 0.1040 x (extra_chains - 1.913) ) )
           log10_tvl winsorised to the calibration range 6.7029..10.0083; ratio clamped 0.005..2
odds     = sigmoid( -0.0229 + 0.7958 x z(ln age) + 0.3190 x z(ln TVL) )
expected = round( launch x odds )
farm     = expected x 7% x ticket/(TVL+ticket) - gas - slippage - bridge - T-bill cost
           verdicts stated at ticket $5,000 and $25,000 (the larger ticket buys a larger share)
```

- **Calibration set.** Of 119 live-token protocols, 92 are standalone traded tokens under
  the board's own exclusions (no bridge/staking wrappers, versioned pools or exchanges);
  those 92 price the board. Flat baseline (×0.2293 median ratio): typical miss ×6.51
  walk-forward, ×5.46 leave-one-out (miss = exp of mean absolute log error).
- **Value ladder** (kept only if both held-out misses improve; walk-forward trains on the
  older 35 dated comps and prices the newer 35):
  - Scale curve (log10 TVL): coef −1.3954 in its trial, −1.4099 final (bootstrap s.e.
    0.2797, sign stable 100%), miss ×4.60 / ×4.38 — **kept**. Launch grows about as
    TVL^0.39.
  - Category ridge effects (λ=4, tested after scale): ×4.42 / ×4.40 — dropped (LOO
    worsens). Weekly growth (coef −2.2446): ×4.47 / ×4.59 — dropped. Age window shape
    (coef −1.6257): ×4.63 / ×4.52 — dropped. Chain count (coef −0.1040, s.e. 0.0962,
    sign stable 87%): ×4.51 / ×4.33 — **kept**. Placebo, growth shuffled by a fixed
    rotation (coef −0.7939): ×4.75 / ×4.39 — dropped, as a noise control should be.
  - Final model miss ×4.51 walk-forward / ×4.33 LOO against flat ×6.51 / ×5.46; RMSE
    2.1141 / 1.9769 against flat 2.5348 / 2.2005.
- **Token odds from dated peers.** 383 dated peers pass the board's exclusions; 192 have
  a token recorded (base rate 0.5013). Against that base rate the final logit improves
  Brier by 14.4% ten-fold (0.2158 vs 0.2520) and by 30.0% walk-forward (0.2466 vs
  0.3523) — it beats the base rate under both validations, so the board ranks by
  expected value. The logit keeps a term only if ten-fold and walk-forward Brier both
  improve and its sign holds in ≥90% of 200 bootstrap refits: ln age (coef 0.7882,
  Brier 0.2194 / 0.2486, sign 100%) — **kept**; category token share (0.7880, 0.2173 /
  0.2488, 100%) — dropped (walk-forward worsens by 0.0002); ln TVL size (0.3190,
  0.2158 / 0.2466, 100%) — **kept**; 7-day growth (−0.5234, 0.2126 / 0.2467, 100%) —
  dropped (walk-forward worsens by 0.0001); ln chain count (−0.1328, 0.2150 / 0.2437,
  89.5%) — dropped (sign stability under 90%); placebo (−0.0669, 0.2173 / 0.2475,
  78%) — dropped. Odds by listing year fall from 0.903 (2022 peers) to 0.301 (2026
  peers): age carries the signal, which is why the walk-forward test is the hard one.
- **Calibrated intervals, measured coverage.** P25–P75 and P10–P90 come from held-out
  residual quantiles (q10 −2.5114, q90 +2.2204 in log ratio). Leave-one-out coverage
  sits near nominal: 48% / 78% against 50% / 80%. The harder walk-forward split
  undercovers — 57% / 63% on its 35 newer comps — and that figure is stated in every
  detail view, so intervals for recently listed protocols should be read as optimistic.
  Rank ranges are 5th–95th percentiles over 200 bootstrap refits of both models
  (median width 39 ranks); across those refits the board's top 10 overlaps the refit
  top 10 by 8.7 of 10 on average, and rank 1 (Sentora Curator, expected $28,139,836 =
  $41,345,630 launch × 0.6806 odds) holds #1–#6 and sits in the top 10 in 99% of
  refits.
- **Farm verdicts, pro-rata at two tickets.** At a 7% drop pool shared by deposit
  share, net of itemised gas, 0.1% slippage, bridge fees and a 5%/year T-bill
  benchmark: at a $5,000 ticket, FARM 20 rows, THIN 37, SKIP 141; at a $25,000 ticket
  the larger deposit buys a larger share and the board reads FARM 90, THIN 12, SKIP
  96 — 82 verdicts change with size, including 33 rows that are SKIP at $5,000 and
  FARM at $25,000. Rank 1 is SKIP at both sizes (net −$58.05 at $5,000, −$155.95 at
  $25,000; no ticket breaks even — net peaks below zero as the T-bill cost scales).
  The best farm rate is Katana DEX: $52.66/hour at $5,000, $312.95/hour at $25,000.
  Plans are ten steps; step three states both verdicts and step eight recomputes the
  drop share at both sizes against break-even.
- **Integrity strip.** The dashboard re-checks itself live with nine checks: 40/40
  coverage, ranks 1..198 contiguous, monotonic expected value, 198/198 rows rebuilt
  in-page matching the board, 198/198 dual-ticket verdicts matching at $25,000,
  intervals and rank ranges bracketing, 10 valid farm steps per row, live-token
  isolation, and dossier text within 65,536 bytes with no truncation.
- **Dashboard:** KPI comparison cards (model miss vs flat, Brier improvement vs base
  under both validations, LOO coverage vs nominal, dual-ticket verdict counts,
  bootstrap top-10 overlap), formula and accounting strips, value/odds/interval
  evidence tables (odds stated as improvement against the base rate), bootstrap rank
  ranges with per-row top-10 share, dual-ticket verdict badges on every board row, a
  full-page detail (launch and odds decompositions, nearest priced peers, dual-ticket
  farm economics, drop-share matrix with per-cell verdicts, 10 steps, LOO and
  walk-forward coverage stated side by side), a comps evidence page (Value-vs-TVL
  scatter with the fitted curve against the flat median, all 92 comps with fitted
  ratios and residuals), a sandbox (ticket with $5,000/$25,000 quick-set, drop pool,
  launch scale) with preview re-ranking, CSV export with both verdict sets, and a
  farm guide. Four screenshots: cover, detail, FARM-filtered board, comps evidence.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

Node.js 22.18 or later, standard library only. `main.ts` reads the snapshot, writes
`board.json`, the static `dashboard/` (no network), four `screenshots/`, and
`dossier.json`. The program runs twice with byte-identical output.
