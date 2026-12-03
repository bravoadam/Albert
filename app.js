(function () {
'use strict';
var HL = 'https://api.hyperliquid.xyz/info';
var S = { ledger: null, notes: null, mids: null, midsAt: 0, ext: {}, extAt: {}, lastErr: null, hover: null };

function $(id) { return document.getElementById(id); }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function num(x) { var n = Number(x); return isFinite(n) ? n : null; }
function usd(x, d) { if (x == null) return '–'; d = d == null ? 2 : d; var s = Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }); return (x < 0 ? '-$' : '$') + s; }
function sgn(x, d) { if (x == null) return '–'; return (x >= 0 ? '+' : '-') + usd(Math.abs(x), d).replace('-', ''); }
function pct(x, d) { if (x == null) return '–'; return (x >= 0 ? '+' : '') + x.toFixed(d == null ? 2 : d) + '%'; }
function px(x) { if (x == null) return '–'; var a = Math.abs(x); var d = a >= 1000 ? 2 : a >= 100 ? 3 : a >= 1 ? 4 : a >= 0.01 ? 5 : 7; return Number(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: d }); }
function cls(x) { return x == null ? 'mut' : x >= 0 ? 'up' : 'dn'; }
// ledger timestamps look like "2026-11-28 02:30:20 MST" (America/Phoenix = UTC-7, no DST)
function parseTs(s) { if (!s) return null; var m = String(s).match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)/); if (!m) return null; var t = m[2].length === 5 ? m[2] + ':00' : m[2]; var d = Date.parse(m[1] + 'T' + t + '-07:00'); return isNaN(d) ? null : d; }
function fmtMst(ms) { if (ms == null) return '–'; return new Date(ms).toLocaleString('en-US', { timeZone: 'America/Phoenix', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }) + ' MST'; }
function ago(ms) { var s = Math.max(0, Math.round((Date.now() - ms) / 1000)); if (s < 60) return s + 's'; if (s < 3600) return Math.floor(s / 60) + 'm ' + (s % 60) + 's'; return Math.floor(s / 3600) + 'h ' + Math.floor(s % 3600 / 60) + 'm'; }

function fetchJson(url, opts) { return fetch(url, opts).then(function (r) { if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); }); }

function pollMids() {
  return fetchJson(HL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'allMids' }) })
    .then(function (m) { S.mids = m; S.midsAt = Date.now(); S.lastErr = null; })
    .catch(function (e) { S.lastErr = String(e.message || e); });
}
function pollLedger() {
  return fetchJson('ledger.json?t=' + Date.now(), { cache: 'no-store' }).then(function (l) { S.ledger = l; }).catch(function () {})
    .then(function () { return fetchJson('notes.json?t=' + Date.now(), { cache: 'no-store' }).then(function (n) { S.notes = n; }).catch(function () {}); });
}
// Non-Hyperliquid positions: optional ledger fields enable live prices.
//   Polymarket: token_id (CLOB token). DEX spot: chain + token_address (DexScreener). Else last hourly mark is shown.
function pollExt() {
  if (!S.ledger) return Promise.resolve();
  var jobs = [];
  (S.ledger.open_positions || []).forEach(function (p) {
    if (/^hyperliquid/i.test(p.venue || '')) return;
    var id = p.id;
    if (p.token_id) {
      jobs.push(fetchJson('https://clob.polymarket.com/book?token_id=' + encodeURIComponent(p.token_id)).then(function (b) {
        var best = null; (b.bids || []).forEach(function (x) { var v = num(x.price); if (v != null && (best == null || v > best)) best = v; });
        if (best != null) { S.ext[id] = best; S.extAt[id] = Date.now(); }
      }).catch(function () {}));
    } else if (p.chain && p.token_address) {
      jobs.push(fetchJson('https://api.dexscreener.com/tokens/v1/' + encodeURIComponent(p.chain) + '/' + encodeURIComponent(p.token_address)).then(function (arr) {
        var best = null; (arr || []).forEach(function (x) { var l = x.liquidity && num(x.liquidity.usd) || 0; if (best == null || l > best.l) best = { l: l, p: num(x.priceUsd) }; });
        if (best && best.p != null) { S.ext[id] = best.p; S.extAt[id] = Date.now(); }
      }).catch(function () {}));
    }
  });
  return Promise.all(jobs);
}

