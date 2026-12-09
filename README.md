# vibhu-nse-predictor-skill

**The NSE Time Machine.** Before you trade a Nifty 50 stock, replay the rest of today's
session (or the whole next session) 10,000 times from that stock's own recent 5-minute
bars, and see how often the price reached the buy side first, the sell side first, or
neither.

```
RELIANCE (Reliance Industries Ltd.) · NSE · ₹1,320.40 at 3:30 PM IST, 2026-12-09 · data: upstox 5-min bars
10,000 replays of the NEXT session, 9:15 AM to 3:30 PM IST (75 five-minute bars), seed 19.

  BUY potential    42.0 %   up ₹10.00 first (₹1,330.40), typically by 9:20 AM
  NEUTRAL           2.7 %   neither by 3:30 PM (2.7 %), or one bar hit both (0.0 %)
  SELL potential   55.3 %   down ₹10.00 first (₹1,310.40), typically by 9:20 AM

Signal: LEAN SELL
Leans toward the sell side: buy side first 42.0 % vs sell side first 55.3 %.
```

It is a Claude skill (`nse-timemachine/`), a command-line tool, and a small app for your
Mac that shows the chart, the fan of possible futures and a ranking of all 50 stocks.

![The app: buy, neutral and sell potentials and the fan of possible futures](docs/screenshot-result.png)

## Where it comes from

This is [`trader-timemachine`](https://github.com/Jakeschincariol/day-trader-skill) by
Jake Schincariol (MIT), rebuilt for the Indian market without changing how it thinks:
each replayed 5-minute bar is drawn whole from the stock's own bars at the same time of
day (plus or minus 2 bars) over its last 60 full sessions, the stop is checked before the
target inside every bar, the same rule is re-run on every real past session, and the
verdict uses the original's 5 and 15 point thresholds. With US session settings, the
exact engine here reproduces the original's published TSLA reel to the last digit
(odds, fan bands, sample paths, histogram and history), which the tests check.

What changed and what was added:

| | original trader-timemachine | this |
| --- | --- | --- |
| Market | US, 9:30 to 4:00 ET, 78 bars, cents | NSE, 9:15 to 3:30 IST, 75 bars, NSE tick sizes |
| Data | Yahoo, one symbol, rate-limited | Upstox's official public API (free, no key), Yahoo fallback, a disk cache that only fetches new bars |
| Speed | pure Python, ~1 s a stock | NumPy engine: 10,000 replays in ~50 ms; all Nifty 50 in ~3-6 s once cached (~25 s the first time) |
| Reading | one plan: target first, stop first, neither | the same, plus BUY / NEUTRAL / SELL from a buy and a sell bracket on the same replays |
| Horizon | rest of today | rest of today, or the whole next session with the stock's own real overnight gaps, plus a 5-day swing replay on daily bars |
| Extras | | 5 typical future shapes with odds, today's opening-range breakout, a walk-forward reliability check, a whole-Nifty-50 scan, demerger/split adjustment, the app |

## Quick start

### The app (macOS)

Download or clone this repository, then double-click **NSE Predictor.app** (or
**Start NSE Predictor.command** to see its messages in Terminal). Your browser opens
`http://127.0.0.1:8765`. The first start installs NumPy into
`~/Library/Application Support/NSE-Predictor/` (about a minute).

- Search any stock (Nifty 50 first, every NSE equity works), open it, see its chart.
- Press **Run the time machine** for the buy, neutral and sell potentials, the fan of
  futures, the 5 typical shapes, the price spread at the close, the opening-range history,
  the 5-day swing and a reliability check. **Download image** saves the picture.
- Press **Run all Nifty 50** to rank every stock by its lean.

Windows or Linux: `python3 app/server.py` (or `start.bat` / `start.sh`).

### The Claude skill

Claude Code:

```bash
git clone https://github.com/VibhuParab7/vibhu-nse-predictor-skill.git
cp -r vibhu-nse-predictor-skill/nse-timemachine ~/.claude/skills/
```

or as a plugin: `/plugin marketplace add VibhuParab7/vibhu-nse-predictor-skill`, then
`/plugin install vibhu-nse-predictor-skill@vibhu-nse-predictor-skill`.

Then ask: *"run the NSE time machine on Reliance"*, *"scan the Nifty 50, which stocks
lean buy for tomorrow?"*, *"odds for TCS until 3:15"*. With the TradingView connector
enabled, Claude starts the replays from your live TradingView price and adds
TradingView's technical rating and news as a separate second opinion.

### The command line

```bash
python3 nse-timemachine/nse_timemachine.py now RELIANCE --swing
python3 nse-timemachine/nse_timemachine.py scan --swing --top 8
python3 nse-timemachine/nse_timemachine.py orb HDFCBANK
python3 nse-timemachine/nse_timemachine.py backtest ITC
python3 -m unittest discover -s tests -v      # offline tests on real data
```

## How to read it

- **Buy potential**: the share of replays that went up by the bracket before they went
  down by it. **Sell potential**: the mirror. **Neutral**: neither by the end, or one bar
  touched both. The three add up to 100 %.
- **The bracket** is half the expected move by the end of the replay, by default, so most
  replays reach one side; pick 1 % or "sized like the opening range" to ask a different question.
- **The signal** compares buy and sell only: within 5 points of an even split is a coin
  flip, 5 to 15 points leans, 15 or more is strong.
- **The lean comes from the stock's own last 60 sessions.** If they mostly fell, the
  replays carry that tilt. The reliability check shows how such leans did on past sessions.

## Fine print

**A simulation, not a prediction, and not investment advice.** It is built from each
stock's own recent bars; results, news, policy and big moves can do things those sessions
never did. Most people who trade intraday lose money. Decide for yourself, and talk to a
SEBI-registered adviser if you need advice. Nothing here places orders.

**Data.** Upstox's historical-candle API is public and free; Yahoo's chart endpoint is
unofficial and can rate-limit. Check anything that matters against your broker.

## Files

```
nse-timemachine/   SKILL.md, nse_timemachine.py (engine + CLI), nse_data.py (data), data/
app/               server.py (local server), web/ (the page, TradingView Lightweight Charts, fonts)
launch/run.sh      starts the app; used by NSE Predictor.app and Start NSE Predictor.command
tests/             offline tests: the original reel, real NSE fixtures
```

MIT. NSE port and app by Vibhu Parab; the original trader-timemachine by
[Jake Schincariol](https://opusjake.ai). Charts by
[TradingView Lightweight Charts](https://www.tradingview.com/lightweight-charts/) (Apache 2.0).
Fonts: Rajdhani (Indian Type Foundry) and Mukta (Ek Type), SIL Open Font License.
