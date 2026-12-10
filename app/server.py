#!/usr/bin/env python3
"""NSE Predictor app: a small local web server for the nse-timemachine skill.

    python3 app/server.py              # opens http://127.0.0.1:8765 in your browser
    python3 app/server.py --port 9000 --no-browser

Everything runs on your own computer. Prices come from Upstox's public historical-candle API
(official, free, no key), with Yahoo Finance as the fallback; history is cached in user_data/
so later runs only fetch what is new. Standard library only; NumPy makes it ~20x faster.
"""

import argparse
import json
import mimetypes
import os
import socket
import sys
import threading
import time
import traceback
import urllib.parse
import urllib.request
import uuid
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

APP_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(APP_DIR)
SKILL_DIR = os.path.join(ROOT, "nse-timemachine")
WEB_DIR = os.path.join(APP_DIR, "web")
USER_DIR = os.environ.get("NSE_PREDICTOR_DATA") or os.path.join(ROOT, "user_data")
CACHE_DIR = os.path.join(USER_DIR, "cache")
RESULTS_DIR = os.path.join(USER_DIR, "results")
SETTINGS_PATH = os.path.join(USER_DIR, "settings.json")
STRATEGY_PATH = os.path.join(USER_DIR, "strategy.json")
APP_NAME = "nse-predictor"
DEFAULT_PORT = 8765

sys.path.insert(0, SKILL_DIR)
import nse_data  # noqa: E402
import nse_timemachine as tm  # noqa: E402
import nse_strategy as ns  # noqa: E402

DEFAULTS = {"replays": 10000, "seed": 19, "window": 2, "sessions": 60, "until": "", "bracket": "adaptive",
            "mode": "auto", "swing_days": 5, "provider": "auto"}
JOBS = {}
JOBS_LOCK = threading.Lock()
STRAT_LOCK = threading.Lock()
LAST_RESULTS = {}
LAST_SEEN = [time.time()]


def ensure_dirs():
    for d in (USER_DIR, CACHE_DIR, RESULTS_DIR):
        os.makedirs(d, exist_ok=True)


def load_settings():
    s = dict(DEFAULTS)
    try:
        with open(SETTINGS_PATH, encoding="utf-8") as fh:
            s.update({k: v for k, v in json.load(fh).items() if k in DEFAULTS})
    except (OSError, ValueError):
        pass
    return s


def save_settings(new):
    s = load_settings()
    for k, v in (new or {}).items():
        if k in DEFAULTS:
            s[k] = v
    with open(SETTINGS_PATH, "w", encoding="utf-8") as fh:
        json.dump(s, fh, indent=1)
    return s


def store():
    return nse_data.BarStore(cache_dir=CACHE_DIR, provider=load_settings().get("provider", "auto"))


def universe():
    return nse_data.load_universe(USER_DIR)


def resolve(sym):
    return nse_data.resolve(sym, USER_DIR)


def opts_from(body):
    s = load_settings()
    o = {}
    for k in ("replays", "seed", "window", "sessions", "swing_days"):
        v = body.get(k, s.get(k))
        try:
            o[k] = int(v)
        except (TypeError, ValueError):
            o[k] = DEFAULTS[k]
    o["replays"] = max(500, min(o["replays"], 200000))
    o["sessions"] = max(20, min(o["sessions"], 250))
    o["window"] = max(0, min(o["window"], 10))
    o["swing_days"] = max(1, min(o["swing_days"], 30))
    o["until"] = (body.get("until", s.get("until")) or None)
    o["bracket"] = body.get("bracket", s.get("bracket")) or "adaptive"
    o["mode"] = body.get("mode", s.get("mode")) or "auto"
    entry = body.get("entry")
    o["entry"] = float(entry) if entry not in (None, "", 0) else None
    return o