// ---------- calculations ----------
function calcPos(p) {
  var hl = /^hyperliquid/i.test(p.venue || '');
  var mark = null, live = false, src = 'last hourly mark';
  if (hl) { var m = S.mids && num(S.mids[p.coin]); if (m != null) { mark = m; live = true; src = 'live'; } }
  else if (S.ext[p.id] != null && Date.now() - S.extAt[p.id] < 60000) { mark = S.ext[p.id]; live = true; src = 'live'; }
  if (mark == null) mark = num(p.mark);
  var d = p.side === 'short' ? -1 : 1, u = null, base = null;
  if (mark != null) {
    if (hl) { u = d * (mark - p.entry) * p.size + (num(p.funding_accrued) || 0); base = p.margin_usd || p.notional_usd; }
    else { var cost = num(p.cost_usd) != null ? p.cost_usd : p.entry * p.size; u = p.size * mark - cost; base = cost; }
  } else u = num(p.unrealized_pnl_usd);
  var stop = num(p.stop), tgt = num(p.target);
  var r = { p: p, hl: hl, mark: mark, live: live, src: src, u: u, uPct: (u != null && base) ? u / base * 100 : null,
            move: mark != null ? d * (mark / p.entry - 1) * 100 : null, stop: stop, tgt: tgt, d: d,
            dStop: (stop != null && mark) ? Math.abs(mark - stop) / mark * 100 : null,
            dTgt: (tgt != null && mark) ? Math.abs(tgt - mark) / mark * 100 : null,
            liq: num(p.est_liq_px), notional: hl && mark != null ? p.size * mark : num(p.notional_usd) || num(p.cost_usd) };
  r.dLiq = (r.liq && mark) ? Math.abs(mark - r.liq) / mark * 100 : null;
  r.stopHit = stop != null && mark != null && (d > 0 ? mark <= stop : mark >= stop);
  r.tgtHit = tgt != null && mark != null && (d > 0 ? mark >= tgt : mark <= tgt);
  return r;
}
function totals() {
  var L = S.ledger, rows = (L.open_positions || []).map(calcPos);
  var upnl = 0, margin = 0, gross = 0, net = 0, anyStale = false;
  rows.forEach(function (r) { upnl += r.u || 0; margin += num(r.p.margin_usd) || 0; gross += r.notional || 0; net += (r.p.side === 'short' ? -1 : 1) * (r.notional || 0); if (!r.live) anyStale = true; });
  var eq = L.cash + upnl, start = L.starting_equity || 10000;
  var realized = (L.closed_trades || []).reduce(function (a, t) { return a + (num(t.realized_pnl_usd) || 0); }, 0);
  var risk = rows.reduce(function (a, r) { return a + (num(r.p.risk_usd_at_stop) || 0); }, 0);
  return { rows: rows, upnl: upnl, eq: eq, start: start, pnl: eq - start, pnlPct: (eq / start - 1) * 100, margin: margin, gross: gross, net: net, free: L.cash - margin, realized: realized, risk: risk, anyStale: anyStale };
}

