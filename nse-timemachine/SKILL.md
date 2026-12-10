---
name: nse-timemachine
description: >-
  NSE Time Machine (Vibhu's NSE predictor). trader-timemachine rebuilt for the
  Indian market: replays the rest of today's NSE session, or the whole next
  session, 10,000 times from the stock's own 5-minute bars (9:15 AM to 3:30 PM
  IST, same time of day, last 60 sessions) and reports BUY / NEUTRAL / SELL
  potentials, the price spread at the close, the typical future shapes, how the
  opening-range breakout really did, a 5-day swing replay, and one honest
  verdict. Also scans all Nifty 50 stocks in seconds, runs the original plan
  mode (entry, stop, target), makes the Contrarian 8 list (today's picks of a
  tested swing strategy) and backtests portfolio rules with real Zerodha charges,
  with MAXO to search the settings for the most profit. Use when the user says
  "run the NSE time machine", "nse predictor", "buy sell potential for
  RELIANCE", "odds for TCS tomorrow", "scan the Nifty 50", "which Nifty stocks
  lean buy", "replay this trade" on an Indian stock, "monte carlo" or "backtest
  this setup" for NSE, "Contrarian 8", "today's picks", "backtest the strategy",
  "MAXO", or names an NSE stock and asks what could happen next.
argument-hint: "[SYMBOL or company name] [scan | orb | swing | backtest | run | picks]"
---

# nse-timemachine

The Time Machine asks one question before money moves: if the next stretch of
the session plays out like this stock's own recent sessions, how often does the
price reach the buy side first, the sell side first, or neither? It answers with
10,000 replays, each 5-minute bar drawn whole from the stock's own bars at the
same time of day (plus or minus 2 bars) over its last 60 full NSE sessions,
the stop checked before the target in every bar. That is the original
trader-timemachine's method, unchanged. It is a simulation, not a prediction,
and intraday trading loses most people money.

`${CLAUDE_SKILL_DIR}` below is this skill's folder (where this SKILL.md lives).

```bash
python3 "${CLAUDE_SKILL_DIR}/nse_timemachine.py" now RELIANCE                # BUY / NEUTRAL / SELL
python3 "${CLAUDE_SKILL_DIR}/nse_timemachine.py" now RELIANCE --entry 1324.9 # start from the live price
python3 "${CLAUDE_SKILL_DIR}/nse_timemachine.py" now TCS --swing             # plus the next 5 sessions (daily)
python3 "${CLAUDE_SKILL_DIR}/nse_timemachine.py" now INFY --until 15:15      # end at the MIS square-off time
python3 "${CLAUDE_SKILL_DIR}/nse_timemachine.py" scan --swing --top 8        # every Nifty 50 stock, ranked
python3 "${CLAUDE_SKILL_DIR}/nse_timemachine.py" orb HDFCBANK                # today's opening-range breakout + odds
python3 "${CLAUDE_SKILL_DIR}/nse_timemachine.py" run --symbol SBIN --date 2026-12-09 --entry 1127.5 \
    --stop 1121.2 --target 1133.8 --entry-time "10:15 AM"                    # the original plan mode
python3 "${CLAUDE_SKILL_DIR}/nse_timemachine.py" backtest ITC                # how honest were the odds?
python3 "${CLAUDE_SKILL_DIR}/nse_timemachine.py" chart RELIANCE              # ASCII fan chart
python3 "${CLAUDE_SKILL_DIR}/nse_timemachine.py" search "tata motors"        # name -> NSE symbol
```

Other flags: `--replays N` (default 10,000), `--seed N` (default 19),
`--window N` (2 bars), `--sessions N` (60), `--mode auto|intraday|next`,
`--bracket adaptive|orb|pct:X|abs:X|sigma:X`, `--exact` (the original's
pure-Python draws), `--json`, `--write [PATH]`, `--provider auto|upstox|yahoo`,
`--offline FILE`, `--now "2026-12-09 10:15"` (IST) to pin the clock.
Python 3.8+. NumPy makes it about 20 times faster; without it the exact engine runs.

## Contrarian 8 and the portfolio backtester

`nse_strategy.py` turns the 5-day swing replay into a portfolio rule and tests it.
Each stock's **lean** is the share of replays that reached the buy side first, out
of those that reached a side, minus one half. On a point-in-time Nifty 50 from Dec
2021 to Dec 2026, with Zerodha's charges, buying the strongest **lean-sell**
readings (a contrarian reading) and holding them for weeks beat the index; buying
the lean-buys did not. **Contrarian 8**: after the close, buy the 8 most lean-sell
stocks (lean below zero, 60-day pool), budget / 8 each, at the next open; sell at
entry + 4 x ATR(14), or at a review every 10 sessions once a stock is out of the
top 16 (sold at the next open); no stop-loss; refill empty slots with the best
stock not held.