def clean(x):
    """Make a result JSON-safe (no NaN / inf)."""
    if isinstance(x, float):
        return x if x == x and x not in (float("inf"), float("-inf")) else None
    if isinstance(x, dict):
        return {k: clean(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [clean(v) for v in x]
    return x


# ---------------------------------------------------------------- work

def snapshot_for(ent):
    try:
        bars = store()._load(ent["symbol"], "5m")["bars"]
    except Exception:
        bars = []
    return nse_data.snapshot_from_bars(bars) if bars else None


def latest_scan():
    p = os.path.join(RESULTS_DIR, "scan_latest.json")
    try:
        with open(p, encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return None


def api_universe():
    uni = universe()
    scan = latest_scan()
    by_sym = {}
    if scan:
        for r in scan.get("rows", []):
            by_sym[r["symbol"]] = r
    stocks = []
    for s in uni["stocks"]:
        row = {k: s[k] for k in ("symbol", "name", "industry", "tv", "tick")}
        row["snapshot"] = snapshot_for(s)
        r = by_sym.get(s["symbol"])
        if r and not r.get("error"):
            row["scan"] = {k: r.get(k) for k in ("buy", "neutral", "sell", "signal", "lean", "mode")}
        stocks.append(row)
    idx = dict(uni["index"])
    idx["snapshot"] = snapshot_for(idx)
    return {"as_of": uni["as_of"], "index": idx, "stocks": stocks,
            "scan_meta": scan.get("meta") if scan else None}


def api_bars(sym, tf, n):
    ent = resolve(sym)
    st = store()
    if tf == "1d":
        bars, info = st.bars_daily(ent)
        bars = bars[-max(30, min(n or 400, 2600)):]
    else:
        bars, info = st.bars_5m(ent, sessions=60)
        days = []
        for b in bars:
            d = nse_data.ist_date(b[0])
            if not days or days[-1] != d:
                days.append(d)
        keep = set(days[-(n or (5 if tf == "5m" else 12)):])
        mins = lambda ts: ((ts + 19800) % 86400) // 60  # noqa: E731
        bars = [b for b in bars if nse_data.ist_date(b[0]) in keep and 555 <= mins(b[0]) < 930]
        if tf == "15m":
            agg, cur = [], None
            for b in bars:
                start = b[0] - ((mins(b[0]) - 555) % 15) * 60
                if cur and cur[0] == start:
                    cur = [cur[0], cur[1], max(cur[2], b[2]), min(cur[3], b[3]), b[4], cur[5] + b[5]]
                else:
                    if cur:
                        agg.append(cur)
                    cur = [start, b[1], b[2], b[3], b[4], b[5]]
            if cur:
                agg.append(cur)
            bars = agg
    snap = None
    try:
        snap = nse_data.snapshot_from_bars(st._load(ent["symbol"], "5m")["bars"])
    except Exception:
        pass
    return {"symbol": ent["symbol"], "name": ent.get("name"), "industry": ent.get("industry"), "tv": ent.get("tv"),
            "tick": ent.get("tick"), "nifty50": ent.get("nifty50", True), "is_index": ent.get("is_index", False),
            "tf": tf, "provider": info.get("provider"), "bars": [list(b) for b in bars], "snapshot": snap}


def api_analyze(body):
    ent = resolve(body.get("symbol"))
    o = opts_from(body)
    st = store()
    t0 = time.time()
    bars, info = st.bars_5m(ent, sessions=o["sessions"])
    daily = None
    try:
        daily = st.bars_daily(ent)[0]
    except nse_data.DataError:
        pass
    t1 = time.time()
    doc = tm.analyze(bars, ent, tm.parse_now(None), mode=o["mode"], entry=o["entry"], replays=o["replays"],
                     seed=o["seed"], window=o["window"], sessions=o["sessions"], until=o["until"],
                     bracket=o["bracket"], daily=daily, swing_days=o["swing_days"],
                     provider=info.get("provider", "?"))
    doc["timing"] = {"data_ms": int((t1 - t0) * 1000), "model_ms": int((time.time() - t1) * 1000),
                     "requests": info.get("requests", 0)}
    doc["text_report"] = tm.report_now(doc)
    LAST_RESULTS[ent["symbol"]] = doc
    return doc


def api_backtest(body):
    ent = resolve(body.get("symbol"))
    o = opts_from(body)
    tests = max(5, min(int(body.get("tests") or 40), 120))
    bars, _ = store().bars_5m(ent, sessions=o["sessions"] + tests + 5)
    return tm.backtest(bars, ent, tm.parse_now(None), tests=tests, sessions=o["sessions"],
                       replays=int(body.get("replays") or 2000), seed=o["seed"], window=o["window"],
                       bracket=o["bracket"])


# ---------------------------------------------------------------- strategy (Contrarian 8) and holdings

STRAT_KEYS = ("pick", "pool", "slots", "style", "days", "target", "stop", "budget")


def default_strategy():
    st = dict(ns.CONTRARIAN8)
    st["budget"] = 100000
    return {"settings": st, "start": None, "holdings": [], "closed": []}


def load_strategy():
    st = default_strategy()
    try:
        with open(STRATEGY_PATH, encoding="utf-8") as fh:
            doc = json.load(fh)
        st["settings"].update({k: v for k, v in (doc.get("settings") or {}).items() if k in STRAT_KEYS})
        st["start"] = doc.get("start")
        st["holdings"] = doc.get("holdings") or []
        st["closed"] = doc.get("closed") or []
    except (OSError, ValueError):
        pass
    return st


def save_strategy(st):
    tmp = STRATEGY_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(st, fh, indent=1)
    os.replace(tmp, STRATEGY_PATH)


def clean_strategy_settings(body, old):
    s = dict(old)
    for k in STRAT_KEYS:
        if k not in body or body[k] in (None, ""):
            continue
        v = body[k]
        if k == "pick":
            if v not in ("sell", "buy"):
                raise ns.StrategyError("what to buy is 'sell' (lean-sell, contrarian) or 'buy' (lean-buy)")
        elif k == "style":
            if v not in ("review", "hold"):
                raise ns.StrategyError("the exit is 'review' or 'hold'")
        elif k in ("target", "stop"):
            v = max(0.0, min(float(v), 20.0))
        elif k == "budget":
            v = max(1000.0, min(float(v), 1e9))
        elif k == "pool":
            v = max(20, min(int(v), 750))
        elif k == "slots":
            v = max(1, min(int(v), 25))
        elif k == "days":
            v = max(1, min(int(v), 120))
        s[k] = v
    return s


def latest_list():
    try:
        with open(os.path.join(RESULTS_DIR, "strategy_latest.json"), encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return None


def _daily_cached(sym):
    try:
        return store()._load(sym, "1d")["bars"]
    except Exception:
        return []


def _last_price(sym):
    """Latest price: today's 5-minute bars if they are newer than the last daily close."""
    snap = None
    try:
        snap = nse_data.snapshot_from_bars(store()._load(sym, "5m")["bars"])
    except Exception:
        pass
    d = _daily_cached(sym)
    if snap and (not d or snap["date"] >= nse_data.ist_date(d[-1][0]).isoformat()):
        return snap["price"]
    return d[-1][4] if d else (snap["price"] if snap else None)


def _range_since(sym, since, target, stop):
    """Highest high and lowest low from `since` (the day bought) to now, and the first day the target
    (or the stop) was reached, from the cached daily bars plus today's 5-minute bars."""
    rows = [(nse_data.ist_date(b[0]).isoformat(), b[2], b[3]) for b in _daily_cached(sym)]
    try:
        five = store()._load(sym, "5m")["bars"]
        if five:
            day = nse_data.ist_date(five[-1][0]).isoformat()
            if not rows or day > rows[-1][0]:
                today = [b for b in five if nse_data.ist_date(b[0]).isoformat() == day]
                rows.append((day, max(b[2] for b in today), min(b[3] for b in today)))
    except Exception:
        pass
    hi = lo = None
    hit_t = hit_s = None
    for d, h, l in rows:
        if d < since:
            continue
        hi = h if hi is None else max(hi, h)
        lo = l if lo is None else min(lo, l)
        if target and hit_t is None and h >= target:
            hit_t = d
        if stop and hit_s is None and l <= stop:
            hit_s = d
    return hi, lo, hit_t, hit_s


def api_strategy():
    st = load_strategy()
    doc = latest_list()
    stale = bool(doc) and any(doc.get("settings", {}).get(k) != st["settings"].get(k) for k in ("pick", "pool", "slots", "budget", "target", "stop"))
    idx = universe()["index"]["symbol"]
    dates_past = [nse_data.ist_date(b[0]).isoformat() for b in _daily_cached(idx)]
    prices = {h["symbol"]: _last_price(h["symbol"]) for h in st["holdings"]}
    view = ns.holdings_view(st, doc, _range_since, prices, dates_past)
    realized = sum(c.get("pnl") or 0 for c in st["closed"])
    return {"settings": st["settings"], "start": st["start"], "list": doc, "stale": stale, "view": view,
            "closed": st["closed"][-60:], "realized": round(realized, 2),
            "is_default": all(st["settings"].get(k) == v for k, v in ns.CONTRARIAN8.items())}


def api_strategy_settings(body):
    with STRAT_LOCK:
        st = load_strategy()
        if body.get("reset"):
            budget = st["settings"].get("budget", 100000)
            st["settings"] = dict(ns.CONTRARIAN8, budget=budget)
        else:
            st["settings"] = clean_strategy_settings(body, st["settings"])
        if "start" in body:
            st["start"] = body["start"] or None
        save_strategy(st)
    return api_strategy()


def api_strategy_hold(body):
    ent = resolve(body.get("symbol"))
    with STRAT_LOCK:
        st = load_strategy()
        s = st["settings"]
        doc = latest_list() or {}
        row = next((r for r in doc.get("rows", []) if r["symbol"] == ent["symbol"]), None)
        price = float(body.get("price") or 0) or (row["close"] if row else _last_price(ent["symbol"]))
        if not price:
            raise ns.StrategyError("type the price you bought %s at" % ent["symbol"])
        slot = float(s.get("budget") or 100000) / int(s.get("slots") or 8)
        qty = int(body.get("qty") or 0) or max(1, int(slot // price))
        atr = row["atr"] if row else None
        tgt = body.get("target")
        tgt = float(tgt) if tgt not in (None, "") else (round(price + float(s.get("target") or 0) * atr, 2) if atr and s.get("target") else None)
        stp = body.get("stop")
        stp = float(stp) if stp not in (None, "") else (round(price - float(s.get("stop") or 0) * atr, 2) if atr and s.get("stop") else None)
        date = body.get("date") or (doc.get("buy_on") if doc.get("buy_on", "") <= nse_data.ist_now().date().isoformat() else None) \
            or nse_data.ist_now().date().isoformat()
        h = {"id": uuid.uuid4().hex[:8], "symbol": ent["symbol"], "name": ent.get("name"), "date": date,
             "price": round(price, 2), "qty": qty, "target": tgt, "stop": stp}
        st["holdings"].append(h)
        if not st.get("start"):
            st["start"] = doc.get("as_of") or date
        save_strategy(st)
    return api_strategy()


def api_strategy_sell(body):
    with STRAT_LOCK:
        st = load_strategy()
        h = next((x for x in st["holdings"] if x["id"] == body.get("id")), None)
        if not h:
            raise ns.StrategyError("that holding is not in the list any more")
        st["holdings"] = [x for x in st["holdings"] if x["id"] != h["id"]]
        if not body.get("remove"):
            price = float(body.get("price") or 0) or _last_price(h["symbol"]) or h["price"]
            bv, sv = h["price"] * h["qty"], price * h["qty"]
            date = body.get("date") or nse_data.ist_now().date().isoformat()
            fee = ns.charges(bv, sv, date == h["date"])
            st["closed"].append(dict(h, sell_price=round(price, 2), sell_date=date, fees=round(fee, 2),
                                     pnl=round(sv - bv - fee, 2)))
        if not st["holdings"] and body.get("reset_start"):
            st["start"] = None
        save_strategy(st)
    return api_strategy()


def run_strategy_list(jid, body):
    job = JOBS[jid]
    try:
        st = load_strategy()
        job.update(stage="data", total=51)
        doc = ns.todays_list(store(), universe(), st["settings"],
                             progress=lambda d, t, s: job.update(stage="data", done=d, total=t, current=s))
        with open(os.path.join(RESULTS_DIR, "strategy_latest.json"), "w", encoding="utf-8") as fh:
            json.dump(clean(doc), fh, indent=1)
        job.update(state="done", result={"as_of": doc["as_of"]})
    except Exception as e:
        job.update(state="error", error=str(e))
        traceback.print_exc()


def run_backtest_job(jid, body):
    job = JOBS[jid]
    try:
        def prog(stage, d, t, text):
            job.update(stage=stage, done=d, total=t, current=text)
        doc = ns.backtest_portfolio(store(), universe(), body, resolve=resolve, progress=prog)
        doc["params"] = {k: body.get(k) for k in ("tf", "period", "stocks", "budget", "costs", "settings", "maxo")}
        with open(os.path.join(RESULTS_DIR, "backtest_latest.json"), "w", encoding="utf-8") as fh:
            json.dump(clean(doc), fh)
        job.update(state="done", result=clean(doc))
    except Exception as e:
        job.update(state="error", error=str(e))
        if not isinstance(e, (ns.StrategyError, tm.TMError, nse_data.DataError)):
            traceback.print_exc()


def latest_backtest():
    try:
        with open(os.path.join(RESULTS_DIR, "backtest_latest.json"), encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return None


def new_job(kind):
    jid = uuid.uuid4().hex[:10]
    with JOBS_LOCK:
        for k in [k for k, j in JOBS.items() if time.time() - j["started"] > 3600]:
            JOBS.pop(k, None)
        JOBS[jid] = {"id": jid, "kind": kind, "state": "running", "stage": "data", "done": 0, "total": 0,
                     "rows": [], "started": time.time(), "error": None, "meta": None, "result": None}
    return jid


def run_scan(jid, body):
    job = JOBS[jid]
    try:
        o = opts_from(body)
        uni = universe()
        entries = list(uni["stocks"])
        if body.get("symbols"):
            entries = [resolve(s) for s in body["symbols"]]
        job["total"] = len(entries)

        def prog(stage, d, t, s, e):
            job.update(stage=stage, done=d, total=t, current=s)
        st = store()
        now = tm.parse_now(None)
        rows = []
        errs = st.prefetch(entries, sessions=o["sessions"], daily=True,
                           progress=lambda d, t, s, e: prog("data", d, t, s, e))
        job["stage"] = "model"
        for i, ent in enumerate(entries):
            if ent["symbol"] in errs:
                r = {"symbol": ent["symbol"], "name": ent.get("name"), "error": errs[ent["symbol"]]}
            else:
                r = tm.scan_one(st, ent, now, swing_days=o["swing_days"], mode=o["mode"], replays=o["replays"],
                                seed=o["seed"], window=o["window"], sessions=o["sessions"], until=o["until"],
                                bracket=o["bracket"])
            rows.append(r)
            job["rows"] = rows
            prog("model", i + 1, len(entries), ent["symbol"], r.get("error"))
        ok = [r for r in rows if not r.get("error")]
        bad = [r for r in rows if r.get("error")]
        ok.sort(key=lambda r: (-(r["lean"]), -r["buy"]))
        rows = ok + bad
        horizon = "rest of today" if ok and ok[0]["mode"] == "intraday" else "next session"
        meta = {"horizon": horizon, "replays": o["replays"], "seed": o["seed"], "sessions": o["sessions"],
                "bracket": o["bracket"], "at": nse_data.ist_now().strftime("%Y-%m-%d %H:%M IST"),
                "seconds": round(time.time() - job["started"], 1), "count": len(rows), "errors": len(bad)}
        out = {"created_by": "nse-timemachine", "kind": "scan", "meta": meta, "rows": rows}
        with open(os.path.join(RESULTS_DIR, "scan_latest.json"), "w", encoding="utf-8") as fh:
            json.dump(clean(out), fh, indent=1)
        stamp = nse_data.ist_now().strftime("%Y%m%d-%H%M")
        with open(os.path.join(RESULTS_DIR, "scan-%s.json" % stamp), "w", encoding="utf-8") as fh:
            json.dump(clean(out), fh)
        old = sorted(f for f in os.listdir(RESULTS_DIR) if f.startswith("scan-"))
        for f in old[:-30]:
            try:
                os.remove(os.path.join(RESULTS_DIR, f))
            except OSError:
                pass
        job.update(rows=rows, meta=meta, state="done")
    except Exception as e:
        job.update(state="error", error=str(e))
        traceback.print_exc()


def run_warmup(jid, body):
    job = JOBS[jid]
    try:
        uni = universe()
        entries = list(uni["stocks"]) + [uni["index"]]
        job["total"] = len(entries)
        store().prefetch(entries, sessions=60, progress=lambda d, t, s, e: job.update(done=d, total=t, current=s))
        job["state"] = "done"
    except Exception as e:
        job.update(state="error", error=str(e))


def start(kind, target, body):
    with JOBS_LOCK:
        for j in JOBS.values():
            if j["kind"] == kind and j["state"] == "running":
                return j["id"]
    jid = new_job(kind)
    threading.Thread(target=target, args=(jid, body), daemon=True).start()
    return jid


# ---------------------------------------------------------------- HTTP

class Handler(BaseHTTPRequestHandler):
    server_version = "NSEPredictor/" + nse_data.VERSION

    def log_message(self, fmt, *args):
        if os.environ.get("NSE_PREDICTOR_LOG"):
            sys.stderr.write("%s %s\n" % (self.log_date_time_string(), fmt % args))

    def send_json(self, obj, code=200):
        data = json.dumps(clean(obj), ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def fail(self, e, code=400):
        self.send_json({"error": str(e)}, code)

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if not n:
            return {}
        try:
            return json.loads(self.rfile.read(n).decode("utf-8"))
        except ValueError:
            return {}

    def static(self, path):
        if path in ("", "/"):
            path = "/index.html"
        full = os.path.normpath(os.path.join(WEB_DIR, path.lstrip("/")))
        if not full.startswith(WEB_DIR) or not os.path.isfile(full):
            self.send_error(404)
            return
        ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"
        if full.endswith(".js"):
            ctype = "text/javascript; charset=utf-8"
        elif full.endswith(".woff2"):
            ctype = "font/woff2"
        with open(full, "rb") as fh:
            data = fh.read()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache" if full.endswith((".html", ".js", ".css")) else "max-age=86400")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        LAST_SEEN[0] = time.time()
        u = urllib.parse.urlsplit(self.path)
        q = dict(urllib.parse.parse_qsl(u.query))
        p = u.path
        try:
            if p == "/api/ping":
                return self.send_json({"ok": True})
            if p == "/api/meta":
                return self.send_json({"app": APP_NAME, "version": nse_data.VERSION, "phase": nse_data.market_phase(),
                                       "ist": nse_data.ist_now().strftime("%Y-%m-%d %H:%M:%S"),
                                       "numpy": tm.np is not None, "settings": load_settings(),
                                       "user_data": USER_DIR, "universe_as_of": universe()["as_of"]})
            if p == "/api/universe":
                return self.send_json(api_universe())
            if p == "/api/search":
                return self.send_json(nse_data.search(q.get("q", ""), limit=int(q.get("limit", 12)),
                                                      override_dir=USER_DIR))
            if p == "/api/bars":
                return self.send_json(api_bars(q.get("symbol"), q.get("tf", "5m"), int(q.get("n", 0) or 0)))
            if p == "/api/job":
                j = JOBS.get(q.get("id", ""))
                if not j:
                    return self.fail("no such job", 404)
                since = int(q.get("since", 0) or 0)
                out = dict(j)
                out["rows"] = j["rows"][since:] if j["state"] == "running" else j["rows"]
                out["since"] = since if j["state"] == "running" else 0
                return self.send_json(out)
            if p == "/api/scan/latest":
                return self.send_json(latest_scan() or {"rows": [], "meta": None})
            if p == "/api/strategy":
                return self.send_json(api_strategy())
            if p == "/api/bt/latest":
                return self.send_json(latest_backtest() or {"none": True})
            if p == "/api/result":
                return self.send_json(LAST_RESULTS.get((q.get("symbol") or "").upper()) or {"error": "none"})
            if p.startswith("/api/"):
                return self.fail("unknown endpoint", 404)
            return self.static(p)
        except (tm.TMError, nse_data.DataError, ns.StrategyError) as e:
            return self.fail(e)
        except Exception as e:
            traceback.print_exc()
            return self.fail("internal error: %s" % e, 500)

    def do_POST(self):
        LAST_SEEN[0] = time.time()
        p = urllib.parse.urlsplit(self.path).path
        b = self.body()
        try:
            if p == "/api/analyze":
                return self.send_json(api_analyze(b))
            if p == "/api/backtest":
                return self.send_json(api_backtest(b))
            if p == "/api/scan":
                return self.send_json({"job": start("scan", run_scan, b)})
            if p == "/api/warmup":
                return self.send_json({"job": start("warmup", run_warmup, b)})
            if p == "/api/settings":
                return self.send_json(save_settings(b))
            if p == "/api/strategy/run":
                return self.send_json({"job": start("strategy", run_strategy_list, b)})
            if p == "/api/strategy/settings":
                return self.send_json(api_strategy_settings(b))
            if p == "/api/strategy/hold":
                return self.send_json(api_strategy_hold(b))
            if p == "/api/strategy/sell":
                return self.send_json(api_strategy_sell(b))
            if p == "/api/bt":
                return self.send_json({"job": start("bt", run_backtest_job, b)})
            if p == "/api/refresh_universe":
                uni = nse_data.refresh_universe(USER_DIR)
                return self.send_json({"ok": True, "count": len(uni["stocks"]), "as_of": uni["as_of"]})
            if p == "/api/shutdown":
                self.send_json({"ok": True})
                threading.Thread(target=self.server.shutdown, daemon=True).start()
                return None
            return self.fail("unknown endpoint", 404)
        except (tm.TMError, nse_data.DataError, ns.StrategyError, ValueError) as e:
            return self.fail(e)
        except Exception as e:
            traceback.print_exc()
            return self.fail("internal error: %s" % e, 500)


def running_version(port):
    """The version of an NSE Predictor already answering on this port, or None."""
    try:
        with urllib.request.urlopen("http://127.0.0.1:%d/api/meta" % port, timeout=1.5) as r:
            doc = json.loads(r.read().decode())
            return doc.get("version") or "?" if doc.get("app") == APP_NAME else None
    except Exception:
        return None


def stop_old(port):
    try:
        req = urllib.request.Request("http://127.0.0.1:%d/api/shutdown" % port, data=b"{}", method="POST",
                                     headers={"Content-Type": "application/json"})
        urllib.request.urlopen(req, timeout=2).read()
    except Exception:
        pass
    for _ in range(20):
        time.sleep(0.25)
        if running_version(port) is None:
            time.sleep(0.5)
            return True
    return False


def free_port(start):
    for port in range(start, start + 20):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)   # as the server itself binds
                s.bind(("127.0.0.1", port))
                return port
            except OSError:
                continue
    raise SystemExit("no free port between %d and %d" % (start, start + 19))


def main(argv=None):
    ap = argparse.ArgumentParser(description="NSE Predictor: the nse-timemachine app")
    ap.add_argument("--port", type=int, default=DEFAULT_PORT)
    ap.add_argument("--no-browser", action="store_true")
    ap.add_argument("--idle-exit", type=float, default=0, metavar="MINUTES",
                    help="stop by itself when no browser tab has been open for this long (used by the Mac app)")
    a = ap.parse_args(argv)
    old = running_version(a.port)
    if old == nse_data.VERSION:
        url = "http://127.0.0.1:%d/" % a.port
        print("NSE Predictor is already running: %s" % url)
        if not a.no_browser:
            webbrowser.open(url)
        return 0
    if old:
        print("Stopping NSE Predictor %s, which is still running, to start %s." % (old, nse_data.VERSION))
        stop_old(a.port)
    ensure_dirs()
    port = free_port(a.port)
    httpd = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    httpd.daemon_threads = True
    url = "http://127.0.0.1:%d/" % port
    print("")
    print("  NSE Predictor %s is running at %s" % (nse_data.VERSION, url))
    print("  Engine: %s.  Data: Upstox (Yahoo as fallback).  Cache: %s" % (
        "NumPy (fast)" if tm.np is not None else "pure Python (install numpy for ~20x speed)", CACHE_DIR))
    print("  Keep this window open while you use the app. Press Ctrl+C here to stop it.")
    print("")
    if not a.no_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    if a.idle_exit > 0:
        def watchdog():
            while True:
                time.sleep(20)
                busy = any(j["state"] == "running" for j in list(JOBS.values()))
                if not busy and time.time() - LAST_SEEN[0] > a.idle_exit * 60:
                    print("No open NSE Predictor tab for %g minutes: stopping." % a.idle_exit)
                    httpd.shutdown()
                    return
        threading.Thread(target=watchdog, daemon=True).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
        print("NSE Predictor stopped.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