// ---------- rendering ----------
function card(l, v, s, c, big) { return '<div class="card' + (big ? ' big' : '') + '"><div class="l">' + l + '</div><div class="v ' + (c || '') + '">' + v + '</div>' + (s ? '<div class="s">' + s + '</div>' : '') + '</div>'; }
function renderCards(T) {
  var L = S.ledger;
  $('cards').innerHTML =
    card('Equity' + (T.anyStale ? '' : ' · live'), usd(T.eq), 'cash ' + usd(L.cash) + ' + uPnL ' + sgn(T.upnl), '', true) +
    card('Total P&L vs ' + usd(T.start, 0), sgn(T.pnl) , pct(T.pnlPct), cls(T.pnl), true) +
    card('Unrealized P&L', sgn(T.upnl), (L.open_positions || []).length + ' open', cls(T.upnl)) +
    card('Realized P&L', sgn(T.realized), (L.closed_trades || []).length + ' closed', cls(T.realized)) +
    card('Margin used', usd(T.margin), 'free ' + usd(T.free)) +
    card('Gross / net exposure', usd(T.gross, 0), 'net ' + (T.net >= 0 ? 'long ' : 'short ') + usd(Math.abs(T.net), 0)) +
    card('Risk to all stops', usd(T.risk), pct(T.risk / T.eq * 100) + ' of equity (at open)');
}
function renderAsOf() {
  var L = S.ledger, h = L.equity_history || [], last = h.length ? parseTs(h[h.length - 1].ts) : null;
  var lc = 0; (L.open_positions || []).forEach(function (p) { if (p.last_check_ms > lc) lc = p.last_check_ms; });
  var t = Math.max(last || 0, lc) || null;
  $('asof').innerHTML = 'Positions as of <b>' + esc(fmtMst(t)) + '</b> (hourly update' + (t ? ', ' + ago(t) + ' ago' : '') + ') · prices live, updated <b id="upd">' + (S.midsAt ? ago(S.midsAt) : '–') + '</b> ago';
}
function renderStatus() {
  var el = $('dot'), age = S.midsAt ? Date.now() - S.midsAt : null;
  if (age != null && age < 15000) { el.className = 'dot ok'; $('live-status').textContent = 'LIVE · updated ' + Math.round(age / 1000) + 's ago'; }
  else if (age != null) { el.className = 'dot stale'; $('live-status').textContent = 'STALE · last price ' + ago(S.midsAt) + ' ago' + (S.lastErr ? ' (' + S.lastErr + ')' : ''); }
  else { el.className = 'dot bad'; $('live-status').textContent = S.lastErr ? 'price feed error: ' + S.lastErr : 'connecting…'; }
  var u = $('upd'); if (u) u.textContent = S.midsAt ? ago(S.midsAt) : '–';
}
function posCard(r) {
  var p = r.p, lo, hi;
  var pts = [r.mark, p.entry, r.stop, r.tgt].filter(function (x) { return x != null; });
  lo = Math.min.apply(null, pts); hi = Math.max.apply(null, pts); var pad = (hi - lo) * 0.08 || 1; lo -= pad; hi += pad;
  function at(x) { return Math.max(0, Math.min(100, (x - lo) / (hi - lo) * 100)); }
  var z = '';
  if (r.stop != null) { var a = at(r.stop), b = at(p.entry); z += '<div class="z" style="left:' + Math.min(a, b) + '%;width:' + Math.abs(a - b) + '%;background:#ff5c7a55"></div>'; }
  if (r.tgt != null) { var a2 = at(p.entry), b2 = at(r.tgt); z += '<div class="z" style="left:' + Math.min(a2, b2) + '%;width:' + Math.abs(a2 - b2) + '%;background:#2ee6a655"></div>'; }
  var bar = '<div class="bar">' + z + '<div class="en" style="left:' + at(p.entry) + '%"></div>' + (r.mark != null ? '<div class="mk" style="left:' + at(r.mark) + '%"></div>' : '') + '</div>';
  var alerts = '';
  if (r.stopHit) alerts += '<div class="alert">⚠ Price is through the stop level; the hourly run will close it (live price shown only).</div>';
  if (r.tgtHit) alerts += '<div class="alert">Target level reached; the hourly run will close it.</div>';
  if (!r.live) alerts += '<div class="alert">No live price for this venue; showing last hourly mark.</div>';
  var sideLbl = p.side === 'short' ? 'SHORT' : 'LONG';
  return '<div class="pos"><div class="top"><div><span class="nm">' + esc(p.instrument) + '</span> <span class="pill ' + esc(p.side) + '">' + sideLbl + (p.leverage ? ' ' + esc(p.leverage) + 'x' : '') + '</span> <span class="mut">' + esc(p.id) + ' · ' + esc(p.venue) + '</span></div>' +
    '<div class="' + cls(r.u) + '"><b style="font-size:18px">' + sgn(r.u) + '</b> <span>' + pct(r.uPct) + '</span></div></div>' +
    '<div class="grid">' +
    '<div><span>Mark (' + esc(r.src) + ')</span>' + px(r.mark) + '</div>' +
    '<div><span>Entry</span>' + px(p.entry) + '</div>' +
    '<div><span>Price move</span><b class="' + cls(r.move) + '">' + pct(r.move) + '</b></div>' +
    '<div><span>Size</span>' + esc(Number(p.size).toLocaleString('en-US', { maximumFractionDigits: 4 })) + '</div>' +
    '<div><span>Notional now</span>' + usd(r.notional, 0) + '</div>' +
    '<div><span>Margin</span>' + (p.margin_usd != null ? usd(p.margin_usd) : '–') + '</div>' +
    '<div><span>Stop</span>' + (r.stop != null ? px(r.stop) + ' <span class="mut" style="display:inline">(' + (r.dStop != null ? r.dStop.toFixed(2) + '% away' : '') + ')</span>' : esc(p.stop || '–')) + '</div>' +
    '<div><span>Target</span>' + (r.tgt != null ? px(r.tgt) + ' <span class="mut" style="display:inline">(' + (r.dTgt != null ? r.dTgt.toFixed(2) + '% away' : '') + ')</span>' : esc(p.target || '–')) + '</div>' +
    '<div><span>Liq est</span>' + (r.liq ? px(r.liq) + ' <span class="mut" style="display:inline">(' + (r.dLiq != null ? r.dLiq.toFixed(1) + '% away' : '') + ')</span>' : '–') + '</div>' +
    '<div><span>Risk at stop</span>' + (p.risk_usd_at_stop != null ? usd(p.risk_usd_at_stop) + (p.risk_pct_equity != null ? ' (' + p.risk_pct_equity + '%)' : '') : '–') + '</div>' +
    '<div><span>Funding accrued</span>' + (p.funding_accrued != null ? sgn(p.funding_accrued, 4) : '–') + '</div>' +
    '<div><span>Conviction</span>' + esc(p.conviction || '–') + '</div></div>' +
    bar + '<div class="barl"><span>' + (r.stop != null ? 'stop ' + px(r.stop) : '') + '</span><span>entry ' + px(p.entry) + ' · ▮ now</span><span>' + (r.tgt != null ? 'target ' + px(r.tgt) : '') + '</span></div>' +
    alerts + '<div class="thesis">' + esc(p.thesis || '') + ' <span class="mut">· opened ' + esc(p.opened_at || '') + '</span></div></div>';
}
function renderPositions(T) {
  $('positions').innerHTML = T.rows.length ? T.rows.map(posCard).join('') : '<div class="empty">No open positions (100% cash).</div>';
}
function renderPending() {
  var O = (S.ledger.pending_orders || []).filter(function (o) { return o.status === 'armed'; });
  if (!O.length) { $('pending').innerHTML = '<div class="empty">No armed orders. The watcher fills them intra-hour when a trigger is hit.</div>'; return; }
  var h = '<div class="scroll"><table><tr><th>Order</th><th>Side</th><th>Type</th><th>Trigger</th><th>Live</th><th>Away</th><th>Size</th><th>Stop</th><th>Target</th><th>Risk</th><th>Expires</th></tr>';
  O.forEach(function (o) {
    var live = S.mids && num(S.mids[o.coin]), away = live ? (o.trigger / live - 1) * 100 : null;
    h += '<tr><td>' + esc(o.id) + ' ' + esc(o.coin) + '</td><td>' + esc(o.side) + ' ' + esc(o.leverage) + 'x</td><td>' + esc(o.type === 'stop_entry' ? 'stop-entry' : 'limit') + '</td><td>' + px(o.trigger) + '</td><td>' + px(live) + '</td><td class="mut">' + (away == null ? '–' : pct(away)) + '</td><td>' + usd(num(o.notional_usd), 0) + '</td><td>' + px(o.stop) + '</td><td>' + px(o.target) + '</td><td>' + usd(num(o.risk_usd)) + ' (' + esc(o.risk_pct_equity) + '%)</td><td>' + esc(o.expires || '') + '</td></tr>' +
      '<tr><td colspan="11" class="mut" style="white-space:normal;text-align:left;font-size:12px">' + esc(o.reasoning || '') + '</td></tr>';
  });
  $('pending').innerHTML = h + '</table></div>';
}
function renderClosed() {
  var C = (S.ledger.closed_trades || []).slice().reverse();
  if (!C.length) { $('closed').innerHTML = '<div class="empty">No closed trades yet.</div>'; return; }
  var wins = C.filter(function (t) { return t.realized_pnl_usd > 0; }).length;
  var h = '<div class="mut" style="margin-bottom:8px">' + C.length + ' closed · win rate ' + Math.round(wins / C.length * 100) + '%</div><div class="scroll"><table><tr><th>Trade</th><th>Side</th><th>Entry</th><th>Exit</th><th>Size</th><th>Realized P&amp;L</th><th>Reason</th><th>Closed</th></tr>';
  C.forEach(function (t) { h += '<tr><td>' + esc(t.id) + ' ' + esc(t.instrument) + '</td><td>' + esc(t.side) + (t.leverage ? ' ' + esc(t.leverage) + 'x' : '') + '</td><td>' + px(t.entry) + '</td><td>' + px(num(t.exit)) + '</td><td>' + esc(Number(t.size).toLocaleString('en-US', { maximumFractionDigits: 4 })) + '</td><td class="' + cls(t.realized_pnl_usd) + '">' + sgn(num(t.realized_pnl_usd)) + '</td><td style="white-space:normal;text-align:left;min-width:160px">' + esc(t.exit_reason || '') + '</td><td>' + esc(t.closed_at || '') + '</td></tr>'; });
  $('closed').innerHTML = h + '</table></div>';
}
function sentColor(s) { s = String(s || '').toLowerCase(); if (/bull|construct|positive|greed/.test(s)) return 'up'; if (/bear|negative|fear/.test(s)) return 'dn'; return 'warn'; }
function renderNotes() {
  var n = S.notes, h = '';
  if (!n || (!(n.sentiment || []).length && !(n.market_read || []).length)) { $('notes').innerHTML = '<div class="empty">No sentiment notes yet.</div>'; return; }
  (n.sentiment || []).forEach(function (x) { h += '<div class="note"><b>' + esc(x.token) + '</b><span class="sent ' + sentColor(x.sentiment) + '">' + esc(x.sentiment) + '</span> <span class="mut">' + esc(x.as_of || '') + '</span><div>' + esc(x.read || '') + '</div></div>'; });
  if ((n.market_read || []).length) h += '<div style="margin-top:10px" class="mut">MARKET READ' + (n.updated ? ' · updated ' + esc(n.updated) : '') + '</div><ul class="mr">' + n.market_read.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>';
  $('notes').innerHTML = h;
}