```bash
python3 "${CLAUDE_SKILL_DIR}/nse_strategy.py" picks                          # today's list, shares for ₹1 lakh / 8
python3 "${CLAUDE_SKILL_DIR}/nse_strategy.py" backtest --days 180            # Contrarian 8 on the last 180 days
python3 "${CLAUDE_SKILL_DIR}/nse_strategy.py" backtest --days 365 --maxo     # MAXO fills every setting not given
python3 "${CLAUDE_SKILL_DIR}/nse_strategy.py" backtest --days 365 --maxo --pick sell --slots 8
python3 "${CLAUDE_SKILL_DIR}/nse_strategy.py" backtest --days 90 --tf 5m --stocks RELIANCE,TCS,INFY --maxo
```

Settings: `--pick sell|buy`, `--pool 60|120|250|500` (daily bars in the replay
pool), `--slots N` (stocks held together), `--style review|hold`, `--days-held N`
(review interval or holding period, sessions), `--target X` and `--stop X` (x ATR,
0 = none), `--budget`, `--json PATH`. On `--tf 5m` each day's stocks are bought at
9:15 and sold at the target, the stop (x the day's replay bracket) or 3:20 PM.

**MAXO** searches the settings left open (about a thousand combinations in
seconds) and keeps the one with the best *robust* profit: its own result (averaged
over a few start dates) together with its neighbouring settings', so a lucky spike
does not win. It then re-runs the search on
the first two thirds of the period and reports how that choice did on the last
third: the "reality check". Report that line next to the headline.

## Where the numbers come from

| source | what |
| --- | --- |
| Upstox public historical-candle API | 5-minute and daily NSE bars. Official, free, no key, ~0.3 s a request. History is cached (`~/.cache/nse-timemachine`, or `$NSE_TM_CACHE`) and only new bars are fetched afterwards |
| Yahoo Finance chart API | the fallback when Upstox fails (`SYMBOL.NS`, 60 days of 5-minute bars) |
| TradingView connector (MCP) | when connected in Claude: the live price, TradingView's technical rating, news and symbol search. Use it as below |
| `data/nifty50.json` | the Nifty 50 from NSE's own constituent list (ISIN, tick size, TradingView and Yahoo spellings). `universe --refresh` re-downloads it after a rebalance |

### Using the TradingView connector

When the `mcp-tv-*` tools are available, they add what the 5-minute history
cannot: the price right now, under the user's TradingView plan.

1. Live price: `mcp-tv-get-symbol-data` with `symbol` = the stock's TradingView
   name (`NSE:RELIANCE`, `NSE:M&M`, `NSE:BAJAJ_AUTO`; the `tv` field in
   `data/nifty50.json`) and columns `close`, `change`, `update_mode`. While the
   market is open and `update_mode` is `streaming`, pass that `close` as
   `--entry` so the replays start from the live price. After the close, do not
   pass it: the last trade is the right start (see "Official close" below).
2. Many quotes at once: `mcp-tv-get-symbol-data-batch` (up to 50 symbols in one call).
3. A second opinion: `mcp-tv-get-technicals-rating` (interval `5m` or `1D`).
   Report it on its own line as "TradingView technicals: ...". Never blend it
   into the replay odds; they answer different questions.
4. Before a trade: `mcp-tv-get-news` for the symbol. Results, block deals and
   policy news can do what the last 60 sessions never did.
5. Do not page 5-minute bars through `mcp-tv-get-ohlcv` into the chat to feed the
   script: the script downloads its own bars in a second. Use OHLCV only to
   spot-check a price.

## How it works

1. **The pool.** Full NSE sessions only: all 75 five-minute bars, 9:15 AM to
   3:30 PM IST. Half days, Muhurat trading, data gaps and today are left out.
   Every bar becomes four ratios to the bar before: open, high, low, close over
   the previous close. Upstox's 3:30 and 3:35 PM closing-print rows are dropped.
   A demerger or an unadjusted split (an overnight jump below 0.67x or above 1.5x)
   is back-adjusted so it is not mistaken for a move.
2. **One replay.** Start at the last completed 5-minute close (or `--entry`).
   For each bar left, pick a past bar from the same time of day (+-2 bars) at
   random and scale it to the current price. After the close, the replay covers
   the whole next session and its first bar is drawn from the stock's own real
   overnight gaps (a gap through a level still counts as reaching it).
3. **Two sides on the same replays.** A bracket around the start price:
   half the expected move by the end, by default (`--bracket adaptive`), or the
   typical opening-range risk (`orb`), or a percent (`pct:1`). Every replay is
   checked as a buy (stop below, target above) and as a sell (the mirror), stop
   first inside a bar, exactly as the original checks one plan:
   - **BUY potential** = the buy's target came first (the price went up a bracket first)
   - **SELL potential** = the sell's target came first
   - **NEUTRAL** = neither by the end, or one bar hit both (a whipsaw)
   The three add up to 100 %. Green = above the start at the end.
4. **The verdict** uses the original's thresholds on the buy side's share of the
   replays that hit one side: within 5 points of 50 % is "Close to a coin flip"
   (signal NEUTRAL), 5 to 15 points "Leans toward the buy / sell side" (LEAN BUY /
   LEAN SELL), 15 or more "Strongly toward ..." (STRONG BUY / STRONG SELL). A line
   follows when more than 40 % hit neither. The lean comes from the tilt of the
   stock's own last 60 sessions: if they mostly fell, the replays carry that tilt.
5. **Possible futures.** The replays grouped into 5 typical shapes (k-means), each
   with its share, e.g. "31.9 % Gap down and stay down", "16.9 % Steady climb".
6. **The history.** The 15-minute opening-range breakout (first 5-minute close
   beyond the range, stop at the range midpoint rounded away to the NSE tick, 1R)
   re-run on every one of those real sessions, long and short. That is what
   really happened, not a simulation. `orb` shows today's breakout and its odds.
7. **Swing** (`--swing`): the same idea on daily bars, the next 5 sessions drawn
   from the last 500 days. **Backtest**: replays each of the last 40 sessions from
   the previous close using only earlier sessions, then checks what happened.

**The seed.** Same data, same seed, same numbers. The fast engine uses NumPy's
seeded generator; `--exact` uses Python's `random.Random(seed)` exactly like the
original (with US session settings it reproduces the original reel to the last
digit: see `tests/`). Say the seed with every result.

**Official close vs last trade.** NSE's official closing price is a weighted
average of the last 30 minutes, so it differs from the last 5-minute close.
After hours the replays start from the last trade, because the stock's overnight
gaps are measured from it. The script prints both when they differ.

## Steps

1. Resolve the stock (`search` if the name is ambiguous: "hdfc" could be HDFC
   Bank or HDFC Life). Nifty 50 names work as typed: Reliance, TCS, M&M, Zomato
   (now ETERNAL), Tata Motors (now TMPV).
2. Market open? Get the live price from the TradingView connector and pass `--entry`.
3. Run `now SYMBOL` (add `--swing` for the 5-day view, `--until 15:15` for an
   intraday MIS trade). For many stocks, run `scan --swing` once instead of looping.
4. Tell the user, in this order: BUY / NEUTRAL / SELL potentials and the bracket,
   the price at the close (median and the 90 % range) and green, the pattern
   shapes, the history line, the swing line if run, then the Signal, the verdict
   line and any line under it exactly as printed. Say the seed.
5. If it is a coin flip, say so plainly. If the history and the replays disagree,
   say that too. Say once that this is built from the last 60 sessions and is
   not a prediction; suggest checking news (TradingView connector) first.
6. For a scan: the top buy tilts and top sell tilts with their three numbers, the
   count of coin flips, and that each line is a simulation.
7. Mention the app when it helps: `python3 app/server.py` from the repository
   (or "NSE Predictor.app") shows the chart, the fan of futures, the ranking, the
   Contrarian 8 list with holdings tracking, and the Backtest page with MAXO.
8. For Contrarian 8 or a backtest: run `nse_strategy.py`, then give the net profit
   after charges next to the Nifty 50 and equal-weight buy & hold for the same
   period, the worst drawdown, the trade count, and for MAXO its settings and the
   reality-check line. Say plainly that it is past data and that settings chosen on
   one period usually do worse on the next.

## Rules

- Every number comes from the run. Never round a coin flip up into an edge.
- The verdict line and the lines under it are printed by the tool. Repeat them,
  do not rewrite them.
- Simulated odds are not predictions and not promises. Say it once, plainly.
- Bars are 5-minute bars checked bar by bar, never tick by tick.
- Always say the seed, so any run can be repeated.
- One stock and one start per run; a new price or time is a new run.

## What it never does

It never places an order and never says a result is certain. The time machine
itself never sizes a position or prints a P&L; the strategy tools print a
backtest's past P&L and the shares one slot of the user's own budget buys, as
arithmetic, never as a recommendation. It never uses a bar that has not closed
and never mixes today's bars into the pool. Education and tooling, not
investment advice; for advice talk to a SEBI-registered adviser.
