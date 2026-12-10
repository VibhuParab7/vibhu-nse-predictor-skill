"""Offline tests for nse_strategy (Contrarian 8, the portfolio backtester and MAXO).
Run: python3 -m unittest discover -s tests -v

The vectorised readings must equal the skill's own (swing and next-session) for the same draws, and the
simulator must follow its stated fills: buy at the next open, stop before target inside a bar, review
sales at the next open, Zerodha's charges.
"""

import datetime
import gzip
import json
import os
import shutil
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "nse-timemachine"))
import nse_data  # noqa: E402
import nse_timemachine as tm  # noqa: E402
import nse_strategy as ns  # noqa: E402

FIX = os.path.join(ROOT, "tests", "fixtures")
HAS_NP = tm.np is not None
np = tm.np


def load_rows(name):
    with gzip.open(os.path.join(FIX, name), "rt", encoding="utf-8") as fh:
        return [tuple(b) for b in json.load(fh)["bars"]]


def synthetic_panel(T=40, N=3):
    """Flat prices (open 100, high 101, low 99, close 100: ATR 2) that tests then bend."""
    dates = []
    d = datetime.date(2026, 1, 1)
    while len(dates) < T:
        if d.weekday() < 5:
            dates.append(d.isoformat())
        d += datetime.timedelta(days=1)
    O = np.full((T, N), 100.0)
    H = np.full((T, N), 101.0)
    L = np.full((T, N), 99.0)
    C = np.full((T, N), 100.0)
    syms = ["S%d" % j for j in range(N)]
    return dates, syms, O, H, L, C


def make(dates, syms, O, H, L, C, leans):
    P = ns.Panel(dates, syms, syms, [0.05] * len(syms), O, H, L, C,
                 np.ones((len(dates), len(syms)), dtype=bool), np.full(len(dates), 100.0))
    P.lean[60] = np.array(leans, dtype=float)
    return P


@unittest.skipUnless(HAS_NP, "needs NumPy")
class Charges(unittest.TestCase):
    def test_delivery_and_intraday(self):
        d = ns.charges(10000, 10000)
        self.assertAlmostEqual(d, 20 + 1.5 + 15.93 + 0.594 + 0.02 + 0.18 * 0.614, places=2)
        i = ns.charges(10000, 10000, same_day=True)
        self.assertAlmostEqual(i, 6 + 2.5 + 0.3 + 0.594 + 0.02 + 0.18 * 6.614, places=2)
        self.assertLess(i, d)


@unittest.skipUnless(HAS_NP, "needs NumPy")
class Readings(unittest.TestCase):
    def test_swing_leans_match_the_skill(self):
        rows, _ = tm.adjust_corporate_actions(sorted(load_rows("RELIANCE-1d-upstox-2026-12-09.json.gz")))
        dates = [nse_data.ist_date(r[0]).isoformat() for r in rows]
        A = np.array([r[1:5] for r in rows], dtype=float)
        for day in ("2025-03-03", "2026-06-15", "2026-12-08"):
            t = dates.index(day)
            for pool in (60, 250):
                sw = tm.swing(rows[:t + 1], {"tick": 0.1, "symbol": "RELIANCE"}, days=5, replays=2000, seed=19, lookback=pool)
                v = ns.swing_leans(A[:, 0], A[:, 1], A[:, 2], A[:, 3], 0.1, pool, [t], 2000, 19)[0]
                self.assertAlmostEqual(v, sw["potentials"]["lean"], delta=6e-5, msg="%s pool %d" % (day, pool))

    def test_next_session_lean_matches_the_skill(self):
        rows = load_rows("RELIANCE-5m-upstox-2026-12-09.json.gz")
        now = tm.parse_now("2026-12-10 20:00")
        full, X, prev_close = ns._sessions_arrays(rows, now)
        day = full[-1]
        got = ns.next_session_leans(full, X, prev_close, [day], 0.1, pool=40, replays=2000, seed=7)[day]
        # the same reading through the skill's own functions
        adj, _ = tm.adjust_corporate_actions(sorted(rows))
        bars, _ = tm.parse_bars(adj, now)
        days = tm.split_sessions(bars)
        sess = [(d, [days[d][i] for i in range(75)]) for d in sorted(days) if len(days[d]) == 75]
        i = [d for d, _ in sess].index(day)
        prior = sess[i - 40:i]
        pool, gap = tm.build_pool(prior, 75), tm.build_gap_pool(prior, days, 75)
        pc = prev_close[day]
        dd, _ = tm.bracket_size("adaptive", pc, 0.1, tm.slot_sigma(pool, gap, -1, 74, 2, 75), prior)
        sim = tm.simulate_fast(tm.PoolArrays(pool, gap, 75), -1, 74, pc, [("buy", pc - dd, pc + dd), ("sell", pc + dd, pc - dd)], 2000, 7, 2)
        B, S = float((sim.outcomes[0] == 1).mean()), float((sim.outcomes[1] == 1).mean())
        self.assertAlmostEqual(got[1], dd)
        self.assertAlmostEqual(got[0], B / (B + S) - 0.5, places=12)


