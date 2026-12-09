/* NSE Time Machine — front end. Plain JavaScript, no build step.
   Talks to app/server.py on 127.0.0.1; charts by TradingView Lightweight Charts (bundled). */
"use strict";
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const view = $("#view");
  const C = { buy: "#23C49A", sell: "#FF5A4E", neutral: "#8E97BF", marigold: "#F5A524", ink: "#E8EBF7",
              ink2: "#AEB5D6", ink3: "#7C85AE", rule: "#26305A", rule2: "#313C6E", night: "#0E1430", panel: "#151C3D" };
  const IST = 19800;
  const OPEN = 555;           // 9:15 in minutes
  const REDUCED = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const S = { meta: null, uni: null, scan: null, chart: null, candles: null, volume: null, overlays: [], priceLines: [],
              stock: null, bars: null, bars5: null, tf: "5m", result: null, timers: [], sort: "az", scanSort: "lean",
              scanDir: -1, scanFilter: "all", warmJob: null };

  // ------------------------------------------------------------------ helpers
  async function api(path, body) {
    const opt = body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
    let r;
    try { r = await fetch(path, opt); } catch (e) { throw new Error("The app server is not answering. Keep the Terminal window that started it open."); }
    let data;
    try { data = await r.json(); } catch (e) { throw new Error("The app server sent an unexpected answer (HTTP " + r.status + ")."); }
    if (!r.ok || (data && data.error && Object.keys(data).length === 1)) throw new Error(data.error || ("HTTP " + r.status));
    return data;
  }
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const enc = encodeURIComponent;
  function inr(x, tick) {
    if (x == null || isNaN(x)) return "–";
    const d = tick && tick >= 1 ? 0 : 2;
    return "₹" + Number(x).toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  const fmt = (x, d = 2) => x == null || isNaN(x) ? "–" : Number(x).toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d });
  const pc = (x, d = 1) => x == null || isNaN(x) ? "–" : (100 * x).toFixed(d) + "%";
  const signed = (x, d = 2) => x == null || isNaN(x) ? "–" : (x > 0 ? "+" : x < 0 ? "−" : "") + Math.abs(x).toFixed(d) + "%";
  const tone = x => x == null ? "" : x > 0 ? "up" : x < 0 ? "down" : "flat";
  const words = { "NEUTRAL": "Coin flip", "LEAN BUY": "Leans buy", "LEAN SELL": "Leans sell", "STRONG BUY": "Strong buy", "STRONG SELL": "Strong sell" };
  const sigWord = s => words[s] || s || "–";
  const sigCls = s => /BUY/.test(s || "") ? "buy" : /SELL/.test(s || "") ? "sell" : "neutral";
  const dateWords = iso => { if (!iso) return ""; const [y, m, d] = iso.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }); };
  function bar3(b, n, s, label) {
    return `<div class="bar3" role="img" aria-label="${esc(label || "")}Buy ${pc(b)}, neutral ${pc(n)}, sell ${pc(s)}">` +
      `<i class="b" style="width:${(100 * b).toFixed(2)}%"></i><i class="n" style="width:${(100 * n).toFixed(2)}%"></i><i class="s" style="width:${(100 * s).toFixed(2)}%"></i></div>`;
  }
  function sparkSvg(vals, color, w = 160, h = 34, base) {
    if (!vals || vals.length < 2) return `<svg class="spark" viewBox="0 0 ${w} ${h}" aria-hidden="true"></svg>`;
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (base != null) { lo = Math.min(lo, base); hi = Math.max(hi, base); }
    const span = hi - lo || 1;
    const pts = vals.map((v, i) => `${(i / (vals.length - 1) * w).toFixed(1)},${(h - 2 - (v - lo) / span * (h - 4)).toFixed(1)}`).join(" ");
    const by = base != null ? (h - 2 - (base - lo) / span * (h - 4)).toFixed(1) : null;
    return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">` +
      (by != null ? `<line x1="0" x2="${w}" y1="${by}" y2="${by}" stroke="${C.rule2}" stroke-dasharray="3 3" vector-effect="non-scaling-stroke"/>` : "") +
      `<polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.6" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>`;
  }
  function toast(msg, err) {
    const t = document.createElement("div");
    t.className = "toast" + (err ? " err" : "");
    t.setAttribute("role", err ? "alert" : "status");
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), err ? 6500 : 3200);
  }
  function download(name, blob) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function clearTimers() { S.timers.forEach(clearInterval); S.timers = []; }

  // IST clock without the server
  const istNow = () => new Date(Date.now() + IST * 1000);
  function istPhase() {
    const d = istNow(), wd = d.getUTCDay(), m = d.getUTCHours() * 60 + d.getUTCMinutes();
    if (wd === 0 || wd === 6) return "weekend";
    if (m < 540) return "pre-market";
    if (m < OPEN) return "pre-open";
    if (m < 930) return "open";
    return "closed";
  }
  function tickClock() {
    const d = istNow();
    const hh = d.getUTCHours(), mm = d.getUTCMinutes();
    const t = `${(hh % 12) || 12}:${String(mm).padStart(2, "0")} ${hh < 12 ? "AM" : "PM"} IST`;
    const ph = istPhase();
    const label = { open: "Market open", "pre-open": "Pre-open session", "pre-market": "Opens at 9:15 AM", closed: "Closed for the day", weekend: "Weekend, market closed" }[ph];
    $("#market").innerHTML = `<span class="dot ${ph === "open" ? "live" : ph === "pre-open" ? "pre" : ""}"></span><span>${label}, ${t}</span>`;
  }

  // ------------------------------------------------------------------ data
  async function loadUniverse() { S.uni = await api("/api/universe"); return S.uni; }
  async function loadMeta() { S.meta = await api("/api/meta"); return S.meta; }

  async function warmup(onDone) {
    try {
      const { job } = await api("/api/warmup", {});
      S.warmJob = job;
      const poll = async () => {
        if (S.warmJob !== job) return;
        let j;
        try { j = await api("/api/job?id=" + job); } catch (e) { return; }
        const el = $("#warmInfo");
        if (el) el.textContent = j.state === "running" ? `Loading prices ${j.done}/${j.total}` : "";
        if (j.state === "running") setTimeout(poll, 700);
        else if (onDone) onDone(j);
      };
      poll();
    } catch (e) { /* the home page still works from the cache */ }
  }

  // ------------------------------------------------------------------ search
  const q = $("#q"), list = $("#results");
  let items = [], sel = -1, sTimer = null;
  function closeResults() { list.hidden = true; q.setAttribute("aria-expanded", "false"); sel = -1; }
  function renderResults() {
    if (!items.length) {
      list.innerHTML = `<li class="empty">No NSE stock matches “${esc(q.value)}”.</li>`;
    } else {
      list.innerHTML = items.map((h, i) => `<li role="option" id="opt${i}" data-sym="${esc(h.symbol)}" aria-selected="${i === sel}">` +
        `<span class="sym">${esc(h.symbol)}</span><span class="nm">${esc(h.name)}</span>` +
        `<span class="tag ${h.nifty50 ? "n50" : ""}">${h.symbol === "NIFTY" ? "Index" : h.nifty50 ? "Nifty 50" : "NSE"}</span></li>`).join("");
    }
    list.hidden = false;
    q.setAttribute("aria-expanded", "true");
    if (sel >= 0) q.setAttribute("aria-activedescendant", "opt" + sel); else q.removeAttribute("aria-activedescendant");
  }
  async function doSearch() {
    const v = q.value.trim();
    if (!v) { closeResults(); return; }
    try { items = await api("/api/search?q=" + enc(v) + "&limit=12"); } catch (e) { items = []; }
    sel = items.length ? 0 : -1;
    renderResults();
  }
  function pick(sym) { closeResults(); q.value = ""; q.blur(); location.hash = "#/stock/" + enc(sym); }
  q.addEventListener("input", () => { clearTimeout(sTimer); sTimer = setTimeout(doSearch, 80); });
  q.addEventListener("keydown", e => {
    if (e.key === "ArrowDown") { e.preventDefault(); if (items.length) { sel = (sel + 1) % items.length; renderResults(); } }
    else if (e.key === "ArrowUp") { e.preventDefault(); if (items.length) { sel = (sel - 1 + items.length) % items.length; renderResults(); } }
    else if (e.key === "Enter") { e.preventDefault(); if (items[sel]) pick(items[sel].symbol); else if (q.value.trim()) pick(q.value.trim()); }
    else if (e.key === "Escape") { closeResults(); q.blur(); }
  });
  q.addEventListener("focus", () => { if (q.value.trim()) doSearch(); });
  list.addEventListener("mousedown", e => { const li = e.target.closest("li[data-sym]"); if (li) { e.preventDefault(); pick(li.dataset.sym); } });
  document.addEventListener("click", e => { if (!e.target.closest("#search")) closeResults(); });
  document.addEventListener("keydown", e => {
    const typing = /INPUT|SELECT|TEXTAREA/.test(document.activeElement && document.activeElement.tagName);
    if (e.key === "/" && !typing) { e.preventDefault(); q.focus(); }
    if ((e.key === "r" || e.key === "R") && !typing && !e.metaKey && !e.ctrlKey && $("#runBtn")) { e.preventDefault(); runModel(); }
  });

  // ------------------------------------------------------------------ home
  function tileHtml(s) {
    const sn = s.snapshot, sc = s.scan;
    const chg = sn && sn.change_pct;
    const col = chg == null ? C.neutral : chg >= 0 ? C.buy : C.sell;
    return `<a class="tile ${sn ? "" : "loading"}" href="#/stock/${enc(s.symbol)}" title="${esc(s.name)}">
      <div class="sym">${esc(s.symbol)}</div>
      <div class="row1"><span class="px">${sn ? inr(sn.price, s.tick) : "loading"}</span><span class="chg ${tone(chg)}">${sn ? signed(chg) : "…"}</span></div>
      ${sparkSvg(sn && sn.spark, col, 160, 34, sn && sn.prev_close)}
      ${sc ? bar3(sc.buy, sc.neutral, sc.sell, s.symbol + ": ") : ""}
    </a>`;
  }
  function sortedStocks() {
    const arr = (S.uni.stocks || []).slice();
    const ch = s => (s.snapshot && s.snapshot.change_pct != null) ? s.snapshot.change_pct : -999;
    if (S.sort === "chg") arr.sort((a, b) => ch(b) - ch(a));
    else if (S.sort === "tilt") arr.sort((a, b) => ((b.scan && b.scan.lean) || -9) - ((a.scan && a.scan.lean) || -9));
    else arr.sort((a, b) => a.symbol.localeCompare(b.symbol));
    return arr;
  }
  function tiltRow(r, side) {
    const big = side === "buy" ? r.buy : r.sell;
    return `<a class="tilt-row" href="#/stock/${enc(r.symbol)}?run=1">
      <span class="t-sym">${esc(r.symbol)}</span>
      <span class="t-name">${esc(r.name || "")}</span>
      ${bar3(r.buy, r.neutral, r.sell, r.symbol + ": ")}
      <span class="t-big ${side === "buy" ? "up" : "down"}">${pc(big, 0)}</span></a>`;
  }
  function moverRow(s, up) {
    const sn = s.snapshot;
    return `<a class="tilt-row" href="#/stock/${enc(s.symbol)}">
      <span class="t-sym">${esc(s.symbol)}</span><span class="t-name">${esc(s.name)}</span>
      ${sparkSvg(sn.spark, up ? C.buy : C.sell, 150, 26, sn.prev_close)}
      <span class="t-big ${tone(sn.change_pct)}">${signed(sn.change_pct, 1)}</span></a>`;
  }
  function renderHome() {
    const U = S.uni;
    const ix = U.index, sn = ix.snapshot;
    const meta = U.scan_meta;
    let rows = [];
    if (S.scan && S.scan.rows) rows = S.scan.rows.filter(r => !r.error);
    let tilts;
    if (rows.length) {
      const top = rows.slice().sort((a, b) => b.lean - a.lean).slice(0, 6);
      const bot = rows.slice().sort((a, b) => a.lean - b.lean).slice(0, 6);
      tilts = `<div class="panel tilt"><h3><span class="dot live"></span>Strongest buy tilt</h3>${top.map(r => tiltRow(r, "buy")).join("")}</div>
               <div class="panel tilt"><h3><span class="dot" style="background:${C.sell}"></span>Strongest sell tilt</h3>${bot.map(r => tiltRow(r, "sell")).join("")}</div>`;
    } else {
      const withSnap = U.stocks.filter(s => s.snapshot && s.snapshot.change_pct != null);
      const g = withSnap.slice().sort((a, b) => b.snapshot.change_pct - a.snapshot.change_pct).slice(0, 6);
      const l = withSnap.slice().sort((a, b) => a.snapshot.change_pct - b.snapshot.change_pct).slice(0, 6);
      tilts = withSnap.length ? `<div class="panel tilt"><h3>Top gainers today</h3>${g.map(s => moverRow(s, true)).join("")}</div>
        <div class="panel tilt"><h3>Top losers today</h3>${l.map(s => moverRow(s, false)).join("")}</div>` : "";
    }
    let headline, sub;
    if (meta && rows.length) {
      const n = k => rows.filter(r => r.signal === k).length;
      headline = `${n("STRONG BUY") + n("LEAN BUY")} lean buy, ${n("STRONG SELL") + n("LEAN SELL")} lean sell, ${n("NEUTRAL")} coin flips`;
      sub = `From the last run of all 50 stocks: ${esc(meta.horizon)}, ${Number(meta.replays).toLocaleString("en-IN")} replays each, ${esc(meta.at)}.`;
    } else {
      headline = "Rank all 50 stocks by buy and sell potential";
      sub = "Each stock's next session is replayed 10,000 times from its own last 60 sessions of 5-minute bars. You see how often the buy side came first, the sell side came first, or neither.";
    }
    view.innerHTML = `
      <section class="hero">
        <div class="panel hero-index">
          <div class="label">Nifty 50 index</div>
          <div class="px fig">${sn ? fmt(sn.price) : "–"}</div>
          ${sparkSvg(sn && sn.spark, sn && sn.change_pct < 0 ? C.sell : C.buy, 300, 86, sn && sn.prev_close)}
          <div class="chg ${tone(sn && sn.change_pct)}">${sn ? signed(sn.change_pct) + " today" : "waiting for prices"}</div>
          <div class="actions">
            <a class="btn" href="#/stock/NIFTY">Open the Nifty 50 chart</a>
            <a class="btn btn-ghost" href="#/stock/NIFTY?run=1">Replay the index</a>
          </div>
        </div>
        <div class="hero-copy">
          <div class="big">${esc(headline)}</div>
          <p>${sub}</p>
          <div><button class="btn btn-primary" type="button" data-action="scan">${rows.length ? "Run all Nifty 50 again" : "Run all Nifty 50"}</button>
          ${rows.length ? `<a class="btn btn-ghost" href="#/scan">See the full ranking</a>` : ""}</div>
        </div>
      </section>
      ${tilts ? `<section class="section tilts">${tilts}</section>` : ""}
      <section class="section">
        <div class="section-head"><h2>All Nifty 50</h2><span class="faint small" id="warmInfo"></span>
          <div class="sortbar" role="group" aria-label="Sort the stocks">
            <button class="chip" data-sort="az" aria-pressed="${S.sort === "az"}">A to Z</button>
            <button class="chip" data-sort="chg" aria-pressed="${S.sort === "chg"}">Today's change</button>
            ${rows.length ? `<button class="chip" data-sort="tilt" aria-pressed="${S.sort === "tilt"}">Buy tilt</button>` : ""}
          </div></div>
        <div class="grid50">${sortedStocks().map(tileHtml).join("")}</div>
      </section>`;
    $$("[data-sort]").forEach(b => b.addEventListener("click", () => { S.sort = b.dataset.sort; renderHome(); }));
    $$("[data-action=scan]").forEach(b => b.addEventListener("click", () => { location.hash = "#/scan?run=1"; }));
  }
  async function showHome() {
    destroyChart();
    view.innerHTML = `<div class="empty-state"><div class="spin light" style="margin:0 auto 12px"></div>Loading the Nifty 50…</div>`;
    try {
      await loadUniverse();
      if (!S.scan) { try { S.scan = await api("/api/scan/latest"); } catch (e) { S.scan = null; } }
      renderHome();
    } catch (e) {
      view.innerHTML = `<div class="empty-state">${esc(e.message)}</div>`;
      return;
    }
    const refresh = () => warmup(async () => { if (routeName() === "home") { await loadUniverse(); renderHome(); } });
    refresh();
    if (istPhase() === "open") S.timers.push(setInterval(refresh, 60000));
  }

  // ------------------------------------------------------------------ chart
  function destroyChart() {
    clearTimers();
    if (S.chart) { try { S.chart.remove(); } catch (e) { /* already gone */ } }
    S.chart = S.candles = S.volume = null;
    S.overlays = [];
    S.priceLines = [];
  }
  function chartTime(ts, tf) {
    if (tf === "1d") { const d = new Date((ts + IST) * 1000); return d.toISOString().slice(0, 10); }
    return ts + IST;
  }
  function makeChart(el) {
    const chart = LightweightCharts.createChart(el, {
      autoSize: true,
      layout: { background: { type: "solid", color: "transparent" }, textColor: C.ink3, fontFamily: "Mukta, system-ui, sans-serif", fontSize: 12, attributionLogo: true },
      grid: { vertLines: { color: "rgba(38,48,90,.45)" }, horzLines: { color: "rgba(38,48,90,.45)" } },
      rightPriceScale: { borderColor: C.rule, scaleMargins: { top: 0.08, bottom: 0.2 } },
      timeScale: { borderColor: C.rule, timeVisible: true, secondsVisible: false, rightOffset: 4 },
      crosshair: { mode: 0, vertLine: { color: C.ink3, labelBackgroundColor: C.panel }, horzLine: { color: C.ink3, labelBackgroundColor: C.panel } },
      localization: { priceFormatter: p => fmt(p) },
    });
    const candles = chart.addCandlestickSeries({ upColor: C.buy, downColor: C.sell, borderVisible: false, wickUpColor: C.buy, wickDownColor: C.sell, priceLineColor: C.marigold });
    const volume = chart.addHistogramSeries({ priceFormat: { type: "volume" }, priceScaleId: "vol", color: "rgba(142,151,191,.28)", lastValueVisible: false, priceLineVisible: false });
    chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
    S.chart = chart; S.candles = candles; S.volume = volume;
  }
  function setBars(data) {
    const tf = data.tf;
    const c = [], v = [];
    data.bars.forEach(b => {
      const t = chartTime(b[0], tf);
      c.push({ time: t, open: b[1], high: b[2], low: b[3], close: b[4] });
      v.push({ time: t, value: b[5], color: b[4] >= b[1] ? "rgba(35,196,154,.30)" : "rgba(255,90,78,.30)" });
    });
    S.candles.setData(c);
    S.volume.setData(v);
    S.chart.timeScale().fitContent();
  }
  function clearOverlay() {
    S.overlays.forEach(s => { try { S.chart.removeSeries(s); } catch (e) { /* gone */ } });
    S.priceLines.forEach(p => { try { S.candles.removePriceLine(p); } catch (e) { /* gone */ } });
    S.overlays = []; S.priceLines = [];
  }
  function nextWeekday(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    let t = Date.UTC(y, m - 1, d);
    do { t += 86400000; } while ([0, 6].includes(new Date(t).getUTCDay()));
    return new Date(t).toISOString().slice(0, 10);
  }
  function slotTime(iso, slot) { const [y, m, d] = iso.split("-").map(Number); return Date.UTC(y, m - 1, d) / 1000 + (OPEN + 5 * slot) * 60; }
  function overlayFuture(doc) {
    if (!S.chart || !doc) return;
    clearOverlay();
    const tf = S.tf;
    let times, bands, paths, classes;
    const lastBar = S.bars && S.bars.bars.length ? S.bars.bars[S.bars.bars.length - 1] : null;
    if (tf === "1d") {
      const sw = doc.swing;
      if (!sw || sw.error || !lastBar) return;
      times = sw.dates.slice();
      times[0] = chartTime(lastBar[0], "1d");
      bands = sw.bands; paths = (sw.sample_paths || []).slice(0, 14); classes = null;
    } else {
      if (!lastBar) return;
      const m = doc.mc, k = doc.anchor.bar;
      const fdate = doc.mode === "intraday" ? doc.anchor.date : nextWeekday(doc.anchor.date);
      times = m.bands.map((_, j) => j === 0 ? chartTime(lastBar[0], tf) : slotTime(fdate, doc.mode === "intraday" ? k + j : j - 1));
      bands = m.bands; paths = m.sample_paths.slice(0, 18); classes = m.sample_classes || "";
      if (tf === "15m") {
        const keep = times.map((t, j) => j === 0 || j === times.length - 1 || (((t % 86400) / 60) - OPEN) % 15 === 10);
        const f = a => a.filter((_, j) => keep[j]);
        times = f(times); bands = f(bands); paths = paths.map(f);
      }
    }
    const line = (vals, opts) => {
      const s = S.chart.addLineSeries(Object.assign({ lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false }, opts));
      s.setData(vals.map((v, j) => ({ time: times[j], value: v })).filter((p, j, a) => j === 0 || p.time > a[j - 1].time));
      S.overlays.push(s);
      return s;
    };
    paths.forEach((p, i) => {
      const c = classes ? (classes[i] === "b" ? "rgba(35,196,154,.30)" : classes[i] === "s" ? "rgba(255,90,78,.30)" : "rgba(142,151,191,.30)") : "rgba(142,151,191,.25)";
      line(p, { color: c, lineWidth: 1 });
    });
    line(bands.map(b => b[0]), { color: "rgba(174,181,214,.55)", lineWidth: 1, lineStyle: 1 });
    line(bands.map(b => b[4]), { color: "rgba(174,181,214,.55)", lineWidth: 1, lineStyle: 1 });
    line(bands.map(b => b[1]), { color: "rgba(174,181,214,.8)", lineWidth: 1, lineStyle: 2 });
    line(bands.map(b => b[3]), { color: "rgba(174,181,214,.8)", lineWidth: 1, lineStyle: 2 });
    line(bands.map(b => b[2]), { color: C.marigold, lineWidth: 2, lastValueVisible: true, title: "median" });
    const br = tf === "1d" ? doc.swing.bracket : doc.params.bracket;
    S.priceLines.push(S.candles.createPriceLine({ price: br.up, color: C.buy, lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: "buy side" }));
    S.priceLines.push(S.candles.createPriceLine({ price: br.down, color: C.sell, lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: "sell side" }));
    S.chart.timeScale().fitContent();
    const lg = $("#chartLegend");
    if (lg) lg.innerHTML = `<span><i style="background:${C.marigold}"></i>median of the replays</span><span><i style="background:${C.ink2}"></i>middle half and 90% of replays</span>` +
      `<span><i style="background:${C.buy}"></i>reached the buy side first</span><span><i style="background:${C.sell}"></i>reached the sell side first</span>`;
  }

  // ------------------------------------------------------------------ the fan (the image of possible futures)
  function pastForFan(doc) {
    const src = S.bars5 && S.bars5.bars ? S.bars5.bars : (S.bars && S.bars.tf !== "1d" ? S.bars.bars : null);
    if (!src || !src.length) return { vals: [], times: [] };
    const day = doc.anchor.date;
    const rows = src.filter(b => new Date((b[0] + IST) * 1000).toISOString().slice(0, 10) === day && (((b[0] + IST) % 86400) / 60 - OPEN) / 5 <= (doc.mode === "intraday" ? doc.anchor.bar : 74));
    const sl = rows.slice(-75);
    return { vals: sl.map(b => b[4]), times: sl.map(b => { const m = ((b[0] + IST) % 86400) / 60 + 5; return `${(Math.floor(m / 60) % 12) || 12}:${String(m % 60).padStart(2, "0")}`; }) };
  }
  function drawFan(ctx, W, H, doc, progress, opts) {
    opts = opts || {};
    const m = doc.mc, P = doc.potentials, br = doc.params.bracket;
    const past = opts.past || pastForFan(doc);
    const F = m.bands.length - 1;
    const Pn = Math.max(past.vals.length, 1);
    const gap = doc.mode === "next" ? Math.max(4, Math.round((Pn + F) * 0.05)) : 0;
    const total = (Pn - 1) + gap + F;
    const padL = opts.padL || 10, padR = opts.padR || 112, padT = opts.padT || 16, padB = opts.padB || 30;
    const X = i => padL + (i / Math.max(total, 1)) * (W - padL - padR);
    const fx = j => X((Pn - 1) + (j === 0 ? 0 : gap + j));
    let lo = Infinity, hi = -Infinity;
    const take = v => { if (v < lo) lo = v; if (v > hi) hi = v; };
    past.vals.forEach(take);
    m.bands.forEach(b => { take(b[0]); take(b[4]); });
    take(br.up); take(br.down);
    const span0 = hi - lo || 1;
    lo -= span0 * 0.12; hi += span0 * 0.12;
    const Y = v => padT + (1 - (v - lo) / (hi - lo)) * (H - padT - padB);
    if (!opts.noClear) ctx.clearRect(0, 0, W, H);
    ctx.font = `500 12px Mukta, system-ui, sans-serif`;
    ctx.textBaseline = "middle";
    // price grid
    const step = niceStep((hi - lo) / 5);
    ctx.strokeStyle = "rgba(38,48,90,.7)"; ctx.fillStyle = C.ink3; ctx.lineWidth = 1;
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
      const y = Math.round(Y(v)) + .5;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR + 6, y); ctx.stroke();
      ctx.fillText(fmt(v, step < 1 ? 2 : step < 10 ? 1 : 0), W - padR + 12, y);
    }
    // overnight band
    const nowX = X(Pn - 1);
    if (gap) {
      ctx.fillStyle = "rgba(14,20,48,.75)";
      ctx.fillRect(nowX, padT, X(Pn - 1 + gap) - nowX, H - padT - padB);
      ctx.save(); ctx.fillStyle = C.ink3; ctx.textAlign = "center";
      ctx.translate((nowX + X(Pn - 1 + gap)) / 2, padT + 46); ctx.rotate(-Math.PI / 2);
      ctx.fillText("overnight", 0, 0); ctx.restore();
    }
    // bands
    const area = (a, b, fill) => {
      ctx.beginPath();
      m.bands.forEach((bd, j) => { const x = fx(j), y = Y(bd[a]); j ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      for (let j = F; j >= 0; j--) ctx.lineTo(fx(j), Y(m.bands[j][b]));
      ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
    };
    const lastJ = Math.max(1, Math.round(F * progress));
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, fx(lastJ) + 1, H); ctx.clip();
    area(0, 4, "rgba(142,151,191,.10)");
    area(1, 3, "rgba(142,151,191,.14)");
    // replay paths, coloured by the side they reached first
    const cls = m.sample_classes || "";
    const paths = m.sample_paths || [];
    const order = ["n", "w", "s", "b"];
    ctx.lineWidth = opts.thin || 1;
    order.forEach(k => {
      ctx.strokeStyle = k === "b" ? "rgba(35,196,154,.30)" : k === "s" ? "rgba(255,90,78,.30)" : "rgba(142,151,191,.30)";
      paths.forEach((p, i) => {
        if ((cls[i] || "n") !== k) return;
        ctx.beginPath();
        for (let j = 0; j <= Math.min(lastJ, p.length - 1); j++) { const x = fx(j), y = Y(p[j]); j ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
        ctx.stroke();
      });
    });
    // median
    ctx.strokeStyle = C.marigold; ctx.lineWidth = 2.2; ctx.beginPath();
    m.bands.forEach((bd, j) => { const x = fx(j), y = Y(bd[2]); j ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.stroke();
    ctx.restore();
    // bracket lines
    const bline = (v, col, label) => {
      const y = Math.round(Y(v)) + .5;
      ctx.save(); ctx.setLineDash([5, 5]); ctx.strokeStyle = col; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(nowX, y); ctx.lineTo(W - padR + 6, y); ctx.stroke(); ctx.restore();
      ctx.fillStyle = col; ctx.font = `700 13px Rajdhani, Mukta, sans-serif`;
      ctx.fillText(label, W - padR + 12, y + (col === C.buy ? -9 : 9));
      ctx.font = `500 12px Mukta, system-ui, sans-serif`;
    };
    bline(br.up, C.buy, "Buy side " + fmt(br.up));
    bline(br.down, C.sell, "Sell side " + fmt(br.down));
    // the past
    if (past.vals.length > 1) {
      ctx.strokeStyle = C.ink; ctx.lineWidth = 1.8; ctx.beginPath();
      past.vals.forEach((v, i) => { const x = X(i), y = Y(v); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      ctx.stroke();
    }
    // now
    ctx.save(); ctx.setLineDash([2, 4]); ctx.strokeStyle = C.marigold; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(nowX + .5, padT); ctx.lineTo(nowX + .5, H - padB); ctx.stroke(); ctx.restore();
    ctx.fillStyle = C.marigold; ctx.beginPath(); ctx.arc(nowX, Y(doc.anchor.price), 4.5, 0, Math.PI * 2); ctx.fill();
    // time axis
    ctx.fillStyle = C.ink3; ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
    const ty = H - 8;
    if (past.times.length) { ctx.textAlign = "left"; ctx.fillText(past.times[0], X(0), ty); ctx.textAlign = "center"; }
    ctx.fillStyle = C.marigold;
    ctx.fillText(doc.mode === "next" ? "close " + dateWords(doc.anchor.date) : "now " + doc.anchor.time.replace(/ [AP]M/, ""), nowX, ty);
    ctx.fillStyle = C.ink3;
    if (gap) ctx.fillText("9:15", X(Pn - 1 + gap), ty);
    const bt = m.band_times;
    const every = Math.max(6, Math.round(F / 5));
    for (let j = every; j < F - 2; j += every) ctx.fillText(bt[j].replace(/ [AP]M/, ""), fx(j), ty);
    ctx.textAlign = "right"; ctx.fillText(bt[F].replace(/ [AP]M/, ""), fx(F), ty);
    ctx.textAlign = "left";
    return { P };
  }
  function niceStep(raw) {
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    const n = raw / p;
    return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * p;
  }
  function paintFan(doc, animate) {
    const cv = $("#fan");
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    const W = cv.clientWidth, H = cv.clientHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    const ctx = cv.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!animate || REDUCED) { drawFan(ctx, W, H, doc, 1); return; }
    const t0 = performance.now(), dur = 950;
    const frame = now => {
      const p = Math.min(1, (now - t0) / dur);
      drawFan(ctx, W, H, doc, 1 - Math.pow(1 - p, 3));
      if (p < 1) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }
  function exportImage(doc) {
    const W = 1600, H = 1000, cv = document.createElement("canvas");
    cv.width = W; cv.height = H;
    const ctx = cv.getContext("2d");
    ctx.fillStyle = C.night; ctx.fillRect(0, 0, W, H);
    const P = doc.potentials, tk = doc.tick;
    ctx.fillStyle = C.ink; ctx.font = "700 64px Rajdhani, sans-serif"; ctx.textBaseline = "alphabetic";
    ctx.fillText(doc.symbol, 56, 96);
    ctx.font = "400 24px Mukta, sans-serif"; ctx.fillStyle = C.ink2;
    ctx.fillText(`${doc.name || ""}  |  ${inr(doc.anchor.price, tk)} at ${doc.anchor.time} IST, ${dateWords(doc.anchor.date)}  |  ${doc.mode === "next" ? "next session" : "rest of today"}`, 56, 136);
    const fig = (x, k, v, col, align) => {
      ctx.textAlign = align; ctx.fillStyle = C.ink2; ctx.font = "500 24px Mukta, sans-serif"; ctx.fillText(k, x, 206);
      ctx.fillStyle = col; ctx.font = "700 96px Rajdhani, sans-serif"; ctx.fillText(v, x, 290);
    };
    fig(56, "Buy potential", pc(P.buy), C.buy, "left");
    fig(W / 2, "Neutral", pc(P.neutral), C.neutral, "center");
    fig(W - 56, "Sell potential", pc(P.sell), C.sell, "right");
    ctx.textAlign = "left";
    const bx = 56, bw = W - 112, by = 318;
    ctx.fillStyle = C.buy; ctx.fillRect(bx, by, bw * P.buy, 16);
    ctx.fillStyle = "rgba(142,151,191,.7)"; ctx.fillRect(bx + bw * P.buy, by, bw * P.neutral, 16);
    ctx.fillStyle = C.sell; ctx.fillRect(bx + bw * (P.buy + P.neutral), by, bw * P.sell, 16);
    ctx.save(); ctx.translate(40, 360);
    drawFan(ctx, W - 80, 520, doc, 1, { padR: 150, thin: 1.2, noClear: true });
    ctx.restore();
    ctx.fillStyle = C.ink; ctx.font = "500 26px Mukta, sans-serif";
    ctx.fillText(doc.verdict, 56, 928);
    ctx.fillStyle = C.ink3; ctx.font = "400 18px Mukta, sans-serif";
    ctx.fillText(`${Number(doc.params.replays).toLocaleString("en-IN")} replays from ${doc.symbol}'s last ${doc.params.pool_sessions} sessions, seed ${doc.params.seed}. A simulation, not a prediction. NSE Time Machine.`, 56, 966);
    cv.toBlob(b => download(`${doc.symbol}-time-machine-${doc.anchor.date}.png`, b), "image/png");
  }

  // ------------------------------------------------------------------ small SVG pictures
  function patternSvg(a, lo, hi, entry, col) {
    const w = 200, h = 74, n = a.centroid.length;
    const X = i => (i / (n - 1)) * w, Y = v => 4 + (1 - (v - lo) / (hi - lo || 1)) * (h - 8);
    const env = a.hi.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).concat(a.lo.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).reverse()).join(" ");
    const cen = a.centroid.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(" ");
    const ey = Y(entry).toFixed(1);
    return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="${esc(a.label)}">
      <line x1="0" x2="${w}" y1="${ey}" y2="${ey}" stroke="${C.rule2}" stroke-dasharray="3 3" vector-effect="non-scaling-stroke"/>
      <polygon points="${env}" fill="${col}" opacity=".18"/>
      <polyline points="${cen}" fill="none" stroke="${col}" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>`;
  }
  function histSvg(doc) {
    const hst = doc.mc.hist, bins = hst.bins, n = bins.length, w = 300, h = 150, base = h - 22;
    const mx = Math.max(...bins) || 1, bw = w / n, entry = doc.anchor.price;
    const binW = (hst.hi - hst.lo) / n;
    let out = `<svg class="hist" viewBox="0 0 ${w} ${h}" role="img" aria-label="Spread of the price at the end">`;
    bins.forEach((c, i) => {
      const mid = hst.lo + (i + .5) * binW, bh = (c / mx) * (base - 8);
      out += `<rect x="${(i * bw + 1).toFixed(1)}" y="${(base - bh).toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${bh.toFixed(1)}" rx="1.5" fill="${mid >= entry ? C.buy : C.sell}" opacity=".75"/>`;
    });
    const xOf = v => Math.max(0, Math.min(w, (v - hst.lo) / (hst.hi - hst.lo) * w));
    const mxp = xOf(doc.mc.median_close);
    out += `<line x1="${mxp}" x2="${mxp}" y1="4" y2="${base}" stroke="${C.marigold}" stroke-width="1.5"/>`;
    out += `<text x="0" y="${h - 4}" fill="${C.ink3}" font-size="11" font-family="Mukta">${fmt(hst.lo)}</text>`;
    out += `<text x="${w}" y="${h - 4}" fill="${C.ink3}" font-size="11" text-anchor="end" font-family="Mukta">${fmt(hst.hi)}</text>`;
    out += `<text x="${Math.min(w - 50, Math.max(50, mxp))}" y="${h - 4}" fill="${C.marigold}" font-size="11" text-anchor="middle" font-family="Mukta">median ${fmt(doc.mc.median_close)}</text>`;
    return out + `</svg>`;
  }
  function swingSvg(sw) {
    const b = sw.bands, n = b.length, w = 300, h = 150;
    let lo = Math.min(...b.map(x => x[0]), sw.bracket.down), hi = Math.max(...b.map(x => x[4]), sw.bracket.up);
    const pad = (hi - lo) * .08; lo -= pad; hi += pad;
    const X = i => 6 + (i / (n - 1)) * (w - 70), Y = v => 6 + (1 - (v - lo) / (hi - lo)) * (h - 30);
    const poly = (a, c) => b.map((x, i) => `${X(i).toFixed(1)},${Y(x[a]).toFixed(1)}`).concat(b.map((x, i) => `${X(i).toFixed(1)},${Y(x[c]).toFixed(1)}`).reverse()).join(" ");
    const med = b.map((x, i) => `${X(i).toFixed(1)},${Y(x[2]).toFixed(1)}`).join(" ");
    const hl = (v, col, t) => `<line x1="${X(0)}" x2="${X(n - 1)}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="${col}" stroke-dasharray="4 4"/><text x="${X(n - 1) + 6}" y="${(Y(v) + 4).toFixed(1)}" fill="${col}" font-size="11" font-family="Mukta">${t}</text>`;
    const days = sw.dates.map((d, i) => i === 0 ? "now" : dateWords(d));
    return `<svg class="swingfan" viewBox="0 0 ${w} ${h}" role="img" aria-label="Next ${sw.days} sessions">
      <polygon points="${poly(0, 4)}" fill="${C.neutral}" opacity=".14"/><polygon points="${poly(1, 3)}" fill="${C.neutral}" opacity=".2"/>
      ${hl(sw.bracket.up, C.buy, fmt(sw.bracket.up, 0))}${hl(sw.bracket.down, C.sell, fmt(sw.bracket.down, 0))}
      <polyline points="${med}" fill="none" stroke="${C.marigold}" stroke-width="2"/>
      ${days.map((d, i) => `<text x="${X(i).toFixed(1)}" y="${h - 4}" fill="${C.ink3}" font-size="10" text-anchor="${i === 0 ? "start" : i === n - 1 ? "end" : "middle"}" font-family="Mukta">${esc(d)}</text>`).join("")}</svg>`;
  }

  // ------------------------------------------------------------------ stock view
  function routeName() { const h = location.hash || "#/"; return h.startsWith("#/stock/") ? "stock" : h.startsWith("#/scan") ? "scan" : "home"; }
  function controlsHtml() {
    const st = (S.meta && S.meta.settings) || {};
    const rep = String(st.replays || 10000);
    const brk = st.bracket || "adaptive";
    const opt = (v, t, cur) => `<option value="${v}" ${String(cur) === String(v) ? "selected" : ""}>${t}</option>`;
    return `<div class="panel controls">
      <button class="btn btn-primary run-big" id="runBtn" type="button">Run the time machine</button>
      <div class="field"><span>What to replay</span>
        <div class="seg" role="group" aria-label="What to replay" id="modeSeg">
          <button type="button" data-v="auto" aria-pressed="true">Auto</button>
          <button type="button" data-v="intraday" aria-pressed="false">Rest of today</button>
          <button type="button" data-v="next" aria-pressed="false">Next session</button>
        </div></div>
      <div class="field"><span>Replays</span>
        <div class="seg" role="group" aria-label="Number of replays" id="repSeg">
          ${["2000", "10000", "50000"].map(v => `<button type="button" data-v="${v}" aria-pressed="${v === rep}">${Number(v).toLocaleString("en-IN")}</button>`).join("")}
        </div></div>
      <label class="field"><span>Bracket for buy and sell</span>
        <select id="bracketSel">
          ${opt("adaptive", "Adaptive: half the expected move", brk)}${opt("orb", "Sized like the opening range", brk)}
          ${opt("pct:0.5", "0.5 % of the price", brk)}${opt("pct:1", "1 % of the price", brk)}${opt("pct:2", "2 % of the price", brk)}
        </select></label>
      <label class="field"><span>Replay until</span>
        <select id="untilSel">
          ${opt("", "3:30 PM, the close", st.until || "")}${opt("15:15", "3:15 PM, intraday square-off", st.until || "")}
          ${opt("15:00", "3:00 PM", st.until || "")}${opt("14:30", "2:30 PM", st.until || "")}${opt("12:00", "12:00 PM", st.until || "")}
        </select></label>
      <label class="field"><span>Start price</span>
        <input id="entryIn" type="number" step="0.05" min="0" inputmode="decimal" placeholder="Last price (automatic)"></label>
      <p class="hint">Paste the live price from TradingView to start the replays from it.</p>
      <details class="adv"><summary>More settings</summary>
        <div class="inner">
          <label class="field"><span>Seed</span><input id="seedIn" type="number" step="1" value="${st.seed != null ? st.seed : 19}"></label>
          <label class="field"><span>Time-of-day window</span><input id="winIn" type="number" min="0" max="10" step="1" value="${st.window != null ? st.window : 2}"></label>
          <label class="field"><span>Past sessions</span><input id="sesIn" type="number" min="20" max="250" step="1" value="${st.sessions || 60}"></label>
          <label class="field"><span>Swing days</span><input id="swIn" type="number" min="1" max="30" step="1" value="${st.swing_days || 5}"></label>
        </div></details>
      <p class="hint">Same seed, same numbers. Press R to run, / to search.</p>
    </div>`;
  }
  function segValue(id) { const b = $(`#${id} button[aria-pressed="true"]`); return b ? b.dataset.v : null; }
  function bindSeg(id) { $$(`#${id} button`).forEach(b => b.addEventListener("click", () => { $$(`#${id} button`).forEach(x => x.setAttribute("aria-pressed", "false")); b.setAttribute("aria-pressed", "true"); })); }

  async function showStock(sym, autorun) {
    destroyChart();
    S.result = null; S.bars5 = null;
    view.innerHTML = `<a class="back" href="#/"><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M9 2L4 7l5 5" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>All Nifty 50</a>
      <div class="stock-head" id="stockHead"><div class="stock-title"><h1>${esc(sym)}</h1><div class="nm skeleton">loading</div></div></div>
      <div class="work">
        <div class="panel chart-panel">
          <div class="chart-tools">
            <div class="seg" role="group" aria-label="Chart timeframe" id="tfSeg">
              ${["5m", "15m", "1d"].map(t => `<button type="button" data-v="${t}" aria-pressed="${S.tf === t}">${t === "1d" ? "Daily" : t === "5m" ? "5 min" : "15 min"}</button>`).join("")}
            </div><span class="spacer"></span><span class="fresh" id="fresh"></span>
          </div>
          <div id="chart"></div>
          <div class="chart-legend" id="chartLegend"></div>
        </div>
        ${controlsHtml()}
      </div>
      <div id="resultArea"><div class="panel empty-state section">Press <b>Run the time machine</b> to replay ${esc(sym)} 10,000 times. You will get its buy, neutral and sell potentials, a picture of the possible futures, and how the opening-range breakout really did over the last 60 sessions.</div></div>`;
    bindSeg("modeSeg"); bindSeg("repSeg");
    $("#runBtn").addEventListener("click", runModel);
    $$("#tfSeg button").forEach(b => b.addEventListener("click", async () => {
      $$("#tfSeg button").forEach(x => x.setAttribute("aria-pressed", "false"));
      b.setAttribute("aria-pressed", "true");
      S.tf = b.dataset.v;
      await loadChart(sym);
      if (S.result) overlayFuture(S.result);
    }));
    makeChart($("#chart"));
    const ok = await loadChart(sym);
    if (ok && autorun) runModel();
    if (istPhase() === "open") S.timers.push(setInterval(() => { if (!S.result) loadChart(sym, true); }, 60000));
  }
  async function loadChart(sym, quiet) {
    try {
      const data = await api(`/api/bars?symbol=${enc(sym)}&tf=${S.tf}`);
      S.bars = data;
      if (data.tf !== "1d") S.bars5 = data.tf === "5m" ? data : S.bars5;
      S.stock = data;
      setBars(data);
      renderHead(data);
      return true;
    } catch (e) {
      if (!quiet) {
        $("#chart").innerHTML = `<div class="empty-state">${esc(e.message)}<div style="margin-top:14px"><button class="btn" id="retry">Try again</button></div></div>`;
        const r = $("#retry"); if (r) r.addEventListener("click", () => { destroyChart(); showStock(sym); });
        const head = $("#stockHead .nm"); if (head) { head.classList.remove("skeleton"); head.textContent = "Could not load prices"; }
      }
      return false;
    }
  }
  function renderHead(d) {
    const sn = d.snapshot;
    const last = d.bars.length ? d.bars[d.bars.length - 1] : null;
    const price = sn ? sn.price : last ? last[4] : null;
    const tvUrl = "https://www.tradingview.com/chart/?symbol=" + enc(d.tv || ("NSE:" + d.symbol));
    $("#stockHead").innerHTML = `
      <div class="stock-title"><h1>${esc(d.symbol)}</h1><div class="nm">${esc(d.name || "")}${d.industry ? ", " + esc(d.industry) : ""}${d.nifty50 === false && !d.is_index ? " (not in the Nifty 50)" : ""}</div></div>
      <div class="stock-px"><div class="px">${d.is_index ? fmt(price) : inr(price, d.tick)}</div><div class="chg ${tone(sn && sn.change_pct)}">${sn && sn.change_pct != null ? signed(sn.change_pct) + " today" : ""}</div></div>
      <div class="right"><a class="btn" href="${tvUrl}" target="_blank" rel="noopener">Open in TradingView</a></div>`;
    const f = $("#fresh");
    if (f && last) {
      const dt = new Date((last[0] + IST) * 1000);
      const hh = dt.getUTCHours(), mm = dt.getUTCMinutes();
      f.textContent = d.tf === "1d" ? `Daily bars from ${d.provider || "cache"}` :
        `Last bar ${(hh % 12) || 12}:${String(mm).padStart(2, "0")} ${hh < 12 ? "AM" : "PM"}, ${dateWords(dt.toISOString().slice(0, 10))}, from ${d.provider || "cache"}`;
    }
    document.title = `${d.symbol} | NSE Time Machine`;
  }

  async function runModel() {
    const btn = $("#runBtn");
    if (!btn || btn.disabled || !S.stock) return;
    const sym = S.stock.symbol;
    const body = {
      symbol: sym, mode: segValue("modeSeg") || "auto", replays: Number(segValue("repSeg") || 10000),
      bracket: $("#bracketSel").value, until: $("#untilSel").value, entry: $("#entryIn").value || null,
      seed: Number($("#seedIn").value || 19), window: Number($("#winIn").value || 2),
      sessions: Number($("#sesIn").value || 60), swing_days: Number($("#swIn").value || 5),
    };
    btn.disabled = true;
    btn.innerHTML = `<span class="spin"></span> Replaying ${Number(body.replays).toLocaleString("en-IN")} futures…`;
    try {
      if (!S.bars5 || S.bars5.symbol !== sym) {
        try { S.bars5 = await api(`/api/bars?symbol=${enc(sym)}&tf=5m&n=2`); } catch (e) { S.bars5 = null; }
      }
      const doc = await api("/api/analyze", body);
      if (!S.stock || S.stock.symbol !== sym) return;
      S.result = doc;
      renderResult(doc);
      overlayFuture(doc);
      paintFan(doc, true);
      $("#resultArea").scrollIntoView({ behavior: REDUCED ? "auto" : "smooth", block: "start" });
    } catch (e) {
      toast(e.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = "Run the time machine again";
    }
  }

  function renderResult(doc) {
    const P = doc.potentials, pr = doc.params, m = doc.mc, a = doc.anchor, tk = doc.tick, br = pr.bracket;
    const until = m.band_times[m.band_times.length - 1];
    const isIdx = doc.is_index;
    const money = v => isIdx ? fmt(v) : inr(v, tk);
    const A = doc.archetypes || [];
    let alo = a.price, ahi = a.price;
    A.forEach(x => { x.centroid.forEach(v => { if (v < alo) alo = v; if (v > ahi) ahi = v; }); });
    const apad = (ahi - alo) * 0.35 || a.price * 0.002; alo -= apad; ahi += apad;
    const cut = (pr.expected_move_pct || 1) * 0.15;
    const acol = x => x.end_pct > cut ? C.buy : x.end_pct < -cut ? C.sell : C.neutral;
    const H = doc.history || {};
    const hrow = (k, x) => x ? `<tr><td>${k}</td><td class="r">${x.triggered}</td><td class="r up">${x.target}</td><td class="r down">${x.stop}</td><td class="r">${x.close}</td><td class="r ${tone(x.avg_R)}">${x.avg_R == null ? "–" : (x.avg_R > 0 ? "+" : "") + x.avg_R.toFixed(2)}</td></tr>` : "";
    const ot = doc.orb_today;
    let orbTxt = "";
    if (ot) {
      if (ot.status === "forming") orbTxt = "Today's 15-minute opening range is still forming.";
      else if (ot.status === "waiting") orbTxt = `Today's range ${money(ot.or_low)} to ${money(ot.or_high)}: no 5-minute close beyond it yet.`;
      else orbTxt = ["buy", "sell"].filter(s => ot[s]).map(s => { const o = ot[s]; return `Today's ${s === "buy" ? "long" : "short"} breakout: entry ${money(o.entry)} at ${o.entry_time}, stop ${money(o.stop)}, target ${money(o.target)}. So far: ${o.actual_so_far === "open" ? "still open" : o.actual_so_far + " hit at " + o.actual_at}.`; }).join("<br>");
    }
    const sw = doc.swing;
    const swHtml = sw && !sw.error ? `${bar3(sw.potentials.buy, sw.potentials.neutral, sw.potentials.sell, "Swing: ")}
        <div class="two" style="margin-top:10px"><div><div class="faint small">Buy side first</div><div class="fig up" style="font:700 26px Rajdhani">${pc(sw.potentials.buy)}</div></div>
        <div style="text-align:right"><div class="faint small">Sell side first</div><div class="fig down" style="font:700 26px Rajdhani">${pc(sw.potentials.sell)}</div></div></div>
        ${swingSvg(sw)}<p class="small muted" style="margin:6px 0 0">${esc(sw.verdict)}</p>` : `<p class="muted small">${esc((sw && sw.error) || "Daily bars were not available.")}</p>`;
    const sessionsWords = `${dateWords(pr.pool_from)} to ${dateWords(pr.pool_to)}`;
    $("#resultArea").innerHTML = `<section class="result">
      <div class="panel meter">
        <div class="meter-figs">
          <div class="fig b"><div class="k">Buy potential</div><div class="v">${pc(P.buy)}</div><div class="sub">up ${money(br.size)} first, to ${money(br.up)}${P.buy_by ? ", usually by " + P.buy_by : ""}</div></div>
          <div class="fig n"><div class="k">Neutral</div><div class="v">${pc(P.neutral)}</div><div class="sub">neither side by ${until}${P.whipsaw > 0.0005 ? ", or one bar hit both" : ""}</div></div>
          <div class="fig s"><div class="k">Sell potential</div><div class="v">${pc(P.sell)}</div><div class="sub">down ${money(br.size)} first, to ${money(br.down)}${P.sell_by ? ", usually by " + P.sell_by : ""}</div></div>
        </div>
        ${bar3(P.buy, P.neutral, P.sell, "")}
        <div class="verdict"><span class="pill ${sigCls(P.signal)}">${sigWord(P.signal)}</span>
          <div><p>${esc(doc.verdict)}</p>${(doc.verdict_notes || []).map(n => `<p class="notes">${esc(n)}</p>`).join("")}</div></div>
        ${a.official_close && Math.abs(a.official_close - a.price) >= (tk || 0.05) && !a.from_live_price ? `<p class="start-note">Replays start from ${money(a.price)}, the last trade of the session. NSE's official close, ${money(a.official_close)}, is an average of the last 30 minutes; type it into Start price to replay from there instead.</p>` : ""}
        <div class="facts">
          <div><div class="k">Price at ${until}, median</div><div class="v">${money(m.median_close)}</div><div class="s">90% of replays between ${money(m.p5_close)} and ${money(m.p95_close)}</div></div>
          <div><div class="k">Ends above ${money(a.price)}</div><div class="v">${pc(P.green)}</div><div class="s">of the replays at ${until}</div></div>
          <div><div class="k">Bracket</div><div class="v">±${money(br.size)}</div><div class="s">${br.pct.toFixed(2)}%, ${esc(br.label)}</div></div>
          <div><div class="k">Built from</div><div class="v">${pr.pool_sessions} sessions</div><div class="s">${sessionsWords}${pr.pool_avg_day_pct != null ? `, avg day ${signed(pr.pool_avg_day_pct)}` : ""}</div></div>
        </div>
      </div>

      <div class="panel futures section">
        <div class="futures-head"><h2>Possible futures</h2>
          <p>${m.sample_paths.length} of the ${Number(pr.replays).toLocaleString("en-IN")} replays, from ${doc.mode === "next" ? "the last close through the next session" : "now to " + until}, coloured by the side they reached first.</p>
          <span class="spacer"></span><button class="btn" type="button" id="pngBtn">Download image</button></div>
        <canvas id="fan" aria-label="Fan chart of the replayed futures"></canvas>
        <div class="fan-legend"><span><i style="background:${C.buy}"></i>reached the buy side first</span><span><i style="background:${C.sell}"></i>reached the sell side first</span>
          <span><i style="background:${C.neutral}"></i>neither</span><span><i style="background:${C.marigold}"></i>median path</span><span><i style="background:${C.ink}"></i>real price</span></div>
        ${A.length ? `<div class="patterns">${A.map(x => `<div class="pattern"><div class="p" style="color:${acol(x)}">${pc(x.prob, 0)}</div><div class="l">${esc(x.label)}</div>
          ${patternSvg(x, alo, ahi, a.price, acol(x))}<div class="m">${signed(x.end_pct)} by ${until}</div></div>`).join("")}</div>` : ""}
      </div>

      <div class="details3">
        <div class="panel card"><h3>Price at ${until}</h3><p class="lede">Where the ${Number(pr.replays).toLocaleString("en-IN")} replays ended. Green bins finish above ${money(a.price)}.</p>${histSvg(doc)}</div>
        <div class="panel card"><h3>Opening-range breakouts</h3><p class="lede">What really happened in the last ${H.long ? H.long.sessions : pr.pool_sessions} sessions when the first 15 minutes' range broke. Stop at the range midpoint, 1R target.</p>
          <table class="mini"><thead><tr><th></th><th class="r">Fired</th><th class="r">Target</th><th class="r">Stop</th><th class="r">Neither</th><th class="r">Avg R</th></tr></thead>
          <tbody>${hrow("Long", H.long)}${hrow("Short", H.short)}</tbody></table>
          ${orbTxt ? `<div class="orb-today">${orbTxt}</div>` : ""}</div>
        <div class="panel card"><h3>Next ${sw && sw.days ? sw.days : 5} sessions</h3><p class="lede">The same replays on daily bars${sw && sw.bracket ? `, bracket ±${sw.bracket.pct.toFixed(2)}%` : ""}.</p>${swHtml}</div>
      </div>

      <div class="panel bt" id="btArea"><div class="section-head" style="margin:0"><h3>How honest are these odds?</h3>
        <span class="faint small">Replays each of the last 40 sessions using only the sessions before it, then checks what happened.</span>
        <span class="spacer"></span><button class="btn" type="button" id="btBtn">Check the last 40 sessions</button></div><div id="btOut"></div></div>

      <details class="report"><summary>Text report, as the skill prints it</summary><pre>${esc((doc.text_report || []).join("\n"))}</pre></details>
      <div class="row-actions">
        <button class="btn" type="button" id="copyBtn">Copy the report</button>
        <button class="btn" type="button" id="jsonBtn">Download the data (JSON)</button>
        <span class="faint small" style="align-self:center">${pr.engine === "fast" ? "Fast engine" : "Exact engine"}, ${pr.sim_ms} ms of replays, data ${doc.timing ? doc.timing.data_ms : "?"} ms. Seed ${pr.seed}.</span>
      </div>
    </section>`;
    $("#pngBtn").addEventListener("click", () => exportImage(doc));
    $("#jsonBtn").addEventListener("click", () => download(`${doc.symbol}-time-machine-${doc.anchor.date}.json`, new Blob([JSON.stringify(doc, null, 1)], { type: "application/json" })));
    $("#copyBtn").addEventListener("click", async () => {
      try { await navigator.clipboard.writeText((doc.text_report || []).join("\n")); toast("Report copied"); } catch (e) { toast("Copy is blocked here: open the text report and select it", true); }
    });
    $("#btBtn").addEventListener("click", () => runBacktest(doc));
  }

  async function runBacktest(doc) {
    const b = $("#btBtn");
    b.disabled = true; b.innerHTML = `<span class="spin light"></span> Checking…`;
    try {
      const bt = await api("/api/backtest", { symbol: doc.symbol, tests: 40, sessions: doc.params.pool_sessions, seed: doc.params.seed, bracket: doc.params.bracket.spec });
      const row = (k, col) => `<div><div class="k">${k === "neutral" ? "Neutral" : k === "buy" ? "Buy side first" : "Sell side first"}</div>
        <div class="bt-bars"><div style="width:${100 * bt.predicted[k]}%;background:${col};opacity:.45" title="predicted"></div><div style="width:${100 * bt.actual[k]}%;background:${col}" title="what happened"></div></div>
        <div class="small muted">predicted ${pc(bt.predicted[k])}, happened ${pc(bt.actual[k])}</div></div>`;
      $("#btOut").innerHTML = `<div class="bt-grid">${row("buy", C.buy)}${row("neutral", C.neutral)}${row("sell", C.sell)}</div>
        <p style="margin:0">${esc(bt.line)}</p><p class="small faint" style="margin:6px 0 0">${esc(bt.note)} Lighter bar: the odds given before the session. Solid bar: what happened.</p>`;
      b.textContent = "Check again";
    } catch (e) { toast(e.message, true); b.textContent = "Check the last 40 sessions"; }
    finally { b.disabled = false; }
  }

  // ------------------------------------------------------------------ scan view
  function scanRowHtml(r, i) {
    if (r.error) return `<tr class="err"><td>${i + 1}</td><td><span class="sym">${esc(r.symbol)}</span></td><td colspan="10">${esc(r.error)}</td></tr>`;
    const sw = r.swing && r.swing.potentials;
    const oh = r.orb_hist || {};
    const ar = x => x && x.avg_R != null ? `<span class="${tone(x.avg_R)}">${(x.avg_R > 0 ? "+" : "") + x.avg_R.toFixed(2)}</span>` : "–";
    return `<tr data-sym="${esc(r.symbol)}" tabindex="0">
      <td class="faint">${i + 1}</td>
      <td><div class="sym">${esc(r.symbol)}</div><div class="nm">${esc(r.name || "")}</div></td>
      <td class="r">${inr(r.price, r.tick)}</td>
      <td class="r ${tone(r.change_pct)}">${signed(r.change_pct)}</td>
      <td>${bar3(r.buy, r.neutral, r.sell, r.symbol + ": ")}</td>
      <td class="r up">${pc(r.buy)}</td><td class="r flat">${pc(r.neutral)}</td><td class="r down">${pc(r.sell)}</td>
      <td><span class="sig" style="color:${sigCls(r.signal) === "buy" ? C.buy : sigCls(r.signal) === "sell" ? C.sell : C.neutral}">${sigWord(r.signal)}</span></td>
      <td class="r">${sw ? `<span class="up">${pc(sw.buy, 0)}</span> / <span class="down">${pc(sw.sell, 0)}</span>` : "–"}</td>
      <td class="r">${ar(oh.long)} / ${ar(oh.short)}</td></tr>`;
  }
  function scanSortKey(r) {
    const k = S.scanSort;
    if (r.error) return -1e9;
    if (k === "symbol") return r.symbol;
    if (k === "swing") return r.swing ? r.swing.potentials.buy - r.swing.potentials.sell : -9;
    return r[k] == null ? -9 : r[k];
  }
  function renderScanTable(rows) {
    let list = rows.slice();
    if (S.scanFilter === "buy") list = list.filter(r => !r.error && /BUY/.test(r.signal));
    else if (S.scanFilter === "sell") list = list.filter(r => !r.error && /SELL/.test(r.signal));
    else if (S.scanFilter === "flip") list = list.filter(r => !r.error && r.signal === "NEUTRAL");
    list.sort((a, b) => {
      const x = scanSortKey(a), y = scanSortKey(b);
      if (typeof x === "string") return S.scanDir * (x < y ? -1 : x > y ? 1 : 0);
      return S.scanDir * (x - y);
    });
    const th = (k, t, r) => `<th data-k="${k}" class="${r ? "r" : ""}" ${S.scanSort === k ? `aria-sort="${S.scanDir < 0 ? "descending" : "ascending"}"` : ""}>${t}</th>`;
    const ok = rows.filter(r => !r.error);
    const n = s => ok.filter(r => r.signal === s).length;
    $("#scanCounts").innerHTML = ok.length ? [["STRONG BUY", C.buy], ["LEAN BUY", C.buy], ["NEUTRAL", C.neutral], ["LEAN SELL", C.sell], ["STRONG SELL", C.sell]]
      .map(([s, c]) => `<div class="count"><div class="v" style="color:${c}">${n(s)}</div><div class="k">${sigWord(s)}</div></div>`).join("") : "";
    $("#scanTable").innerHTML = `<table class="scan"><thead><tr><th>#</th>${th("symbol", "Stock")}${th("price", "Last", 1)}${th("change_pct", "Today", 1)}
      <th>Buy, neutral, sell</th>${th("buy", "Buy", 1)}${th("neutral", "Neutral", 1)}${th("sell", "Sell", 1)}${th("lean", "Reading")}${th("swing", "Next 5 days", 1)}<th class="r">ORB avg R, long / short</th></tr></thead>
      <tbody>${list.map(scanRowHtml).join("")}</tbody></table>`;
    $$("#scanTable th[data-k]").forEach(h => h.addEventListener("click", () => {
      const k = h.dataset.k;
      if (S.scanSort === k) S.scanDir *= -1; else { S.scanSort = k; S.scanDir = k === "symbol" ? 1 : -1; }
      renderScanTable(rows);
    }));
    $$("#scanTable tbody tr[data-sym]").forEach(tr => {
      const go = () => { location.hash = "#/stock/" + enc(tr.dataset.sym) + "?run=1"; };
      tr.addEventListener("click", go);
      tr.addEventListener("keydown", e => { if (e.key === "Enter") go(); });
    });
  }
  async function showScan(start) {
    destroyChart();
    document.title = "All Nifty 50 | NSE Time Machine";
    view.innerHTML = `<a class="back" href="#/"><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M9 2L4 7l5 5" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>Home</a>
      <div class="scan-head"><div><h1 style="font-size:var(--step-4)">All Nifty 50, ranked</h1><p id="scanSub">Buy and sell potential for every stock, 10,000 replays each.</p></div>
        <span class="spacer"></span>
        <div class="sortbar" role="group" aria-label="Filter">
          ${[["all", "All"], ["buy", "Buy tilt"], ["sell", "Sell tilt"], ["flip", "Coin flips"]].map(([k, t]) => `<button class="chip" data-f="${k}" aria-pressed="${S.scanFilter === k}">${t}</button>`).join("")}
        </div>
        <button class="btn" type="button" id="csvBtn">Download CSV</button>
        <button class="btn btn-primary" type="button" id="scanBtn">Run all Nifty 50</button></div>
      <div class="panel progress" id="progress" hidden><div id="progText">Starting…</div><div class="track"><div class="fill" id="progFill"></div></div></div>
      <div class="counts" id="scanCounts"></div>
      <div class="table-wrap" id="scanTable"></div>`;
    $("#scanBtn").addEventListener("click", startScan);
    $("#csvBtn").addEventListener("click", exportCsv);
    $$("[data-f]").forEach(b => b.addEventListener("click", () => { S.scanFilter = b.dataset.f; $$("[data-f]").forEach(x => x.setAttribute("aria-pressed", String(x === b))); if (S.scan) renderScanTable(S.scan.rows); }));
    if (!S.scan) { try { S.scan = await api("/api/scan/latest"); } catch (e) { S.scan = null; } }
    if (S.scan && S.scan.rows && S.scan.rows.length) { renderScanSub(S.scan.meta); renderScanTable(S.scan.rows); }
    else $("#scanTable").innerHTML = `<div class="panel empty-state">No ranking yet. Run all Nifty 50 to replay every stock 10,000 times; the first run downloads about 5 months of 5-minute bars and takes under a minute, later runs take seconds.</div>`;
    if (start) startScan();
  }
  function renderScanSub(meta) {
    if (!meta) return;
    $("#scanSub").textContent = `${meta.horizon === "next session" ? "Next session" : "Rest of today"}, ${Number(meta.replays).toLocaleString("en-IN")} replays each from the last ${meta.sessions} sessions, seed ${meta.seed}. Run at ${meta.at} in ${meta.seconds} s.`;
  }
  async function startScan() {
    const b = $("#scanBtn");
    if (!b || b.disabled) return;
    b.disabled = true; b.innerHTML = `<span class="spin"></span> Running…`;
    const prog = $("#progress"); prog.hidden = false;
    const st = (S.meta && S.meta.settings) || {};
    let rows = [];
    try {
      const { job } = await api("/api/scan", { replays: st.replays || 10000, sessions: st.sessions || 60, bracket: st.bracket || "adaptive", seed: st.seed != null ? st.seed : 19, swing_days: st.swing_days || 5 });
      let since = 0;
      for (;;) {
        await new Promise(r => setTimeout(r, 450));
        const j = await api(`/api/job?id=${job}&since=${since}`);
        if (j.state === "running") {
          rows = rows.concat(j.rows); since = rows.length;
          const frac = j.total ? j.done / j.total : 0;
          const stageFrac = j.stage === "data" ? frac * 0.5 : 0.5 + frac * 0.5;
          $("#progFill").style.width = (100 * stageFrac).toFixed(1) + "%";
          $("#progText").textContent = j.stage === "data" ? `Fetching 5-minute bars: ${j.done} of ${j.total}${j.current ? " (" + j.current + ")" : ""}` : `Replaying: ${j.done} of ${j.total}${j.current ? " (" + j.current + ")" : ""}`;
          if (rows.length) renderScanTable(rows);
          continue;
        }
        if (j.state === "error") throw new Error(j.error || "The scan stopped.");
        S.scan = { meta: j.meta, rows: j.rows };
        renderScanSub(j.meta);
        renderScanTable(j.rows);
        $("#progFill").style.width = "100%";
        $("#progText").textContent = `Done: ${j.meta.count} stocks in ${j.meta.seconds} s${j.meta.errors ? `, ${j.meta.errors} could not be loaded` : ""}.`;
        toast(`Ranked ${j.meta.count} stocks in ${j.meta.seconds} s`);
        break;
      }
    } catch (e) {
      toast(e.message, true);
      $("#progText").textContent = e.message;
    } finally {
      b.disabled = false; b.textContent = "Run all Nifty 50 again";
      setTimeout(() => { const p = $("#progress"); if (p) p.hidden = true; }, 4000);
    }
  }
  function exportCsv() {
    if (!S.scan || !S.scan.rows) { toast("Run all Nifty 50 first", true); return; }
    const head = ["symbol", "name", "price", "change_pct", "buy", "neutral", "sell", "signal", "verdict", "median_close", "p5_close", "p95_close", "swing_buy", "swing_sell"];
    const q = v => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;
    const lines = [head.join(",")].concat(S.scan.rows.filter(r => !r.error).map(r => [r.symbol, r.name, r.price, r.change_pct, r.buy, r.neutral, r.sell, r.signal, r.verdict, r.median_close, r.p5_close, r.p95_close,
      r.swing ? r.swing.potentials.buy : "", r.swing ? r.swing.potentials.sell : ""].map(q).join(",")));
    download(`nifty50-time-machine-${(S.scan.meta && S.scan.meta.at || "").slice(0, 10)}.csv`, new Blob([lines.join("\n")], { type: "text/csv" }));
  }

  // ------------------------------------------------------------------ settings
  const dlg = $("#settings");
  $("#settingsBtn").addEventListener("click", async () => {
    try { await loadMeta(); } catch (e) { /* keep the old */ }
    const s = (S.meta && S.meta.settings) || {};
    const f = $("#settingsForm");
    ["replays", "sessions", "bracket", "seed", "provider", "swing_days"].forEach(k => { if (f.elements[k] && s[k] != null) f.elements[k].value = String(s[k]); });
    $("#uniInfo").textContent = S.meta ? `Nifty 50 list as of ${S.meta.universe_as_of}. Data and results are kept in ${S.meta.user_data}. Engine: ${S.meta.numpy ? "fast (NumPy)" : "exact (install NumPy for about 20 times the speed)"}.` : "";
    dlg.showModal();
  });
  $("#settingsForm").addEventListener("submit", async e => {
    const f = e.target;
    const body = {};
    ["replays", "sessions", "seed", "swing_days"].forEach(k => body[k] = Number(f.elements[k].value));
    ["bracket", "provider"].forEach(k => body[k] = f.elements[k].value);
    try { const s = await api("/api/settings", body); if (S.meta) S.meta.settings = s; toast("Settings saved"); } catch (err) { toast(err.message, true); }
  });
  $("#refreshUni").addEventListener("click", async () => {
    const b = $("#refreshUni"); b.disabled = true; b.textContent = "Updating…";
    try { const r = await api("/api/refresh_universe", {}); toast(`Nifty 50 list updated: ${r.count} stocks as of ${r.as_of}`); S.uni = null; }
    catch (e) { toast(e.message, true); }
    finally { b.disabled = false; b.textContent = "Update the Nifty 50 list from NSE"; }
  });
  $("#runAll").addEventListener("click", () => { location.hash = "#/scan?run=1"; });

  // ------------------------------------------------------------------ router
  let lastFanW = 0;
  window.addEventListener("resize", () => {
    const cv = $("#fan");
    if (S.result && cv && Math.abs(cv.clientWidth - lastFanW) > 4) { lastFanW = cv.clientWidth; paintFan(S.result, false); }
  });
  function route() {
    closeResults();
    const h = location.hash || "#/";
    if (h.startsWith("#/stock/")) {
      const [path, qs] = h.slice(8).split("?");
      showStock(decodeURIComponent(path), /(^|&)run=1/.test(qs || ""));
    } else if (h.startsWith("#/scan")) {
      showScan(/run=1/.test(h));
      if (/run=1/.test(h)) history.replaceState(null, "", "#/scan");
    } else {
      document.title = "NSE Time Machine";
      showHome();
    }
    window.scrollTo(0, 0);
  }
  window.addEventListener("hashchange", route);
  if (location.protocol === "file:") {
    view.innerHTML = `<div class="panel empty-state section"><h2 style="margin-bottom:10px">Start the app first</h2>
      <p>This page needs the small NSE Predictor server that runs on your Mac. Double-click <b>NSE Predictor.app</b>
      (or <b>Start NSE Predictor.command</b>) in your TRADO folder; your browser then opens
      <a href="http://127.0.0.1:8765/">http://127.0.0.1:8765</a> by itself.</p></div>`;
    return;
  }
  setInterval(() => { fetch("/api/ping").catch(() => {}); }, 20000);
  tickClock();
  setInterval(tickClock, 15000);
  loadMeta().catch(() => {});
  route();
})();
