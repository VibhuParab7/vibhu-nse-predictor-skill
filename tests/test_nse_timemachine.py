"""Offline tests for nse-timemachine. Run: python3 -m unittest discover -s tests -v

1. The reel: the original trader-timemachine's TSLA fixture and plan, run through this engine with US
   session settings and the exact engine, must give the original's numbers to the last digit (odds,
   bands, sample paths, histogram, the history replay). That proves the core was ported unchanged.
2. NSE: real Upstox 5-minute and daily bars for RELIANCE (to 2026-12-09) exercise the NSE session,
   the two-sided reading, next-session and intraday modes, the ORB plan, patterns, swing, backtest.
"""

import gzip
import hashlib
import io
import json
import os
import sys
import unittest
from contextlib import redirect_stdout, redirect_stderr

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "nse-timemachine"))
import nse_timemachine as tm  # noqa: E402
import nse_data  # noqa: E402

FIX = os.path.join(ROOT, "tests", "fixtures")
HAS_NP = tm.np is not None


def sha(x):
    return hashlib.sha256(json.dumps(x).encode("utf-8")).hexdigest()[:16]


def load_rows(name):
    with gzip.open(os.path.join(FIX, name), "rt", encoding="utf-8") as fh:
        return [tuple(b) for b in json.load(fh)["bars"]]


# ---------------------------------------------------------------- 1. the original reel, digit for digit

with gzip.open(os.path.join(FIX, "TSLA-60d5m.json.gz"), "rt", encoding="utf-8") as _fh:
    _Y = json.load(_fh)["chart"]["result"][0]
_Q = _Y["indicators"]["quote"][0]
TSLA_ROWS = [(ts, _Q["open"][i], _Q["high"][i], _Q["low"][i], _Q["close"][i], _Q["volume"][i])
             for i, ts in enumerate(_Y["timestamp"])]
TSLA_TIME = _Y["meta"]["regularMarketTime"]
REEL_NOW = tm.parse_now("2026-10-19 10:50", tm.US)
REEL_PLAN = {"symbol": "TSLA", "side": "buy", "date": "2026-10-19", "setup": "orb", "entry": 364.18,
             "entry_time": "10:15 AM", "entry_bar": 8, "interval": "5m",
             "opening_range": {"high": 362.18, "low": 354.47, "minutes": 15}, "stop": 358.32, "stop_rule": "or_mid",
             "target": 370.04, "target_r": 1.0, "risk_per_share": 5.86, "flat_by": "15:55"}


def reel(engine="exact", **kw):
    plan = tm.normalize_plan(dict(REEL_PLAN, **kw.pop("plan", {})), market=tm.US)
    return tm.time_machine(TSLA_ROWS, plan, REEL_NOW, market=tm.US, tick=0.01, engine=engine,
                           data_time=TSLA_TIME, data_symbol="TSLA", **kw)