@unittest.skipUnless(HAS_NP, "needs NumPy")
class Simulator(unittest.TestCase):
    base = {"pick": "sell", "pool": 60, "slots": 1, "style": "review", "days": 5, "target": 0.0, "stop": 0.0}

    def test_buys_the_strongest_lean_sell_at_the_next_open_and_sells_at_the_target(self):
        dates, syms, O, H, L, C = synthetic_panel()
        H[25, 0] = 105.0                                  # S0 reaches its target on day 25
        leans = [[-0.2, 0.1, -0.05]] * len(dates)          # S0 leans sell the most
        P = make(dates, syms, O, H, L, C, leans)
        r = ns.simulate(P, dict(self.base, target=2.0), 20, 30, 100000, detail=True)
        t = r["trades"][0]
        e = 100 * (1 + ns.SLIP)
        self.assertEqual((t[0], t[1], t[3]), (21, 0, int(100000 // e)))
        self.assertAlmostEqual(t[2], round(e, 2))
        self.assertEqual((t[4], t[6]), (25, "target"))
        self.assertAlmostEqual(t[5], round((e + 2 * 2.0) * (1 - ns.SLIP), 2))
        self.assertEqual(r["trades"][1][0], 26)            # the slot is refilled at the next open

    def test_lean_buy_picks_the_other_end(self):
        dates, syms, O, H, L, C = synthetic_panel()
        P = make(dates, syms, O, H, L, C, [[-0.2, 0.1, -0.05]] * len(dates))
        r = ns.simulate(P, dict(self.base, pick="buy"), 20, 30, 100000, detail=True)
        self.assertEqual(r["trades"][0][1], 1)

    def test_stop_before_target_in_the_same_bar(self):
        dates, syms, O, H, L, C = synthetic_panel()
        H[23, 0], L[23, 0] = 105.0, 97.0
        P = make(dates, syms, O, H, L, C, [[-0.2, 0.1, -0.05]] * len(dates))
        r = ns.simulate(P, dict(self.base, target=2.0, stop=1.0), 20, 30, 100000, detail=True)
        self.assertEqual(r["trades"][0][4:7][::2], [23, "stop"])

    def test_review_sells_at_the_next_open_what_left_the_top(self):
        dates, syms, O, H, L, C = synthetic_panel()
        leans = [[-0.2, 0.1, -0.05] if t < 24 else [0.3, 0.1, -0.05] for t in range(len(dates))]
        P = make(dates, syms, O, H, L, C, leans)
        r = ns.simulate(P, self.base, 20, 30, 100000, detail=True)
        first, second = r["trades"][0], r["trades"][1]
        self.assertEqual((first[1], first[4], first[6]), (0, 25, "review"))   # review at the close of day 24
        self.assertEqual((second[0], second[1]), (25, 2))                   # its replacement, same open

    def test_hold_style_sells_at_the_close_of_the_nth_session(self):
        dates, syms, O, H, L, C = synthetic_panel()
        P = make(dates, syms, O, H, L, C, [[-0.2, 0.1, -0.05]] * len(dates))
        r = ns.simulate(P, dict(self.base, style="hold", days=3), 20, 30, 100000, detail=True)
        self.assertEqual((r["trades"][0][0], r["trades"][0][4], r["trades"][0][6]), (21, 23, "time"))

    def test_charges_make_a_flat_market_lose(self):
        dates, syms, O, H, L, C = synthetic_panel()
        P = make(dates, syms, O, H, L, C, [[-0.2, 0.1, -0.05]] * len(dates))
        free = ns.simulate(P, dict(self.base, style="hold", days=2), 20, 39, 100000, costs=False)["pnl"]
        paid = ns.simulate(P, dict(self.base, style="hold", days=2), 20, 39, 100000)["pnl"]
        self.assertLess(paid, free)
        self.assertLess(paid, 0)

    def test_no_buy_without_the_right_sign(self):
        dates, syms, O, H, L, C = synthetic_panel()
        P = make(dates, syms, O, H, L, C, [[0.2, 0.1, 0.05]] * len(dates))   # nothing leans sell
        r = ns.simulate(P, self.base, 20, 30, 100000, detail=True)
        self.assertEqual(r["trades"], [])


@unittest.skipUnless(HAS_NP, "needs NumPy")
class Maxo(unittest.TestCase):
    def test_prefers_a_broad_peak_to_a_lone_spike(self):
        space = {"pick": ["sell", "buy"], "slots": [2, 3, 4, 6, 8, 10], "days": [3, 5, 10, 20, 30]}

        def evaluate(c):
            v = 100 - 3 * (space["slots"].index(c["slots"]) - 3) ** 2 - 2 * (space["days"].index(c["days"]) - 2) ** 2
            if c["pick"] == "buy":
                v -= 40
            if c["slots"] == 2 and c["days"] == 30:
                v += 40                                     # a lucky one-off that beats the peak on its own
            return v
        m = ns.maxo_search(evaluate, {"pick": "sell", "slots": 8, "days": 10}, ["pick", "slots", "days"], space,
                           ("pick", "slots", "days"))
        self.assertGreater(evaluate({"pick": "sell", "slots": 2, "days": 30}), evaluate(m["settings"]))
        self.assertEqual(m["settings"], {"pick": "sell", "slots": 6, "days": 10})
        self.assertGreater(m["runs"], 30)

    def test_fixed_settings_are_kept(self):
        space = {"pick": ["sell", "buy"], "slots": [2, 4, 8]}
        m = ns.maxo_search(lambda c: c["slots"] + (5 if c["pick"] == "buy" else 0), {"pick": "sell", "slots": 4},
                           ["slots"], space, ("slots",))
        self.assertEqual(m["settings"]["pick"], "sell")
        self.assertEqual(m["settings"]["slots"], 8)


class Calendar(unittest.TestCase):
    def test_review_days(self):
        past = ["2026-12-09", "2026-12-10"]
        r = ns.review_dates("2026-12-09", past, "review", 10)
        self.assertEqual(r[0], "2026-12-22")
        self.assertEqual(r[1], "2027-01-05")
        self.assertEqual(ns.review_dates("2026-12-09", past, "hold", 10), [])

    @unittest.skipUnless(HAS_NP, "needs NumPy")
    def test_point_in_time_membership(self):
        dates = ["2024-09-27", "2024-09-30"]
        M = ns.member_mask(dates, ["TRENT", "DIVISLAB", "RELIANCE"], True)
        self.assertEqual(M[:, 0].tolist(), [False, True])
        self.assertEqual(M[:, 1].tolist(), [True, False])
        self.assertEqual(M[:, 2].tolist(), [True, True])


class Holdings(unittest.TestCase):
    def test_statuses(self):
        state = {"settings": dict(ns.CONTRARIAN8, budget=100000), "start": "2026-12-09",
                 "holdings": [{"id": "a", "symbol": "AAA", "date": "2026-12-10", "price": 100.0, "qty": 10, "target": 110.0},
                              {"id": "b", "symbol": "BBB", "date": "2026-12-10", "price": 50.0, "qty": 20, "target": 60.0},
                              {"id": "c", "symbol": "CCC", "date": "2026-12-10", "price": 20.0, "qty": 50, "target": 30.0}]}
        doc = {"as_of": "2026-12-22", "rows": [{"symbol": "CCC", "rank": 3}, {"symbol": "BBB", "rank": 30}]}

        def since(sym, d, tgt, stp):
            return (111.0, 99.0, "2026-12-15", None) if sym == "AAA" else (55.0, 45.0, None, None)
        past = ["2026-12-%02d" % d for d in (9, 10, 11, 14, 15, 16, 17, 18, 21, 22)]
        v = ns.holdings_view(state, doc, since, {"AAA": 109.0, "BBB": 52.0, "CCC": 21.0}, past)
        st = {h["symbol"]: h for h in v["holdings"]}
        self.assertTrue(v["review_today"])
        self.assertIn("Target reached", st["AAA"]["status"])
        self.assertIn("Review", st["BBB"]["status"])
        self.assertEqual(st["CCC"]["status"], "Hold")
        self.assertEqual(st["BBB"]["pnl"], 40.0)
        self.assertEqual(v["free_slots"], 5)


@unittest.skipUnless(HAS_NP, "needs NumPy")
class Offline(unittest.TestCase):
    """A whole backtest and MAXO from cached bars, no network."""

    @classmethod
    def setUpClass(cls):
        cls.dir = tempfile.mkdtemp()
        shutil.copy(os.path.join(FIX, "RELIANCE-1d-upstox-2026-12-09.json.gz"), os.path.join(cls.dir, "RELIANCE_1d.json.gz"))
        cls.store = nse_data.BarStore(cache_dir=cls.dir, offline=True)
        cls.now = datetime.datetime(2026, 12, 10, 20, 0, tzinfo=nse_data.IST)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.dir, ignore_errors=True)

    def run_bt(self, **kw):
        params = {"tf": "1d", "period": {"from": "2025-06-01", "to": "2026-12-09"}, "stocks": ["RELIANCE"],
                  "budget": 100000, "settings": {"slots": 1}}
        params.update(kw)
        return ns.backtest_portfolio(self.store, nse_data.load_universe(), params, now=self.now)

    def test_backtest(self):
        doc = self.run_bt()
        self.assertEqual(doc["tf"], "1d")
        self.assertEqual(doc["settings"]["slots"], 1)
        self.assertEqual(doc["settings"]["pool"], 60)
        self.assertEqual(len(doc["curve"]["dates"]), len(doc["curve"]["strategy"]))
        self.assertAlmostEqual(doc["curve"]["strategy"][-1], doc["stats"]["pnl"], places=1)
        self.assertGreater(doc["stats"]["trades"], 0)
        self.assertTrue(all(t["symbol"] == "RELIANCE" for t in doc["trades"]))
        self.assertEqual(self.run_bt()["stats"], doc["stats"])                 # same inputs, same numbers

    def test_maxo_fills_only_the_open_settings(self):
        doc = self.run_bt(settings={"slots": 1, "pick": "sell", "pool": 60, "style": "review", "days": 10}, maxo=True)
        self.assertEqual(sorted(doc["maxo"]["open"]), ["stop", "target"])
        self.assertEqual(doc["chosen"]["target"], "maxo")
        self.assertEqual(doc["chosen"]["days"], "fixed")
        self.assertIn("reality", doc["maxo"])
        self.assertIn(doc["settings"]["target"], ns.SPACE["target"])


if __name__ == "__main__":
    unittest.main()