// ---------- chart ----------
function chartPoints(T) {
  var pts = (S.ledger.equity_history || []).map(function (h) { return { t: parseTs(h.ts), v: h.equity, note: h.note }; }).filter(function (p) { return p.t != null && p.v != null; });
  return { pts: pts, live: { t: Date.now(), v: T.eq } };
}
function renderChart(T) {
  var cv = $('chart'), dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  if (!W || !H) return;
  cv.width = W * dpr; cv.height = H * dpr; var g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  var c = chartPoints(T), pts = c.pts, lv = c.live, all = pts.concat([lv]);
  var padL = 56, padR = 12, padT = 10, padB = 22;
  var t0 = all[0].t, t1 = Math.max(lv.t, t0 + 60000);
  var vmin = Math.min(T.start, Math.min.apply(null, all.map(function (p) { return p.v; }))), vmax = Math.max(T.start, Math.max.apply(null, all.map(function (p) { return p.v; })));
  var span = Math.max(vmax - vmin, 20); vmin -= span * 0.15; vmax += span * 0.15;
  function X(t) { return padL + (t - t0) / (t1 - t0) * (W - padL - padR); }
  function Y(v) { return padT + (1 - (v - vmin) / (vmax - vmin)) * (H - padT - padB); }
  g.font = '11px ui-monospace,monospace'; g.fillStyle = '#7d8b9c'; g.strokeStyle = '#1f2a37'; g.lineWidth = 1;
  for (var i = 0; i <= 4; i++) { var v = vmin + (vmax - vmin) * i / 4, y = Y(v); g.beginPath(); g.moveTo(padL, y); g.lineTo(W - padR, y); g.stroke(); g.textAlign = 'right'; g.fillText('$' + v.toFixed(0), padL - 6, y + 4); }
  g.textAlign = 'center';
  for (var k = 0; k <= 3; k++) { var tt = t0 + (t1 - t0) * k / 3; g.fillText(new Date(tt).toLocaleTimeString('en-US', { timeZone: 'America/Phoenix', hour: 'numeric', minute: '2-digit' }), Math.min(W - 30, Math.max(padL + 10, X(tt))), H - 6); }
  g.setLineDash([5, 4]); g.strokeStyle = '#7d8b9c'; g.beginPath(); g.moveTo(padL, Y(T.start)); g.lineTo(W - padR, Y(T.start)); g.stroke(); g.setLineDash([]);
  g.strokeStyle = '#5aa9ff'; g.lineWidth = 2; g.beginPath(); pts.forEach(function (p, i) { i ? g.lineTo(X(p.t), Y(p.v)) : g.moveTo(X(p.t), Y(p.v)); }); g.stroke();
  g.fillStyle = '#5aa9ff'; pts.forEach(function (p) { g.beginPath(); g.arc(X(p.t), Y(p.v), 2.5, 0, 7); g.fill(); });
  var lp = pts[pts.length - 1]; g.strokeStyle = '#2ee6a6'; g.setLineDash([2, 3]); g.beginPath(); g.moveTo(X(lp.t), Y(lp.v)); g.lineTo(X(lv.t), Y(lv.v)); g.stroke(); g.setLineDash([]);
  g.fillStyle = '#2ee6a6'; g.beginPath(); g.arc(X(lv.t), Y(lv.v), 4, 0, 7); g.fill();
  g.textAlign = 'right'; g.fillText('live $' + lv.v.toFixed(2), W - padR - 6, Math.max(padT + 10, Y(lv.v) - 8));
  S.chartGeom = { X: X, Y: Y, all: all };
}
function setupHover() {
  var cv = $('chart'), tip = $('tip');
  function mv(e) { if (!S.chartGeom) return; var r = cv.getBoundingClientRect(), x = (e.touches ? e.touches[0].clientX : e.clientX) - r.left, best = null, bd = 1e9;
    S.chartGeom.all.forEach(function (p, i) { var d = Math.abs(S.chartGeom.X(p.t) - x); if (d < bd) { bd = d; best = p; best.live = i === S.chartGeom.all.length - 1; } });
    if (!best || bd > 40) { tip.style.display = 'none'; return; }
    tip.style.display = 'block'; tip.style.left = Math.min(r.width - 150, Math.max(0, S.chartGeom.X(best.t) - 60)) + 'px'; tip.style.top = Math.max(0, S.chartGeom.Y(best.v) - 30) + 'px';
    tip.textContent = (best.live ? 'LIVE ' : fmtMst(best.t) + ' ') + usd(best.v); }
  cv.addEventListener('mousemove', mv); cv.addEventListener('touchstart', mv, { passive: true }); cv.addEventListener('touchmove', mv, { passive: true });
  cv.addEventListener('mouseleave', function () { tip.style.display = 'none'; });
}

function render() {
  if (!S.ledger) return;
  var T = totals();
  renderCards(T); renderAsOf(); renderStatus(); renderPositions(T); renderPending(); renderClosed(); renderChart(T);
}
var lastStaticKey = '';
function renderNotesOnce() { var k = JSON.stringify(S.notes); if (k !== lastStaticKey) { lastStaticKey = k; renderNotes(); } }

function tick() { pollMids().then(function () { render(); renderNotesOnce(); }); }
setupHover();
pollLedger().then(function () { return pollExt(); }).then(function () { tick(); renderNotesOnce(); });
setInterval(tick, 5000);
setInterval(function () { pollLedger().then(function () { return pollExt(); }); }, 30000);
setInterval(pollExt, 15000);
setInterval(renderStatus, 1000);
window.addEventListener('resize', render);
document.addEventListener('visibilitychange', function () { if (!document.hidden) tick(); });
})();