class Reel(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.doc = reel()

    def test_the_reel_odds(self):
        m = self.doc["mc"]
        self.assertEqual((m["replays"], m["seed"], m["window"], m["until"]), (10000, 19, 2, "16:00"))
        self.assertEqual((m["pool_sessions"], m["bars_left"]), (59, 69))
        self.assertEqual((m["pool_from"], m["pool_to"]), ("2026-07-27", "2026-10-16"))
        self.assertEqual((m["p_target"], m["p_stop"], m["p_neither"], m["p_green"]), (0.2938, 0.2548, 0.4514, 0.5168))
        self.assertEqual((m["median_close"], m["p5_close"], m["p95_close"], m["avg_R"]), (364.36, 355.54, 373.54, 0.034))

    def test_bit_for_bit_with_the_reel_sim(self):
        m = self.doc["mc"]
        self.assertEqual(sha(m["bands"]), "b9b7c006a733c68b")
        self.assertEqual(sha(m["sample_paths"]), "90f313ef40c576a0")
        self.assertEqual(m["hist"], {"lo": 351.75, "hi": 377.39,
                                     "bins": [107, 109, 128, 199, 252, 331, 465, 571, 689, 694, 757, 811, 761, 732,
                                              686, 558, 503, 452, 327, 244, 160, 125, 102, 78]})

    def test_the_history_replay(self):
        h = self.doc["history"]
        self.assertEqual((h["sessions"], h["triggered"], h["target"], h["stop"], h["close"], h["green"]),
                         (59, 33, 13, 15, 5, 15))
        self.assertEqual(h["avg_R"], -0.062)
        slim = [{"date": t["date"], "entry": t["entry"], "outcome": t["outcome"], "R": t["R"]} for t in h["trades"]]
        self.assertEqual(sha(slim), "0058bef72b0dcdee")

    def test_the_verdict_lines(self):
        self.assertEqual(self.doc["verdict"], "Close to a coin flip: target first 29.4 % vs stop first 25.5 %.")
        self.assertEqual(self.doc["verdict_notes"],
                         ["45.1 % of the replays hit neither by 4:00 PM; the price at 4:00 PM decides those."])

    def test_2r_verdicts_unchanged(self):
        d = reel(plan={"stop": 362.0, "target": 368.54, "stop_rule": "pct"})
        self.assertEqual((d["mc"]["r_at_target"], d["mc"]["p_target"], d["mc"]["p_stop"], d["mc"]["avg_R"]),
                         (2.0, 0.3345, 0.6238, 0.068))
        self.assertTrue(d["verdict"].startswith("Close to break-even: at 2R the target has to come first in 33 %"))

    @unittest.skipUnless(HAS_NP, "NumPy not installed")
    def test_fast_engine_agrees_with_the_exact_one(self):
        f = reel(engine="fast")["mc"]
        e = self.doc["mc"]
        for key in ("p_target", "p_stop", "p_neither", "p_green"):
            self.assertAlmostEqual(f[key], e[key], delta=0.02, msg=key)
        self.assertAlmostEqual(f["median_close"], e["median_close"], delta=0.6)
        self.assertEqual(f["engine"], "fast")

    @unittest.skipUnless(HAS_NP, "NumPy not installed")
    def test_same_seed_same_numbers_in_both_engines(self):
        self.assertEqual(reel(engine="fast", seed=5, replays=3000)["mc"]["p_target"],
                         reel(engine="fast", seed=5, replays=3000)["mc"]["p_target"])
        self.assertNotEqual(reel(engine="fast", seed=6, replays=3000)["mc"]["bands"],
                            reel(engine="fast", seed=5, replays=3000)["mc"]["bands"])


# ---------------------------------------------------------------- 2. NSE

REL = load_rows("RELIANCE-5m-upstox-2026-12-09.json.gz")
REL_D = load_rows("RELIANCE-1d-upstox-2026-12-09.json.gz")
ENT = nse_data.resolve("RELIANCE")
AFTER_CLOSE = tm.parse_now("2026-12-09 20:30")
MID_MORNING = tm.parse_now("2026-12-09 11:02")


class NSESession(unittest.TestCase):
    def test_75_bars_and_the_closing_print_rows_are_dropped(self):
        bars, dropped = tm.parse_bars(REL, AFTER_CLOSE)
        days = tm.split_sessions(bars)
        full = [d for d in days if len(days[d]) == 75]
        self.assertGreaterEqual(len(full), 60)
        self.assertGreater(dropped["outside_hours"], 0)        # Upstox's 15:30 / 15:35 rows
        day = days["2026-12-09"]
        self.assertEqual((day[0]["start"], day[74]["start"]), ("09:15", "15:25"))
        self.assertEqual(max(days), "2026-12-09")

    def test_in_progress_bars_are_never_used(self):
        bars, dropped = tm.parse_bars(REL, MID_MORNING)
        today = [b for b in bars if b["date"] == "2026-12-09"]
        self.assertEqual(today[-1]["start"], "10:55")          # the 11:00 bar is still forming at 11:02
        self.assertGreater(dropped["not_complete"], 0)

    def test_ist_clock(self):
        self.assertEqual(tm.parse_clock("3:15", "x"), 15 * 60 + 15)
        self.assertEqual(tm.parse_clock("9:20 AM", "x"), 9 * 60 + 20)
        self.assertEqual(tm.clock12(tm.NSE.close_min), "3:30 PM")
        self.assertEqual(tm.NSE.to_local(tm.parse_now("2026-12-09 09:15")).strftime("%H:%M"), "09:15")

    def test_nse_ticks(self):
        self.assertEqual(tm.tick_away(1318.27, 0.1, True), 1318.2)
        self.assertEqual(tm.tick_away(1318.21, 0.1, False), 1318.3)
        self.assertEqual(tm.tick_away(259.73, 0.05, True), 259.7)
        self.assertEqual(tm.tick_away(10265.4, 1.0, False), 10266.0)
        self.assertEqual(tm.tick_away(358.325, 0.01, True), 358.32)   # the original's cents rule
        self.assertEqual(tm.tick_away(358.325, 0.01, False), 358.33)


class TwoSided(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.next = tm.analyze(REL, ENT, AFTER_CLOSE, daily=REL_D, engine="exact" if not HAS_NP else "auto")
        cls.intra = tm.analyze(REL, ENT, MID_MORNING, patterns=False, engine="exact" if not HAS_NP else "auto")

    def test_next_session_after_the_close(self):
        d = self.next
        self.assertEqual((d["mode"], d["anchor"]["bar"], d["params"]["bars_left"]), ("next", -1, 75))
        self.assertEqual(d["anchor"]["price"], 1320.4)
        self.assertEqual(d["params"]["pool_sessions"], 60)
        self.assertEqual(d["params"]["pool_to"], "2026-12-09")    # today's finished session joins the pool
        self.assertGreaterEqual(d["params"]["gap_sessions"], 55)

    def test_potentials_add_up(self):
        for d in (self.next, self.intra):
            P = d["potentials"]
            self.assertAlmostEqual(P["buy"] + P["neutral"] + P["sell"], 1.0, places=3)
            self.assertAlmostEqual(P["neutral"], P["neither"] + P["whipsaw"], places=3)
            self.assertIn(P["signal"], ("NEUTRAL", "LEAN BUY", "LEAN SELL", "STRONG BUY", "STRONG SELL"))
            self.assertEqual(P["buy"], d["plans"]["buy"]["p_target"])
            self.assertEqual(P["sell"], d["plans"]["sell"]["p_target"])

    def test_intraday_replays_the_rest_of_today(self):
        d = self.intra
        self.assertEqual((d["mode"], d["anchor"]["time"], d["anchor"]["bar"]), ("intraday", "11:00 AM", 20))
        self.assertEqual(d["params"]["bars_left"], 54)
        self.assertEqual(d["params"]["pool_to"], "2026-12-08")    # never today
        self.assertEqual(d["mc"]["band_times"][0], "11:00 AM")
        self.assertEqual(d["mc"]["band_times"][-1], "3:30 PM")
        self.assertEqual(d["mc"]["bands"][0], [d["anchor"]["price"]] * 5)

    def test_today_orb_plan_and_what_happened(self):
        ot = self.intra["orb_today"]
        self.assertEqual(ot["status"], "triggered")
        s = ot["sell"]
        self.assertTrue(s["target"] < s["entry"] < s["stop"])
        self.assertEqual(s["entry_time"], "9:55 AM")
        self.assertIn(s["actual_so_far"], ("target", "stop", "open"))

    def test_the_bracket(self):
        br = self.next["params"]["bracket"]
        self.assertAlmostEqual(br["up"] - self.next["anchor"]["price"], br["size"], places=2)
        self.assertAlmostEqual(round(br["size"] / 0.1) * 0.1, br["size"], places=6)   # on RELIANCE's 0.10 tick
        d = tm.analyze(REL, ENT, AFTER_CLOSE, bracket="pct:1", patterns=False, history=False, replays=2000)
        self.assertAlmostEqual(d["params"]["bracket"]["pct"], 1.0, delta=0.01)
        wide = tm.analyze(REL, ENT, AFTER_CLOSE, bracket="pct:3", patterns=False, history=False, replays=2000)
        self.assertGreater(wide["potentials"]["neutral"], d["potentials"]["neutral"])
        with self.assertRaises(tm.TMError):
            tm.analyze(REL, ENT, AFTER_CLOSE, bracket="banana", replays=100)

    def test_patterns(self):
        A = self.next["archetypes"]
        self.assertEqual(len(A), 5)
        self.assertAlmostEqual(sum(a["prob"] for a in A), 1.0, places=2)
        for a in A:
            self.assertEqual(len(a["centroid"]), 76)
            self.assertEqual(len(a["spark"]), 16)
            self.assertTrue(a["label"])

    def test_history_both_sides(self):
        h = self.next["history"]
        for side in ("long", "short"):
            x = h[side]
            self.assertEqual(x["target"] + x["stop"] + x["close"], x["triggered"])
            self.assertEqual(x["sessions"], 60)

    def test_swing(self):
        sw = self.next["swing"]
        P = sw["potentials"]
        self.assertAlmostEqual(P["buy"] + P["neutral"] + P["sell"], 1.0, places=3)
        self.assertEqual(sw["days"], 5)
        self.assertEqual(len(sw["bands"]), 6)

    def test_the_report_words(self):
        text = "\n".join(tm.report_now(self.next))
        for words in ("BUY potential", "SELL potential", "NEUTRAL", "seed 19", "not a", "Signal:", "75 five-minute"):
            self.assertIn(words, text)
        for word in ("profit", "P&L", "guarantee", "sure thing"):
            self.assertNotIn(word, text)

    def test_mode_checks(self):
        with self.assertRaises(tm.TMError):
            tm.analyze(REL, ENT, AFTER_CLOSE, mode="intraday")
        with self.assertRaises(tm.TMError):
            tm.analyze(REL, ENT, AFTER_CLOSE, sessions=10, replays=100)


class Readings(unittest.TestCase):
    def test_bns_thresholds_are_the_originals(self):
        self.assertEqual(tm.bns_reading(0.47, 0.51, 0.02, "3:30 PM")[0], "NEUTRAL")
        self.assertEqual(tm.bns_reading(0.55, 0.42, 0.03, "3:30 PM")[0], "LEAN BUY")
        self.assertEqual(tm.bns_reading(0.40, 0.55, 0.05, "3:30 PM")[0], "LEAN SELL")
        self.assertEqual(tm.bns_reading(0.66, 0.30, 0.04, "3:30 PM")[0], "STRONG BUY")
        sig, line, notes, gap = tm.bns_reading(0.22, 0.23, 0.55, "3:30 PM")
        self.assertEqual(sig, "NEUTRAL")
        self.assertIn("55.0 % of the replays hit neither side by 3:30 PM", notes[0])

    def test_corporate_action_back_adjustment(self):
        rows = load_rows("TMPV-1d-upstox-2026-12-09.json.gz")
        adj, ev = tm.adjust_corporate_actions(rows)
        self.assertEqual([e["date"] for e in ev], ["2025-10-14"])          # the Tata Motors demerger
        ratios = [b[1] / a[4] for a, b in zip(adj, adj[1:])]
        self.assertGreater(min(ratios), 0.85)
        self.assertEqual(adj[-1], rows[-1])                                  # recent prices untouched


@unittest.skipUnless(HAS_NP, "NumPy not installed")
class Backtest(unittest.TestCase):
    def test_walk_forward(self):
        bt = tm.backtest(REL, ENT, AFTER_CLOSE, tests=8, sessions=40, replays=500)
        self.assertEqual(bt["tests"], 8)
        self.assertAlmostEqual(sum(bt["actual"].values()), 1.0, places=3)
        self.assertIn("coin flip", bt["line"])


class Symbols(unittest.TestCase):
    def test_resolve(self):
        for text, sym in (("reliance", "RELIANCE"), ("NSE:BAJAJ_AUTO", "BAJAJ-AUTO"), ("m&m", "M&M"),
                          ("RELIANCE.NS", "RELIANCE"), ("zomato", "ETERNAL"), ("tata motors", "TMPV"),
                          ("nifty", "NIFTY"), ("sbi", "SBIN")):
            self.assertEqual(nse_data.resolve(text)["symbol"], sym, text)
        self.assertEqual(nse_data.resolve("M&M")["tv"], "NSE:M&M")
        self.assertEqual(nse_data.resolve("BAJAJ-AUTO")["tv"], "NSE:BAJAJ_AUTO")
        with self.assertRaises(nse_data.DataError):
            nse_data.resolve("hdfc")       # HDFC Bank or HDFC Life: ambiguous on purpose

    def test_nifty50_list(self):
        uni = nse_data.load_universe()
        self.assertEqual(len(uni["stocks"]), 50)
        self.assertTrue(all(s["upstox"].startswith("NSE_EQ|INE") for s in uni["stocks"]))


class Cli(unittest.TestCase):
    def run_cli(self, argv):
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            code = tm.main(argv)
        return code, out.getvalue(), err.getvalue()

    def test_now_offline(self):
        f = os.path.join(FIX, "RELIANCE-5m-upstox-2026-12-09.json.gz")
        code, text, err = self.run_cli(["now", "RELIANCE", "--offline", f, "--now", "2026-12-09 20:30",
                                        "--replays", "2000"])
        self.assertEqual(code, 0, err)
        self.assertIn("BUY potential", text)
        code, text, err = self.run_cli(["now", "RELIANCE", "--offline", f, "--now", "2026-12-09 20:30",
                                        "--replays", "500", "--json"])
        self.assertEqual(json.loads(text)["symbol"], "RELIANCE")

    def test_plan_mode_offline(self):
        f = os.path.join(FIX, "RELIANCE-5m-upstox-2026-12-09.json.gz")
        code, text, err = self.run_cli(["run", "--symbol", "RELIANCE", "--date", "2026-12-09", "--entry", "1318.0",
                                        "--stop", "1322.9", "--target", "1313.1", "--side", "sell",
                                        "--entry-time", "9:55 AM", "--offline", f, "--now", "2026-12-09 20:30",
                                        "--replays", "2000"])
        self.assertEqual(code, 0, err)
        self.assertIn("RELIANCE sell", text)
        self.assertIn("History: the same rule", text)

    def test_errors_are_one_plain_line(self):
        for argv in (["now", "NOTASTOCKXYZ", "--offline", "x.json"], ["run", "--plan", "/nope/plan.json"]):
            code, text, err = self.run_cli(argv)
            self.assertEqual(code, 1)
            self.assertEqual(len(err.strip().splitlines()), 1, err)
            self.assertNotIn("Traceback", err)


if __name__ == "__main__":
    unittest.main()
