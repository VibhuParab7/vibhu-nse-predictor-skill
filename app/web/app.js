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
              scanDir: -1, scanFilter: "all", warmJob: null, strat: null, btf: null, btFilled: new Set(), bt: null,
              btChart: null, btBusy: false, listJob: null };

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
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const rs = x => x == null || isNaN(x) ? "–" : "₹" + Math.round(Number(x)).toLocaleString("en-IN");
  const money = x => x == null || isNaN(x) ? "–" : (x > 0 ? "+" : x < 0 ? "−" : "") + "₹" + Math.abs(Math.round(Number(x))).toLocaleString("en-IN");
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
      ${sparkSvg(sn && sn.spark, col, 160, 28, sn && sn.prev_close)}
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
  // the strategy's reading of a stock: the share of replays that reached its side first
  const shareOf = (r, pick) => pick === "buy" ? 0.5 + r.lean : 0.5 - r.lean;
  const stratName = d => d && d.is_default === false ? "Your strategy" : "Contrarian 8";
  function stratCardHtml(d) {
    const name = stratName(d);
    if (!d) return `<div class="sum-head"><h3>Contrarian 8</h3></div><p class="sum-lede">Loading…</p>`;
    const s = d.settings, L = d.list, v = d.view || { holdings: [] };
    if (!L) return `<div class="sum-head"><h3>${name}</h3></div>
      <p class="sum-lede">Each evening the time machine ranks all 50 stocks. The strategy buys the ${s.slots} that lean ${s.pick === "buy" ? "buy" : "sell"} the most and sells them at +${s.target} × ATR or at a review every ${s.days} sessions.</p>
      <div class="sum-actions"><a class="btn btn-primary" href="#/strategy">Make today's list</a><a class="btn btn-ghost" href="#/backtest">Backtest it</a></div>`;
    const held = new Set(v.holdings.map(h => h.symbol));
    const buys = L.rows.filter(r => r.action === "buy");
    const toSell = v.holdings.filter(h => h.tone === "sell").length;
    const word = s.pick === "buy" ? "buy first" : "sell first";
    return `<div class="sum-head"><h3>${name}</h3><span class="faint small">after the close of ${dateWords(L.as_of)}</span></div>
      <p class="sum-lede">Buy list for the open on ${dateWords(L.buy_on)}${L.buy_on === istNow().toISOString().slice(0, 10) ? " (today)" : ""}, ${rs(L.slot)} each:</p>
      <div class="symchips">${buys.map(r => `<a class="symchip ${held.has(r.symbol) ? "held" : ""}" href="#/stock/${enc(r.symbol)}" title="${esc(r.name)}: ${word} in ${pc(shareOf(r, s.pick), 0)} of the replays">${esc(r.symbol)}<small class="${s.pick === "buy" ? "up" : "down"}">${pc(shareOf(r, s.pick), 0)}</small></a>`).join("") || `<span class="muted small">No stock leans ${s.pick === "buy" ? "buy" : "sell"} today.</span>`}</div>
      <p class="small muted" style="margin:0">${v.holdings.length ? `You hold ${v.holdings.length} of ${s.slots}${toSell ? `, <b class="down">${toSell} to sell</b>` : ""}${v.next_review ? `. Next review after the close on ${dateWords(v.next_review)}.` : "."}` : `Sell at +${s.target} × ATR, or at a review every ${s.days} sessions when a stock leaves the top ${2 * s.slots}.`}</p>
      <div class="sum-actions"><a class="btn" href="#/strategy">Open the strategy</a><a class="btn btn-ghost" href="#/backtest">Backtest it</a></div>`;
  }
  function rankCardHtml(rows, meta) {
    if (meta && rows.length) {
      const n = k => rows.filter(r => r.signal === k).length;
      const nb = n("STRONG BUY") + n("LEAN BUY"), ns = n("STRONG SELL") + n("LEAN SELL"), nn = rows.length - nb - ns;
      const top = rows.slice().sort((a, b) => b.lean - a.lean).slice(0, 3);
      const bot = rows.slice().sort((a, b) => a.lean - b.lean).slice(0, 3);
      const li = (r, side) => `<a href="#/stock/${enc(r.symbol)}?run=1"><span class="s">${esc(r.symbol)}</span><span class="v ${side === "buy" ? "up" : "down"}">${pc(side === "buy" ? r.buy : r.sell, 0)}</span></a>`;
      return `<div class="sum-head"><h3>Time machine ranking</h3><span class="faint small">${esc(meta.horizon)}, ${esc(meta.at)}</span></div>
        <div><div class="countbar" role="img" aria-label="${nb} lean buy, ${nn} coin flips, ${ns} lean sell">
          <i style="flex:${nb};background:${C.buy}"></i><i style="flex:${nn};background:${C.neutral};opacity:.7"></i><i style="flex:${ns};background:${C.sell}"></i></div>
        <div class="countlbl" style="margin-top:8px"><span class="up">${nb} lean buy</span><span class="flat">${nn} coin flips</span><span class="down">${ns} lean sell</span></div></div>
        <div class="mini2"><div><div class="k">Buy side first</div>${top.map(r => li(r, "buy")).join("")}</div><div><div class="k">Sell side first</div>${bot.map(r => li(r, "sell")).join("")}</div></div>
        <div class="sum-actions"><a class="btn" href="#/scan">See all 50</a><button class="btn btn-primary" type="button" data-action="scan">Run all Nifty 50 again</button></div>`;
    }
    const withSnap = S.uni.stocks.filter(s => s.snapshot && s.snapshot.change_pct != null);
    const g = withSnap.slice().sort((a, b) => b.snapshot.change_pct - a.snapshot.change_pct).slice(0, 3);
    const l = withSnap.slice().sort((a, b) => a.snapshot.change_pct - b.snapshot.change_pct).slice(0, 3);
    const li = x => `<a href="#/stock/${enc(x.symbol)}"><span class="s">${esc(x.symbol)}</span><span class="v ${tone(x.snapshot.change_pct)}">${signed(x.snapshot.change_pct, 1)}</span></a>`;
    return `<div class="sum-head"><h3>Time machine ranking</h3></div>
      <p class="sum-lede">Replay every stock's next session 10,000 times and rank all 50 by buy and sell potential.</p>
      ${withSnap.length ? `<div class="mini2"><div><div class="k">Top gainers today</div>${g.map(li).join("")}</div><div><div class="k">Top losers today</div>${l.map(li).join("")}</div></div>` : ""}
      <div class="sum-actions"><button class="btn btn-primary" type="button" data-action="scan">Run all Nifty 50</button></div>`;
  }
  function renderHome() {
    const U = S.uni;
    const ix = U.index, sn = ix.snapshot;
    const rows = S.scan && S.scan.rows ? S.scan.rows.filter(r => !r.error) : [];
    view.innerHTML = `
      <section class="panel strip" aria-label="Nifty 50 index">
        <span class="label">Nifty 50</span>
        <span class="px fig">${sn ? fmt(sn.price) : "–"}</span>
        <span class="chg ${tone(sn && sn.change_pct)}">${sn ? signed(sn.change_pct) + " today" : "waiting for prices"}</span>
        ${sparkSvg(sn && sn.spark, sn && sn.change_pct < 0 ? C.sell : C.buy, 400, 40, sn && sn.prev_close)}
        <span class="acts"><a class="btn btn-sm" href="#/stock/NIFTY">Chart</a><a class="btn btn-sm btn-ghost" href="#/stock/NIFTY?run=1">Replay the index</a></span>
      </section>
      <section class="section cards2">
        <article class="panel summary" id="stratCard">${stratCardHtml(S.strat)}</article>
        <article class="panel summary">${rankCardHtml(rows, U.scan_meta)}</article>
      </section>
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
  async function loadStrat() {
    try { S.strat = await api("/api/strategy"); } catch (e) { /* the card stays as it is */ }
    return S.strat;
  }
  async function showHome() {
    destroyChart();
    view.innerHTML = `<div class="empty-state"><div class="spin light" style="margin:0 auto 12px"></div>Loading the Nifty 50…</div>`;
    try {
      await loadUniverse();
      if (!S.scan) { try { S.scan = await api("/api/scan/latest"); } catch (e) { S.scan = null; } }
      if (routeName() !== "home") return;
      renderHome();
    } catch (e) {
      if (routeName() === "home") view.innerHTML = `<div class="empty-state">${esc(e.message)}</div>`;
      return;
    }
    loadStrat().then(d => { const el = $("#stratCard"); if (el && d) el.innerHTML = stratCardHtml(d); });
    const refresh = () => warmup(async () => {
      if (routeName() !== "home") return;
      await loadUniverse();
      if (routeName() === "home") renderHome();
    });
    refresh();
    if (istPhase() === "open") S.timers.push(setInterval(refresh, 60000));
  }

  // ------------------------------------------------------------------ chart
  function destroyChart() {
    clearTimers();
    if (S.btChart) { try { S.btChart.remove(); } catch (e) { /* gone */ } S.btChart = null; }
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
  function routeName() {
    const h = location.hash || "#/";
    return h.startsWith("#/stock/") ? "stock" : h.startsWith("#/scan") ? "scan" : h.startsWith("#/strategy") ? "strategy" : h.startsWith("#/backtest") ? "backtest" : "home";
  }
  function markNav() {
    const r = routeName();
    $$(".tabs a").forEach(a => { if (a.dataset.route === r) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
  }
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
      <label class="field"><span>Start price</span>
        <input id="entryIn" type="number" step="0.05" min="0" inputmode="decimal" placeholder="Last price (automatic)"></label>
      <details class="adv"><summary>More settings</summary>
        <div class="inner">
          <label class="field" style="grid-column:1/-1"><span>Bracket for buy and sell</span>
            <select id="bracketSel">
              ${opt("adaptive", "Adaptive: half the expected move", brk)}${opt("orb", "Sized like the opening range", brk)}
              ${opt("pct:0.5", "0.5 % of the price", brk)}${opt("pct:1", "1 % of the price", brk)}${opt("pct:2", "2 % of the price", brk)}
            </select></label>
          <label class="field" style="grid-column:1/-1"><span>Replay until</span>
            <select id="untilSel">
              ${opt("", "3:30 PM, the close", st.until || "")}${opt("15:15", "3:15 PM, intraday square-off", st.until || "")}
              ${opt("15:00", "3:00 PM", st.until || "")}${opt("14:30", "2:30 PM", st.until || "")}${opt("12:00", "12:00 PM", st.until || "")}
            </select></label>
          <label class="field"><span>Seed</span><input id="seedIn" type="number" step="1" value="${st.seed != null ? st.seed : 19}"></label>
          <label class="field"><span>Time-of-day window</span><input id="winIn" type="number" min="0" max="10" step="1" value="${st.window != null ? st.window : 2}"></label>
          <label class="field"><span>Past sessions</span><input id="sesIn" type="number" min="20" max="250" step="1" value="${st.sessions || 60}"></label>
          <label class="field"><span>Swing days</span><input id="swIn" type="number" min="1" max="30" step="1" value="${st.swing_days || 5}"></label>
        </div></details>
      <p class="hint">Paste the live price from TradingView into Start price to replay from it. Same seed, same numbers. Press R to run, / to search.</p>
    </div>`;
  }
  function segValue(id) { const b = $(`#${id} button[aria-pressed="true"]`); return b ? b.dataset.v : null; }
  function bindSeg(id) { $$(`#${id} button`).forEach(b => b.addEventListener("click", () => { $$(`#${id} button`).forEach(x => x.setAttribute("aria-pressed", "false")); b.setAttribute("aria-pressed", "true"); })); }

  async function showStock(sym, autorun) {
    destroyChart();
    S.result = null; S.bars5 = null;
    view.innerHTML = `<a class="back" href="#/" id="backLink"><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M9 2L4 7l5 5" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>Back</a>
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
    $("#backLink").addEventListener("click", e => { if (S.prevHash && S.prevHash !== location.hash) { e.preventDefault(); history.back(); } });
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
      if (routeName() !== "stock" || !S.chart || !$("#chart")) return false;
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
      <div class="right"><span id="c8badge"></span><a class="btn" href="${tvUrl}" target="_blank" rel="noopener">Open in TradingView</a></div>`;
    fillBadge(d.symbol);
    const f = $("#fresh");
    if (f && last) {
      const dt = new Date((last[0] + IST) * 1000);
      const hh = dt.getUTCHours(), mm = dt.getUTCMinutes();
      f.textContent = d.tf === "1d" ? `Daily bars from ${d.provider || "cache"}` :
        `Last bar ${(hh % 12) || 12}:${String(mm).padStart(2, "0")} ${hh < 12 ? "AM" : "PM"}, ${dateWords(dt.toISOString().slice(0, 10))}, from ${d.provider || "cache"}`;
    }
    document.title = `${d.symbol} | NSE Time Machine`;
  }

  async function fillBadge(sym) {
    if (!S.strat) await loadStrat();
    const d = S.strat, el = $("#c8badge");
    if (!d || !d.list || !el) return;
    const r = d.list.rows.find(x => x.symbol === sym);
    if (!r || r.rank > 2 * d.settings.slots) return;
    el.innerHTML = `<a class="badge ${r.action === "buy" ? "buy" : ""}" href="#/strategy" title="In the strategy's list after the close of ${dateWords(d.list.as_of)}">${esc(stratName(d))} <b>#${r.rank}</b> ${r.action === "buy" ? "buy list" : "keep list"}</a>`;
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

      <div class="panel tabs-panel" id="moreTabs">
        <div class="tabbar" role="tablist" aria-label="More from this run">
          <button role="tab" type="button" aria-selected="true" data-tab="close">Price at ${until}</button>
          <button role="tab" type="button" aria-selected="false" data-tab="orb">Opening-range breakouts</button>
          <button role="tab" type="button" aria-selected="false" data-tab="swing">Next ${sw && sw.days ? sw.days : 5} sessions</button>
          <button role="tab" type="button" aria-selected="false" data-tab="check">Accuracy check</button>
          <button role="tab" type="button" aria-selected="false" data-tab="report">Report and data</button>
        </div>
        <div class="tabpane" role="tabpanel" data-pane="close">
          <p class="lede">Where the ${Number(pr.replays).toLocaleString("en-IN")} replays ended. Green bins finish above ${money(a.price)}.</p>
          <div style="max-width:620px">${histSvg(doc)}</div></div>
        <div class="tabpane" role="tabpanel" data-pane="orb" hidden>
          <p class="lede">What really happened in the last ${H.long ? H.long.sessions : pr.pool_sessions} sessions when the first 15 minutes' range broke. Stop at the range midpoint, 1R target.</p>
          <div style="max-width:620px"><table class="mini"><thead><tr><th></th><th class="r">Fired</th><th class="r">Target</th><th class="r">Stop</th><th class="r">Neither</th><th class="r">Avg R</th></tr></thead>
          <tbody>${hrow("Long", H.long)}${hrow("Short", H.short)}</tbody></table>
          ${orbTxt ? `<div class="orb-today">${orbTxt}</div>` : ""}</div></div>
        <div class="tabpane" role="tabpanel" data-pane="swing" hidden>
          <p class="lede">The same replays on daily bars${sw && sw.bracket ? `, bracket ±${sw.bracket.pct.toFixed(2)}%` : ""}.</p>
          <div style="max-width:620px">${swHtml}</div></div>
        <div class="tabpane" role="tabpanel" data-pane="check" hidden id="btArea">
          <p class="lede">Replays each of the last 40 sessions using only the sessions before it, then checks what happened.</p>
          <button class="btn" type="button" id="btBtn">Check the last 40 sessions</button><div id="btOut"></div></div>
        <div class="tabpane report" role="tabpanel" data-pane="report" hidden>
          <pre>${esc((doc.text_report || []).join("\n"))}</pre>
          <div class="row-actions">
            <button class="btn" type="button" id="copyBtn">Copy the report</button>
            <button class="btn" type="button" id="jsonBtn">Download the data (JSON)</button>
            <span class="faint small" style="align-self:center">${pr.engine === "fast" ? "Fast engine" : "Exact engine"}, ${pr.sim_ms} ms of replays, data ${doc.timing ? doc.timing.data_ms : "?"} ms. Seed ${pr.seed}.</span>
          </div></div>
      </div>
    </section>`;
    $("#pngBtn").addEventListener("click", () => exportImage(doc));
    $("#jsonBtn").addEventListener("click", () => download(`${doc.symbol}-time-machine-${doc.anchor.date}.json`, new Blob([JSON.stringify(doc, null, 1)], { type: "application/json" })));
    $("#copyBtn").addEventListener("click", async () => {
      try { await navigator.clipboard.writeText((doc.text_report || []).join("\n")); toast("Report copied"); } catch (e) { toast("Copy is blocked here: open the text report and select it", true); }
    });
    $("#btBtn").addEventListener("click", () => runBacktest(doc));
    bindTabs($("#moreTabs"));
  }
  function bindTabs(root) {
    if (!root) return;
    const btns = $$('[role="tab"]', root);
    const pick = b => {
      btns.forEach(x => { x.setAttribute("aria-selected", String(x === b)); x.tabIndex = x === b ? 0 : -1; });
      $$(".tabpane", root).forEach(p => { p.hidden = p.dataset.pane !== b.dataset.tab; });
    };
    btns.forEach((b, i) => {
      b.tabIndex = b.getAttribute("aria-selected") === "true" ? 0 : -1;
      b.addEventListener("click", () => pick(b));
      b.addEventListener("keydown", e => {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        e.preventDefault();
        const n = btns[(i + (e.key === "ArrowRight" ? 1 : btns.length - 1)) % btns.length];
        pick(n); n.focus();
      });
    });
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
    view.innerHTML = `<div class="scan-head"><div><h1 style="font-size:var(--step-4)">All Nifty 50, ranked</h1><p id="scanSub">Buy and sell potential for every stock, 10,000 replays each.</p></div>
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
    if (routeName() !== "scan") return;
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

  // ------------------------------------------------------------------ dialogs
  const dlgF = $("#formDlg");
  function openForm(title, html, onSave, after) {
    $("#formTitle").textContent = title;
    const f = $("#formBody");
    f.innerHTML = html;
    f.onsubmit = async e => {
      e.preventDefault();
      const btn = e.submitter, v = btn ? btn.value : "save";
      if (v === "cancel") { dlgF.close(); return; }
      if (v === "save" && !f.reportValidity()) return;
      if (btn) btn.disabled = true;
      try { await onSave(f, v); dlgF.close(); } catch (err) { toast(err.message, true); } finally { if (btn) btn.disabled = false; }
    };
    if (after) after(f);
    dlgF.showModal();
  }
  const opt = (v, t, cur) => `<option value="${esc(v)}" ${String(cur) === String(v) ? "selected" : ""}>${t}</option>`;
  const ordinal = n => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th"));
  const todayIso = () => istNow().toISOString().slice(0, 10);
  const dayWord = iso => dateWords(iso) + (iso === istNow().toISOString().slice(0, 10) ? " (today)" : "");

  // ------------------------------------------------------------------ strategy (Contrarian 8)
  function expectedLastSession() {
    const d = istNow(), m = d.getUTCHours() * 60 + d.getUTCMinutes(), wd = d.getUTCDay();
    let t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    if (!(wd >= 1 && wd <= 5 && m >= 945)) { do { t -= 86400000; } while ([0, 6].includes(new Date(t).getUTCDay())); }
    return new Date(t).toISOString().slice(0, 10);
  }
  function ruleSentence(s) {
    const parts = [];
    if (+s.target) parts.push(`at +${s.target} × ATR`);
    parts.push(s.style === "review" ? `at a review every ${s.days} sessions once it is out of the top ${2 * s.slots}` : `at the close of its ${ordinal(+s.days)} session`);
    return `Buy the ${s.slots} stocks the time machine says lean ${s.pick === "buy" ? "buy" : "sell"} the most, ${rs(s.budget / s.slots)} each, at the next open. ` +
      `Sell ${parts.join(", or ")}. ${+s.stop ? `Stop-loss at −${s.stop} × ATR.` : "No stop-loss."}`;
  }
  function renderStrategy() {
    const d = S.strat, s = d.settings, L = d.list, v = d.view, K = +s.slots;
    const name = stratName(d);
    const held = new Map(v.holdings.map(h => [h.symbol, h]));
    const word = s.pick === "buy" ? "Buy first" : "Sell first";
    const rows = L ? (S.stratAll ? L.rows : L.rows.filter(r => r.rank <= 2 * K)) : [];
    const lastBuy = L ? Math.max(0, ...L.rows.filter(r => r.action === "buy").map(r => r.rank)) : 0;
    const listHtml = L ? `
      <div class="scroll-x"><table class="tbl">
        <thead><tr><th>#</th><th>Stock</th><th class="r" title="Share of the replays that reached this side first">${word}</th><th class="r">Close</th><th class="r">Qty</th><th class="r">Target</th><th>Rule</th><th></th></tr></thead>
        <tbody>${rows.map(r => `<tr class="${r.rank === lastBuy ? "cut" : ""} ${r.action === "sell" ? "dim" : ""}">
          <td class="faint">${r.rank}</td>
          <td><a class="sym" href="#/stock/${enc(r.symbol)}">${esc(r.symbol)}</a><span class="nm">${esc(r.name || "")}</span></td>
          <td class="r ${s.pick === "buy" ? "up" : "down"}">${pc(shareOf(r, s.pick), 0)}</td>
          <td class="r">${inr(r.close, r.tick)}</td>
          <td class="r" ${r.qty ? "" : `title="One share costs more than a slot"`}>${r.qty || "–"}</td>
          <td class="r">${r.target ? inr(r.target, r.tick) : "–"}</td>
          <td><span class="act ${r.action}">${r.action === "buy" ? "Buy" : r.action === "keep" ? "Keep if held" : "Sell if held"}</span></td>
          <td class="r">${held.has(r.symbol) ? `<span class="faint small">Held</span>` : `<button class="btn ${r.action === "buy" ? "" : "btn-ghost"}" type="button" data-buy="${esc(r.symbol)}">I bought</button>`}</td></tr>`).join("")}</tbody></table></div>
      <div style="margin-top:12px"><button class="linkbtn" type="button" id="moreRows">${S.stratAll ? `Show the top ${2 * K} only` : `Show all ${L.rows.length}`}</button></div>`
      : `<div class="empty-mini">Making today's list…</div>`;
    const hv = v.holdings;
    const value = hv.reduce((a, h) => a + (h.last || h.price) * h.qty, 0);
    const openPnl = hv.reduce((a, h) => a + (h.pnl || 0), 0);
    const holdHtml = hv.length ? `
      <div class="sumline">
        <div><span class="k">Invested</span><span class="v">${rs(v.invested)}</span></div>
        <div><span class="k">Value now</span><span class="v">${rs(value)}</span></div>
        <div><span class="k">Open profit</span><span class="v ${tone(openPnl)}">${money(openPnl)}</span></div>
        <div><span class="k">Free slots</span><span class="v">${v.free_slots}</span></div>
        ${s.style === "review" ? `<div><span class="k">Next review</span><span class="v">${v.review_today ? "Today" : v.next_review ? dateWords(v.next_review) : "–"}</span></div>` : ""}
      </div>
      <div class="scroll-x"><table class="tbl"><thead><tr><th>Stock</th><th>Bought</th><th class="r">Qty</th><th class="r">Price</th><th class="r">Now</th><th class="r">Profit</th><th class="r">Target</th><th>What to do</th><th></th></tr></thead>
      <tbody>${hv.map(h => `<tr>
        <td><a class="sym" href="#/stock/${enc(h.symbol)}">${esc(h.symbol)}</a><span class="nm">${h.rank ? "#" + h.rank + " today" : ""}</span></td>
        <td>${dateWords(h.date)}</td><td class="r">${h.qty}</td><td class="r">${inr(h.price)}</td><td class="r">${h.last ? inr(h.last) : "–"}</td>
        <td class="r ${tone(h.pnl)}">${money(h.pnl)}<span class="nm" style="text-align:right">${h.pnl_pct != null ? signed(h.pnl_pct) : ""}</span></td>
        <td class="r">${h.target ? inr(h.target) : "–"}</td>
        <td><div class="status ${h.tone}">${esc(h.status)}</div></td>
        <td class="r"><button class="btn btn-ghost" type="button" data-sell="${esc(h.id)}">Sold</button></td></tr>`).join("")}</tbody></table></div>`
      : `<div class="empty-mini">Nothing recorded yet. When you buy a stock from the list, press <b>I bought</b>; the app then tracks its target and tells you when the rule says sell.</div>`;
    const closed = d.closed || [];
    const closedHtml = closed.length ? `<details class="adv" style="margin-top:14px"><summary>Closed trades (${closed.length}), ${money(d.realized)} after charges</summary>
      <div class="scroll-x" style="margin-top:8px"><table class="tbl"><thead><tr><th>Stock</th><th>Bought</th><th>Sold</th><th class="r">Qty</th><th class="r">Buy</th><th class="r">Sell</th><th class="r">Profit</th></tr></thead>
      <tbody>${closed.slice().reverse().map(c => `<tr><td class="sym">${esc(c.symbol)}</td><td>${dateWords(c.date)}</td><td>${dateWords(c.sell_date)}</td><td class="r">${c.qty}</td><td class="r">${inr(c.price)}</td><td class="r">${inr(c.sell_price)}</td><td class="r ${tone(c.pnl)}">${money(c.pnl)}</td></tr>`).join("")}</tbody></table></div></details>` : "";
    view.innerHTML = `
      <div class="page-head"><div><h1>${esc(name)}${d.is_default ? "" : `<span class="pill-mini">your rules</span>`}</h1><p class="lede">${esc(ruleSentence(s))}</p></div>
        <div class="head-actions"><button class="btn" type="button" id="editRules">Edit the rules</button>
          <button class="btn btn-primary" type="button" id="refreshList">Refresh the list</button></div></div>
      <div class="rulebar">
        <span class="rule">Buy <b>${s.pick === "buy" ? "strongest lean-buy" : "strongest lean-sell"}</b></span>
        <span class="rule">Stocks <b>${K}</b></span>
        <span class="rule">Each <b>${rs(s.budget / K)}</b></span>
        <span class="rule">Target <b>${+s.target ? "+" + s.target + " × ATR" : "none"}</b></span>
        <span class="rule">${s.style === "review" ? "Review every" : "Hold"} <b>${s.days} sessions</b></span>
        <span class="rule">Stop-loss <b>${+s.stop ? "−" + s.stop + " × ATR" : "none"}</b></span>
        <span class="rule">Replay pool <b>${s.pool} days</b></span>
      </div>
      <div class="panel progress" id="listProg" hidden><div id="listText">Updating the list…</div><div class="track"><div class="fill" id="listFill"></div></div></div>
      <div class="strat-grid">
        <section class="panel pad"><div class="sec-head"><h2>Today's list</h2>${L ? `<span class="faint">after the close of ${dateWords(L.as_of)}; buy at the open on ${dayWord(L.buy_on)}</span>` : ""}</div>${listHtml}</section>
        <section class="panel pad"><div class="sec-head"><h2>My holdings</h2><span class="faint">${hv.length} of ${K}</span></div>${holdHtml}${closedHtml}</section>
      </div>
      <section class="panel pad howto section"><h3>Following it, day by day</h3><ol>
        <li><b>After 3:30 PM</b>, open this page; the list refreshes itself. At the next open, buy the stocks marked Buy (${rs(s.budget / K)} each) and press I bought.</li>
        <li><b>Right after buying</b>, place a GTT sell order at the target price in Zerodha, so the target sells by itself.</li>
        <li><b>${s.style === "review" ? `On a review day (every ${s.days} sessions, shown above)` : `After ${s.days} sessions`}</b>, sell what the app marks sell, then fill every free slot with the best-ranked stock you do not hold.</li>
      </ol><p class="hint" style="margin-top:10px">Tested on Dec 2021 to Dec 2026: see Backtest to run it on any period. A rule that worked in the past can stop working, and this is not investment advice.</p></section>`;
    $("#editRules").addEventListener("click", openRules);
    $("#refreshList").addEventListener("click", () => runList(false));
    const mr = $("#moreRows"); if (mr) mr.addEventListener("click", () => { S.stratAll = !S.stratAll; renderStrategy(); });
    $$("[data-buy]").forEach(b => b.addEventListener("click", () => openBuy(b.dataset.buy)));
    $$("[data-sell]").forEach(b => b.addEventListener("click", () => openSell(b.dataset.sell)));
    if (S.listJob) $("#listProg").hidden = false;
  }
  async function runList(auto) {
    if (S.listJob) return;
    const btn = $("#refreshList");
    if (btn) { btn.disabled = true; btn.innerHTML = `<span class="spin"></span> Updating…`; }
    S.listJob = true;
    const pr = $("#listProg"); if (pr) pr.hidden = false;
    try {
      const { job } = await api("/api/strategy/run", {});
      for (;;) {
        await sleep(500);
        const j = await api("/api/job?id=" + job);
        const t = $("#listText"), f = $("#listFill");
        if (j.state === "running") {
          if (t) t.textContent = j.done ? `Loading daily prices: ${j.done} of ${j.total}${j.current ? " (" + j.current + ")" : ""}` : "Loading daily prices…";
          if (f) f.style.width = (100 * (j.total ? j.done / j.total : 0) * 0.9).toFixed(1) + "%";
          continue;
        }
        if (j.state === "error") throw new Error(j.error || "Could not make the list.");
        break;
      }
      S.strat = await api("/api/strategy");
      if (!auto) toast("List updated");
    } catch (e) { toast(e.message, true); }
    finally {
      S.listJob = null;
      if (routeName() === "strategy" && S.strat) renderStrategy();
    }
  }
  function openBuy(sym) {
    const d = S.strat, s = d.settings, L = d.list || { rows: [] };
    const r = L.rows.find(x => x.symbol === sym) || { close: "", atr: null, qty: 1 };
    const today = todayIso();
    const date = L.buy_on && L.buy_on <= today ? L.buy_on : today;
    const tgt = p => r.atr && +s.target ? (p + s.target * r.atr).toFixed(2) : "";
    const stp = p => r.atr && +s.stop ? (p - s.stop * r.atr).toFixed(2) : "";
    openForm(`I bought ${sym}`, `
      <div class="dlg-grid">
        <label class="field"><span>Date bought</span><input name="date" type="date" value="${date}" max="${today}" required></label>
        <label class="field"><span>Price paid (₹)</span><input name="price" type="number" step="0.01" min="0.01" value="${r.close || ""}" required></label>
        <label class="field"><span>Quantity</span><input name="qty" type="number" step="1" min="1" value="${r.qty || 1}" required></label>
        <label class="field"><span>Target (₹)</span><input name="target" type="number" step="0.01" min="0" value="${r.close ? tgt(+r.close) : ""}" placeholder="none"></label>
        ${+s.stop ? `<label class="field"><span>Stop-loss (₹)</span><input name="stop" type="number" step="0.01" min="0" value="${r.close ? stp(+r.close) : ""}"></label>` : ""}
      </div>
      <p class="dlg-note">${+s.target ? `Target: your price + ${s.target} × ATR(14)${r.atr ? ` (ATR ₹${fmt(r.atr)})` : ""}. Place a GTT sell order at it in Zerodha.` : "No target in your rules."}</p>
      <div class="foot"><button class="btn btn-ghost" value="cancel" formnovalidate>Cancel</button><button class="btn btn-primary" value="save">Save</button></div>`,
      async f => {
        const e = f.elements;
        S.strat = await api("/api/strategy/hold", { symbol: sym, date: e.date.value, price: +e.price.value, qty: +e.qty.value,
          target: e.target.value, stop: e.stop ? e.stop.value : "" });
        renderStrategy();
        toast(`${sym} recorded`);
      },
      f => {
        const p = f.elements.price;
        p.addEventListener("input", () => {
          if (!+p.value) return;
          if (r.atr && +s.target) f.elements.target.value = tgt(+p.value);
          if (f.elements.stop && r.atr) f.elements.stop.value = stp(+p.value);
        });
      });
  }
  function openSell(id) {
    const h = S.strat.view.holdings.find(x => x.id === id);
    if (!h) return;
    openForm(`I sold ${h.symbol}`, `
      <div class="dlg-grid">
        <label class="field"><span>Date sold</span><input name="date" type="date" value="${todayIso()}" min="${h.date}" required></label>
        <label class="field"><span>Price (₹)</span><input name="price" type="number" step="0.01" min="0.01" value="${h.last || h.price}" required></label>
      </div>
      <p class="dlg-note">Bought ${h.qty} at ${inr(h.price)} on ${dateWords(h.date)}. Zerodha's charges are taken off the result.</p>
      <div class="foot"><button class="btn btn-ghost" value="remove" formnovalidate>Remove (a mistake)</button><span class="spacer"></span>
        <button class="btn btn-ghost" value="cancel" formnovalidate>Cancel</button><button class="btn btn-primary" value="save">Record the sale</button></div>`,
      async (f, v) => {
        S.strat = await api("/api/strategy/sell", v === "remove" ? { id, remove: true } : { id, date: f.elements.date.value, price: +f.elements.price.value });
        renderStrategy();
        toast(v === "remove" ? `${h.symbol} removed` : `${h.symbol} sale recorded`);
      });
  }
  function openRules() {
    const s = S.strat.settings;
    openForm("Strategy rules", `
      <div class="dlg-grid">
        <label class="field"><span>Budget (₹)</span><input name="budget" type="number" min="1000" step="1000" value="${s.budget}" required></label>
        <label class="field"><span>Stocks at a time</span><input name="slots" type="number" min="1" max="25" step="1" value="${s.slots}" required></label>
        <label class="field"><span>What to buy</span><select name="pick">${opt("sell", "Strongest lean-sell (contrarian)", s.pick)}${opt("buy", "Strongest lean-buy", s.pick)}</select></label>
        <label class="field"><span>Replay pool</span><select name="pool">${[60, 120, 250, 500].map(n => opt(n, n + " days", s.pool)).join("")}</select></label>
        <label class="field"><span>Exit</span><select name="style">${opt("review", "Review every N sessions", s.style)}${opt("hold", "Hold N sessions", s.style)}</select></label>
        <label class="field"><span>N, sessions</span><input name="days" type="number" min="1" max="120" step="1" value="${s.days}" required></label>
        <label class="field"><span>Target, × ATR (0 = none)</span><input name="target" type="number" min="0" max="20" step="0.5" value="${s.target}"></label>
        <label class="field"><span>Stop-loss, × ATR (0 = none)</span><input name="stop" type="number" min="0" max="20" step="0.5" value="${s.stop}"></label>
        <label class="field" style="grid-column:1/-1"><span>Count review days from</span><input name="start" type="date" value="${S.strat.start || ""}"></label>
      </div>
      <p class="dlg-note">Contrarian 8 is: lean-sell, 8 stocks, review every 10 sessions, target +4 × ATR, no stop-loss, a 60-day pool. Review days are counted from your first buys unless you set a date.</p>
      <div class="foot"><button class="btn btn-ghost" value="reset" formnovalidate>Back to Contrarian 8</button><span class="spacer"></span>
        <button class="btn btn-ghost" value="cancel" formnovalidate>Cancel</button><button class="btn btn-primary" value="save">Save</button></div>`,
      async (f, v) => {
        const e = f.elements;
        const body = v === "reset" ? { reset: true } : { budget: +e.budget.value, slots: +e.slots.value, pick: e.pick.value, pool: +e.pool.value,
          style: e.style.value, days: +e.days.value, target: +e.target.value, stop: +e.stop.value, start: e.start.value || null };
        S.strat = await api("/api/strategy/settings", body);
        renderStrategy();
        if (S.strat.stale || !S.strat.list) runList(true);
      });
  }
  async function showStrategy() {
    destroyChart();
    document.title = "Strategy | NSE Time Machine";
    view.innerHTML = `<div class="empty-state"><div class="spin light" style="margin:0 auto 12px"></div>Loading the strategy…</div>`;
    try { S.strat = await api("/api/strategy"); } catch (e) { view.innerHTML = `<div class="empty-state">${esc(e.message)}</div>`; return; }
    if (routeName() !== "strategy") return;
    renderStrategy();
    const L = S.strat.list;
    if (!L || S.strat.stale || L.as_of < expectedLastSession()) runList(true);
  }

  // ------------------------------------------------------------------ backtest and MAXO
  const BT0 = { tf: "1d", period: "180", from: "", to: "", stocks: "all", chosen: [], budget: 100000, costs: true,
                pick: "", pool: "", slots: "", style: "", days: "", target: "", stop: "", pool5: "60" };
  const PERIODS = { "1d": [["30", "1M"], ["90", "3M"], ["180", "6M"], ["365", "1Y"], ["730", "2Y"], ["1095", "3Y"], ["1825", "5Y"], ["custom", "Custom"]],
                    "5m": [["30", "1M"], ["60", "2M"], ["90", "3M"], ["180", "6M"], ["custom", "Custom"]] };
  const BT_KEYS = { "1d": ["pick", "slots", "style", "days", "target", "stop", "pool"], "5m": ["pick", "slots", "target", "stop"] };
  const BT_LABEL = { pick: "What to buy", slots: "Stocks at a time", style: "Exit", days: "Days (N)", target: "Target", stop: "Stop-loss", pool: "Replay pool" };
  const BT_WORD = { pick: "what to buy", slots: "how many stocks", style: "the exit", days: "the days", target: "the target", stop: "the stop-loss", pool: "the replay pool" };
  const listWords = a => a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1];
  const C8 = { pick: "sell", slots: "8", style: "review", days: "10", target: "4", stop: "0", pool: "60" };
  const I5 = { pick: "sell", slots: "3", target: "1", stop: "1" };
  function loadBtForm() {
    let f = {};
    try { f = JSON.parse(localStorage.getItem("nseBtForm") || "{}") || {}; } catch (e) { f = {}; }
    return Object.assign({}, BT0, f, { chosen: Array.isArray(f.chosen) ? f.chosen : [] });
  }
  function saveBtForm() { try { localStorage.setItem("nseBtForm", JSON.stringify(S.btf)); } catch (e) { /* private mode */ } }
  function btOpts(tf, k) {
    const n = (arr, f) => arr.map(x => [String(x), f ? f(x) : String(x)]);
    const A = [["", "Auto"]];
    if (k === "pick") return A.concat([["sell", "Strongest lean-sell (contrarian)"], ["buy", "Strongest lean-buy"]]);
    if (tf === "1d") {
      if (k === "slots") return A.concat(n([1, 2, 3, 4, 5, 6, 8, 10, 12, 15]));
      if (k === "style") return A.concat([["review", "Review"], ["hold", "Fixed hold"]]);
      if (k === "days") return A.concat(n([1, 2, 3, 5, 7, 10, 15, 20, 30, 40, 60]));
      if (k === "target") return A.concat([["0", "None"]], n([1, 2, 3, 4, 5, 6, 8], x => `+${x} × ATR`));
      if (k === "stop") return A.concat([["0", "None"]], n([1, 1.5, 2, 3, 5], x => `−${x} × ATR`));
      if (k === "pool") return A.concat(n([60, 120, 250, 500], x => `${x} days`));
    } else {
      if (k === "slots") return A.concat(n([1, 2, 3, 4, 5, 6, 8]));
      if (k === "target") return A.concat([["0", "None"]], n([0.5, 1, 1.5, 2, 3], x => `+${x} × bracket`));
      if (k === "stop") return A.concat([["0", "None"]], n([0.5, 1, 1.5, 2, 3], x => `−${x} × bracket`));
    }
    return A;
  }
  function btFormHtml() {
    const F = S.btf, tf = F.tf;
    const fld = k => {
      const filled = S.btFilled.has(k);
      return `<label class="field ${filled ? "filled" : ""}"><span>${BT_LABEL[k]}${filled ? `<span class="tag">MAXO</span>` : ""}</span>
        <select data-k="${k}">${btOpts(tf, k).map(([v, t]) => opt(v, t, F[k])).join("")}</select></label>`;
    };
    return `<form class="panel bt-form" id="btForm" novalidate>
      <div class="fgroup"><span class="flabel">Chart</span>
        <div class="seg" role="group" aria-label="Chart" id="btTf"><button type="button" data-v="1d" aria-pressed="${tf === "1d"}">Daily</button><button type="button" data-v="5m" aria-pressed="${tf === "5m"}">5-minute</button></div></div>
      <div class="fgroup"><span class="flabel">Period to test</span>
        <div class="chips" id="btPer">${PERIODS[tf].map(([v, t]) => `<button type="button" class="chip" data-v="${v}" aria-pressed="${F.period === v}">${t}</button>`).join("")}</div>
        <div class="two" id="btDates" ${F.period === "custom" ? "" : "hidden"}>
          <label class="field"><span>From</span><input type="date" id="btFrom" value="${esc(F.from)}" max="${todayIso()}"></label>
          <label class="field"><span>To</span><input type="date" id="btTo" value="${esc(F.to)}" max="${todayIso()}"></label></div></div>
      <div class="fgroup"><span class="flabel">Stocks to test</span>
        <div class="seg" role="group" aria-label="Stocks" id="btStocks"><button type="button" data-v="all" aria-pressed="${F.stocks === "all"}">All Nifty 50</button><button type="button" data-v="pick" aria-pressed="${F.stocks !== "all"}">Choose stocks</button></div>
        <div id="btPick" ${F.stocks === "all" ? "hidden" : ""}>
          <div class="symchips" id="btChosen"></div>
          <div class="mini-search" style="margin-top:8px"><input id="btAdd" type="search" placeholder="Add a stock: name or symbol" autocomplete="off" spellcheck="false" aria-label="Add a stock"><ul class="results" id="btAddRes" hidden></ul></div></div></div>
      <div class="fgroup">
        <label class="field"><span>Budget (₹)</span><input id="btBudget" type="number" min="1000" step="1000" value="${esc(F.budget)}"></label>
        <label class="check"><input type="checkbox" id="btCosts" ${F.costs ? "checked" : ""}> Zerodha charges and 0.05 % slippage</label></div>
      <div class="fsep">Strategy <span class="faint">Auto: MAXO decides it; Run uses ${tf === "1d" ? "Contrarian 8" : "the defaults"}</span></div>
      <div class="grid2">${BT_KEYS[tf].map(fld).join("")}
        ${tf === "5m" ? `<label class="field"><span>Replay pool</span><select id="btPool5">${[40, 60, 90].map(x => opt(x, x + " sessions", F.pool5)).join("")}</select></label>` : ""}</div>
      ${tf === "5m" ? `<p class="hint">Each day: buy at 9:15 AM, sell at the target, the stop or 3:20 PM, with intraday charges. Targets and stops are multiples of the time machine's bracket for that day.</p>` : ""}
      <div class="bt-actions"><button class="btn btn-primary" type="button" id="btRun">Run backtest</button><button class="btn btn-maxo" type="button" id="btMaxo" title="Fill every Auto setting with the choice that made the most profit">MAXO</button></div>
      <div class="bt-links"><button type="button" class="linkbtn" id="btPreset">${tf === "1d" ? "Use Contrarian 8 settings" : "Use the default settings"}</button><span>·</span><button type="button" class="linkbtn" id="btClear">Set all to Auto</button></div>
    </form>`;
  }
  function renderChosen() {
    const el = $("#btChosen");
    if (!el) return;
    el.innerHTML = S.btf.chosen.length ? S.btf.chosen.map(x => `<span class="symchip">${esc(x)}<button type="button" class="x" data-rm="${esc(x)}" aria-label="Remove ${esc(x)}">×</button></span>`).join("")
      : `<span class="faint small">No stock yet.</span>`;
    $$("[data-rm]", el).forEach(b => b.addEventListener("click", () => { S.btf.chosen = S.btf.chosen.filter(x => x !== b.dataset.rm); saveBtForm(); renderChosen(); }));
  }
  function renderBtForm() {
    const wrap = $("#btFormWrap");
    if (!wrap) return;
    wrap.innerHTML = btFormHtml();
    const F = S.btf;
    const reform = () => { saveBtForm(); renderBtForm(); };
    $$("#btTf button").forEach(b => b.addEventListener("click", () => {
      if (F.tf === b.dataset.v) return;
      F.tf = b.dataset.v;
      if (F.tf === "5m" && !PERIODS["5m"].some(([v]) => v === F.period)) F.period = "90";
      S.btFilled = new Set();
      reform();
    }));
    $$("#btPer button").forEach(b => b.addEventListener("click", () => {
      F.period = b.dataset.v;
      if (F.period === "custom" && !F.to) F.to = todayIso();
      reform();
    }));
    $("#btFrom").addEventListener("change", e => { F.from = e.target.value; saveBtForm(); });
    $("#btTo").addEventListener("change", e => { F.to = e.target.value; saveBtForm(); });
    $$("#btStocks button").forEach(b => b.addEventListener("click", () => { F.stocks = b.dataset.v === "all" ? "all" : "pick"; reform(); }));
    $("#btBudget").addEventListener("change", e => { F.budget = Math.max(1000, +e.target.value || 100000); saveBtForm(); });
    $("#btCosts").addEventListener("change", e => { F.costs = e.target.checked; saveBtForm(); });
    $$("#btForm select[data-k]").forEach(sel => sel.addEventListener("change", () => {
      F[sel.dataset.k] = sel.value;
      S.btFilled.delete(sel.dataset.k);
      const lab = sel.closest(".field"); lab.classList.remove("filled"); const tg = $(".tag", lab); if (tg) tg.remove();
      saveBtForm();
    }));
    const p5 = $("#btPool5"); if (p5) p5.addEventListener("change", () => { F.pool5 = p5.value; saveBtForm(); });
    $("#btRun").addEventListener("click", () => runBt(false));
    $("#btMaxo").addEventListener("click", () => runBt(true));
    $("#btPreset").addEventListener("click", () => { Object.assign(F, F.tf === "1d" ? C8 : I5); S.btFilled = new Set(); reform(); });
    $("#btClear").addEventListener("click", () => { BT_KEYS[F.tf].forEach(k => { F[k] = ""; }); S.btFilled = new Set(); reform(); });
    renderChosen();
    // add-a-stock search
    const inp = $("#btAdd"), res = $("#btAddRes");
    let hits = [], timer = null;
    const close = () => { res.hidden = true; };
    const add = sym => { if (sym && !F.chosen.includes(sym)) F.chosen.push(sym); inp.value = ""; close(); saveBtForm(); renderChosen(); inp.focus(); };
    inp.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const v = inp.value.trim();
        if (!v) { close(); return; }
        try { hits = (await api("/api/search?q=" + enc(v) + "&limit=8")).filter(h => h.symbol !== "NIFTY"); } catch (e) { hits = []; }
        res.innerHTML = hits.length ? hits.map(h => `<li data-sym="${esc(h.symbol)}"><span class="sym">${esc(h.symbol)}</span><span class="nm">${esc(h.name)}</span></li>`).join("") : `<li class="empty">No NSE stock matches.</li>`;
        res.hidden = false;
      }, 90);
    });
    inp.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); if (hits[0]) add(hits[0].symbol); } else if (e.key === "Escape") close(); });
    res.addEventListener("mousedown", e => { const li = e.target.closest("li[data-sym]"); if (li) { e.preventDefault(); add(li.dataset.sym); } });
    inp.addEventListener("blur", () => setTimeout(close, 150));
  }
  function btFrac(j) {
    const f = j.total ? Math.min(1, j.done / j.total) : 0;
    return ({ data: 0.04 + 0.26 * f, model: 0.3 + 0.4 * f, maxo: 0.7 + 0.22 * f, check: 0.93, final: 0.97 })[j.stage] || 0.04;
  }
  function btProgress(text, frac) {
    const out = $("#btOut");
    if (!out) return;
    let p = $("#btProg");
    if (!p) {
      p = document.createElement("div");
      p.className = "panel progress"; p.id = "btProg"; p.style.marginTop = "0"; p.style.marginBottom = "18px";
      p.innerHTML = `<div id="btProgText"></div><div class="track"><div class="fill" id="btProgFill"></div></div>`;
      out.prepend(p);
    }
    $("#btProgText").textContent = text;
    $("#btProgFill").style.width = (100 * frac).toFixed(1) + "%";
  }
  function setBtButtons(busy, maxo) {
    const r = $("#btRun"), m = $("#btMaxo");
    if (!r || !m) return;
    r.disabled = m.disabled = busy;
    if (busy) (maxo ? m : r).innerHTML = `<span class="spin ${maxo ? "" : ""}"></span>`;
    else { r.textContent = "Run backtest"; m.textContent = "MAXO"; }
  }
  async function runBt(maxo) {
    if (S.btBusy) return;
    const F = S.btf, tf = F.tf;
    if (F.stocks !== "all" && !F.chosen.length) { toast("Add at least one stock, or choose All Nifty 50", true); return; }
    if (F.period === "custom" && (!F.from || !F.to || F.from >= F.to)) { toast("Pick a start date before the end date", true); return; }
    const settings = {};
    BT_KEYS[tf].forEach(k => { settings[k] = (maxo && S.btFilled.has(k)) || F[k] === "" ? null : F[k]; });
    if (tf === "5m") settings.pool = F.pool5;
    if (maxo && !BT_KEYS[tf].some(k => settings[k] == null)) {
      toast("Every setting is filled in: set some to Auto for MAXO to choose them", true);
      return;
    }
    const body = { tf, period: F.period === "custom" ? { from: F.from, to: F.to } : { days: +F.period },
                   stocks: F.stocks === "all" ? "all" : F.chosen.slice(), budget: +F.budget || 100000, costs: !!F.costs, settings, maxo };
    S.btBusy = true;
    setBtButtons(true, maxo);
    btProgress(maxo ? "MAXO is starting…" : "Starting…", 0.02);
    try {
      const { job } = await api("/api/bt", body);
      let j;
      for (;;) {
        await sleep(450);
        j = await api("/api/job?id=" + job);
        if (j.state !== "running") break;
        btProgress(j.current || "Working…", btFrac(j));
      }
      if (j.state === "error") throw new Error(j.error || "The backtest stopped.");
      const doc = j.result;
      S.bt = doc;
      if (maxo && doc.tf === S.btf.tf) {
        S.btFilled = new Set(Object.keys(doc.chosen || {}).filter(k => doc.chosen[k] === "maxo" && BT_KEYS[tf].includes(k)));
        S.btFilled.forEach(k => { S.btf[k] = String(doc.settings[k]); });
        saveBtForm();
      }
      if (routeName() === "backtest") { renderBtForm(); renderBtResult(doc); }
      toast(maxo ? `MAXO tried ${doc.maxo ? doc.maxo.runs : 0} combinations` : "Backtest done");
    } catch (e) {
      const p = $("#btProg"); if (p) p.remove();
      toast(e.message, true);
    } finally {
      S.btBusy = false;
      setBtButtons(false);
    }
  }
  const whyWord = { target: "target", stop: "stop", review: "review", time: "time up", open: "still held", close: "3:20 PM" };
  function setChips(doc) {
    const s = doc.settings, c = doc.chosen || {}, unit = doc.tf === "1d" ? "ATR" : "bracket";
    const chip = (keys, label, val) => {
      const how = keys.some(k => c[k] === "maxo") ? "maxo" : keys.every(k => c[k] === "default") ? "default" : "yours";
      return `<span class="setchip ${how === "maxo" ? "maxo" : ""}" title="${how === "maxo" ? "Chosen by MAXO" : how === "default" ? "Default" : "Your setting"}">${label} <b>${val}</b>${how === "default" ? ` <span class="faint">default</span>` : ""}</span>`;
    };
    const L = [chip(["pick"], "Buy", s.pick === "buy" ? "strongest lean-buy" : "strongest lean-sell"),
               chip(["slots"], doc.tf === "1d" ? "Stocks" : "Stocks a day", s.slots)];
    if (doc.tf === "1d") L.push(chip(["style", "days"], "Exit", s.style === "review" ? `review every ${s.days} days` : `hold ${s.days} days`));
    L.push(chip(["target"], "Target", +s.target ? `+${s.target} × ${unit}` : "none"));
    L.push(chip(["stop"], "Stop-loss", +s.stop ? `−${s.stop} × ${unit}` : "none"));
    L.push(chip(["pool"], "Replay pool", doc.tf === "1d" ? `${s.pool} days` : `${s.pool} sessions`));
    return L.join("");
  }
  function altLine(s, tf) {
    const p = s.pick === "buy" ? "lean-buy" : "lean-sell";
    const t = +s.target ? "+" + s.target : "none", st = +s.stop ? "−" + s.stop : "none";
    return tf === "1d" ? `${p}, ${s.slots} stocks, ${s.style === "review" ? "review every" : "hold"} ${s.days} days, target ${t}, stop ${st}, pool ${s.pool}`
      : `${p}, ${s.slots} a day, target ${t}, stop ${st}`;
  }
  function destroyBtChart() { if (S.btChart) { try { S.btChart.remove(); } catch (e) { /* gone */ } S.btChart = null; } }
  function drawEquity(doc) {
    destroyBtChart();
    const el = $("#eqChart");
    if (!el || !window.LightweightCharts) return;
    const ch = LightweightCharts.createChart(el, {
      autoSize: true,
      layout: { background: { type: "solid", color: "transparent" }, textColor: C.ink3, fontFamily: "Mukta, system-ui, sans-serif", fontSize: 12, attributionLogo: true },
      grid: { vertLines: { color: "rgba(38,48,90,.35)" }, horzLines: { color: "rgba(38,48,90,.45)" } },
      rightPriceScale: { borderColor: C.rule }, timeScale: { borderColor: C.rule },
      crosshair: { mode: 0, vertLine: { color: C.ink3, labelBackgroundColor: C.panel }, horzLine: { color: C.ink3, labelBackgroundColor: C.panel } },
      localization: { priceFormatter: p => money(p) },
    });
    const dates = doc.curve.dates;
    const add = (vals, color, width, title) => {
      if (!vals) return null;
      const se = ch.addLineSeries({ color, lineWidth: width, priceLineVisible: false, lastValueVisible: true, title, crosshairMarkerVisible: true });
      se.setData(dates.map((d, i) => vals[i] == null ? null : { time: d, value: vals[i] }).filter(Boolean));
      return se;
    };
    add(doc.curve.equal_weight, C.neutral, 1, "equal weight");
    add(doc.curve.nifty, C.ink2, 1, "Nifty 50");
    const main = add(doc.curve.strategy, C.marigold, 2, doc.maxo ? "MAXO" : "strategy");
    if (main) main.createPriceLine({ price: 0, color: C.rule2, lineWidth: 1, lineStyle: 2, axisLabelVisible: false });
    ch.timeScale().fitContent();
    S.btChart = ch;
  }
  function renderBtResult(doc) {
    const out = $("#btOut");
    if (!out) return;
    const st = doc.stats, b = doc.benchmarks;
    const multiYear = doc.from.slice(0, 4) !== doc.to.slice(0, 4);
    const dw = iso => iso ? dateWords(iso) + (multiYear ? " " + iso.slice(0, 4) : "") : "";
    const rowsCmp = [["This strategy", st.pnl, C.marigold], ["Nifty 50 buy & hold", b.nifty, C.ink2],
                     [doc.stocks === "all" ? "All the stocks, equal weight" : "Your stocks, equal weight", b.equal_weight, C.neutral]];
    const mx = Math.max(1, ...rowsCmp.map(r => Math.abs(r[1] || 0)));
    const sp = st.start_spread;
    const m = doc.maxo;
    const trades = doc.trades.slice().reverse();
    const daily = doc.tf === "1d";
    out.innerHTML = `
      <section class="panel res-head">
        <div class="res-main"><div class="k">Net profit${m ? " with MAXO's settings" : ""}, after charges</div>
          <div class="v ${tone(st.pnl)}">${money(st.pnl)}</div>
          <div class="sub">${signed(st.pnl_pct, 1)} on ${rs(doc.budget)}, ${dw(doc.from)} to ${dw(doc.to)}${multiYear ? "" : " " + doc.to.slice(0, 4)}, ${doc.sessions} sessions, ${daily ? "daily" : "5-minute"} chart, ${doc.stocks === "all" ? (doc.point_in_time ? "the Nifty 50 as it was each day" : "today's Nifty 50") : doc.stocks.length + " stock" + (doc.stocks.length === 1 ? "" : "s")}</div></div>
        <div class="cmp">${rowsCmp.map(([k, v, col]) => `<div class="row"><span>${k}</span><b class="${tone(v)}">${money(v)}</b>
          <div class="bar"><i style="width:${(100 * Math.abs(v || 0) / mx).toFixed(1)}%;background:${col};opacity:${v < 0 ? .45 : 1}"></i></div></div>`).join("")}</div>
      </section>
      <div class="panel facts5">
        <div><div class="k">Worst fall from a high</div><div class="v">${rs(st.max_dd)}</div><div class="s">${st.max_dd_pct}% of the account</div></div>
        <div><div class="k">Trades</div><div class="v">${st.trades}</div><div class="s">${st.open ? st.open + " still held at the end" : daily ? "all closed" : (st.days_traded || 0) + " days traded"}</div></div>
        <div><div class="k">Winning trades</div><div class="v">${st.win_rate == null ? "–" : pc(st.win_rate, 0)}</div><div class="s">avg win ${rs(st.avg_win)}, avg loss ${rs(st.avg_loss)}</div></div>
        <div><div class="k">Average hold</div><div class="v">${daily ? (st.avg_hold == null ? "–" : st.avg_hold + " days") : "Same day"}</div><div class="s">${daily ? "trading sessions" : "bought 9:15, sold by 3:20 PM"}</div></div>
        <div><div class="k">Charges paid</div><div class="v">${rs(st.fees)}</div><div class="s">${doc.costs ? "Zerodha, with slippage" : "charges switched off"}</div></div>
      </div>
      ${sp ? `<p class="hint" style="margin:12px 2px 0">Start a few days earlier or later and the same rules made ${money(sp.low)} to ${money(sp.high)} (middle ${money(sp.mid)}): read the range, not one number.</p>` : ""}
      <section class="panel pad section" style="margin-top:18px"><div class="sec-head"><h2>Profit over time</h2><span class="faint">rupees, valued at every close</span></div>
        <div id="eqChart"></div>
        <div class="chart-legend"><span><i style="background:${C.marigold}"></i>${m ? "MAXO's settings" : "this strategy"}</span><span><i style="background:${C.ink2}"></i>Nifty 50 buy & hold</span><span><i style="background:${C.neutral}"></i>equal weight buy & hold</span></div></section>
      <section class="panel pad" style="margin-top:18px"><div class="sec-head"><h2>Settings used</h2>${daily ? `<span class="right"><button class="btn btn-sm" type="button" id="useStrat">Use these for my strategy</button></span>` : ""}</div>
        <div class="setchips">${setChips(doc)}</div></section>
      ${m ? `<section class="panel pad maxo-box" style="margin-top:18px"><div class="sec-head"><h2>What MAXO did</h2><span class="faint">${m.runs.toLocaleString("en-IN")} combinations in ${doc.seconds} s</span></div>
        <p>It chose ${listWords(["pick", "slots", "style", "days", "target", "stop", "pool"].filter(k => m.open.includes(k)).map(k => BT_WORD[k]))}: the combination with the most profit on this period that also held up with the settings next to it${doc.tf === "1d" ? " and when started a few days later" : ""}, so one lucky spike does not win.</p>
        ${m.reality ? `<p class="reality">Reality check: choosing with only the first two thirds of the period, MAXO's pick made <b class="${tone(m.reality.pnl)}">${money(m.reality.pnl)}</b> on the last third (${dw(m.reality.from)} to ${dw(m.reality.to)})${m.reality.nifty != null ? `, when the Nifty made ${money(m.reality.nifty)}` : ""}. Expect live results closer to this than to the headline.</p>` : ""}
        <div class="scroll-x" style="margin-top:10px"><table class="tbl"><thead><tr><th>Best settings tried</th><th class="r">Profit</th><th class="r" title="Half its own result, averaged over a few start dates, half its neighbouring settings">Held-up profit</th></tr></thead>
          <tbody>${m.alternatives.map((a, i) => `<tr class="${i ? "" : ""}"><td>${esc(altLine(Object.assign({}, doc.settings, a.settings), doc.tf))}</td><td class="r ${tone(a.pnl)}">${money(a.pnl)}</td><td class="r ${tone(a.robust)}">${money(a.robust)}</td></tr>`).join("")}</tbody></table></div></section>` : ""}
      <section class="panel pad" style="margin-top:18px"><div class="sec-head"><h2>Trades</h2><span class="faint">${trades.length}, newest first</span><span class="right"><button class="btn btn-sm" type="button" id="tradesCsv">Download CSV</button></span></div>
        ${trades.length ? `<div class="trades-wrap"><table class="tbl"><thead><tr><th>${daily ? "Bought" : "Day"}</th><th>Stock</th><th class="r">Qty</th><th class="r">Buy</th>${daily ? "<th>Sold</th>" : ""}<th class="r">Sell</th>${daily ? `<th class="r">Days</th>` : ""}<th>Exit</th><th class="r">Profit</th></tr></thead>
          <tbody>${trades.map(t => `<tr><td>${dw(t.buy_date)}</td><td><a class="sym" href="#/stock/${enc(t.symbol)}">${esc(t.symbol)}</a></td><td class="r">${t.qty}</td><td class="r">${inr(t.buy)}</td>${daily ? `<td>${t.sell_date ? dw(t.sell_date) : "–"}</td>` : ""}<td class="r">${inr(t.sell)}</td>${daily ? `<td class="r">${t.sessions}</td>` : ""}<td><span class="why ${t.why}">${whyWord[t.why] || t.why}</span></td><td class="r ${tone(t.pnl)}">${money(t.pnl)}</td></tr>`).join("")}</tbody></table></div>`
          : `<div class="empty-mini">No trade: no stock met the rule in this period.</div>`}
        ${(doc.notes || []).length ? `<ul class="notes">${doc.notes.map(n => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}
        <p class="hint" style="margin-top:12px">${Number(doc.replays).toLocaleString("en-IN")} replays a stock a day, seed ${doc.seed}. Buys at the next open, stop checked before target inside a day. Past results, not a promise.</p></section>`;
    drawEquity(doc);
    const us = $("#useStrat");
    if (us) us.addEventListener("click", async () => {
      try {
        S.strat = await api("/api/strategy/settings", Object.assign({}, doc.settings, { budget: doc.budget }));
        toast("Your strategy now uses these settings");
      } catch (e) { toast(e.message, true); }
    });
    $("#tradesCsv").addEventListener("click", () => {
      const q = v => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;
      const head = ["buy_date", "symbol", "qty", "buy", "sell_date", "sell", "sessions", "exit", "profit", "charges"];
      const lines = [head.join(",")].concat(doc.trades.map(t => [t.buy_date, t.symbol, t.qty, t.buy, t.sell_date || "", t.sell, t.sessions, t.why, t.pnl, t.fees].map(q).join(",")));
      download(`backtest-${doc.tf}-${doc.from}-to-${doc.to}.csv`, new Blob([lines.join("\n")], { type: "text/csv" }));
    });
  }
  const BT_INTRO = `<section class="panel pad bt-intro">
      <h2>Test a rule on past prices</h2>
      <p>Choose the chart, the period and the stocks. Set what you already know and leave the rest on Auto. <b>Run backtest</b> fills Auto with the Contrarian 8 settings; <b>MAXO</b> tries about a thousand combinations and fills Auto with the most profitable one that also holds up with nearby settings and other start dates, then checks itself on data it did not use.</p>
      <dl>
        <dt>What to buy</dt><dd>Every day the time machine replays each stock's next 5 sessions. Lean-sell buys the stocks whose replays fell first most often (the contrarian choice that won in the tests); lean-buy the opposite.</dd>
        <dt>Stocks at a time</dt><dd>How many you hold together. Each gets the budget divided by this number.</dd>
        <dt>Exit and days</dt><dd>Review: every N days, sell what has left the top 2 × N list and keep the rest. Hold: sell N days after buying.</dd>
        <dt>Target, stop-loss</dt><dd>Multiples of ATR(14), the stock's average daily range (on the 5-minute chart, of that day's replay bracket).</dd>
        <dt>Replay pool</dt><dd>How many past daily bars each replay draws its days from.</dd>
      </dl></section>`;
  async function showBacktest() {
    destroyChart();
    document.title = "Backtest | NSE Time Machine";
    if (!S.btf) S.btf = loadBtForm();
    view.innerHTML = `<div class="page-head"><div><h1>Backtest</h1><p class="lede">Run the time machine's picks on past prices with Zerodha's charges. Fill in what you know; MAXO fills in the rest for the most profit.</p></div></div>
      <div class="bt-layout"><div id="btFormWrap"></div><div id="btOut"></div></div>`;
    renderBtForm();
    if (S.btBusy) { setBtButtons(true, false); btProgress("Still working on your last request…", 0.5); }
    if (!S.bt) { try { const d = await api("/api/bt/latest"); if (d && !d.none) S.bt = d; } catch (e) { /* none yet */ } }
    if (routeName() !== "backtest") return;
    if (S.bt) renderBtResult(S.bt); else $("#btOut").insertAdjacentHTML("beforeend", BT_INTRO);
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

  // ------------------------------------------------------------------ router
  let lastFanW = 0;
  window.addEventListener("resize", () => {
    const cv = $("#fan");
    if (S.result && cv && Math.abs(cv.clientWidth - lastFanW) > 4) { lastFanW = cv.clientWidth; paintFan(S.result, false); }
  });
  function route() {
    closeResults();
    if (dlgF.open) dlgF.close();
    const h = location.hash || "#/";
    markNav();
    if (h.startsWith("#/stock/")) {
      const [path, qs] = h.slice(8).split("?");
      showStock(decodeURIComponent(path), /(^|&)run=1/.test(qs || ""));
    } else if (h.startsWith("#/scan")) {
      showScan(/run=1/.test(h));
      if (/run=1/.test(h)) history.replaceState(null, "", "#/scan");
    } else if (h.startsWith("#/strategy")) {
      showStrategy();
    } else if (h.startsWith("#/backtest")) {
      showBacktest();
    } else {
      document.title = "NSE Time Machine";
      showHome();
    }
    window.scrollTo(0, 0);
  }
  window.addEventListener("hashchange", e => { S.prevHash = e.oldURL && e.oldURL.includes("#") ? "#" + e.oldURL.split("#")[1] : null; route(); });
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
