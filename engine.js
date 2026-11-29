/* SeeMyRisks engine: parse an IBKR "Your Holdings" paste, price options, run market-fall scenarios,
   and render a self-contained HTML risk report. Runs in the browser and in Node. */
(function (root) {
'use strict';

const MON = {Jan:0,Feb:1,Mar:2,Apr:3,May:4,Jun:5,Jul:6,Aug:7,Sep:8,Oct:9,Nov:10,Dec:11};
const OPT_RE = /^([A-Z][A-Z0-9.\-]{0,9})\s+([A-Z][a-z]{2})(\d{1,2})'(\d{2})\s+(\d+(?:\.\d+)?)\s+(Call|Put|C|P)$/;
const TICK_RE = /^[A-Z][A-Z0-9.\-]{0,9}$/;

// Typical sensitivity to the Nasdaq-100 (QQQ). Users can edit these.
const BETA = {QQQ:1, QQQM:1, CNDX:1, EQQQ:1, TQQQ:3, SQQQ:-3, SPY:0.85, VOO:0.85, IVV:0.85, CSPX:0.85, VTI:0.88, VT:0.8, VWRA:0.8,
  DIA:0.75, IWM:1.0, NVDA:1.5, AMD:1.6, TSLA:2.0, META:1.3, AAPL:1.0, MSFT:1.0, AMZN:1.2, GOOGL:1.1, GOOG:1.1, AVGO:1.4,
  NFLX:1.2, PLTR:2.0, CRWV:2.2, SMCI:2.0, MU:1.6, STX:1.5, WDC:1.5, HPQ:1.0, INTC:1.2, TSM:1.3, ASML:1.3, NVO:0.5, LLY:0.5,
  BRK:0.6, 'BRK.B':0.6, JPM:0.8, V:0.8, MA:0.8, KO:0.4, PG:0.3, JNJ:0.4, XOM:0.5, GLD:0, IAU:0, SGOL:0, SLV:0.2,
  TLT:0, IEF:0, SHY:0, BIL:0, SGOV:0, BND:0, AGG:0, IBIT:2.0, MSTR:2.5, COIN:2.5};
const DIVY = {QQQ:0.005, QQQM:0.005, SPY:0.012, VOO:0.012, IVV:0.012, DIA:0.016, HPQ:0.04, KO:0.03, JNJ:0.03, XOM:0.035, NVO:0.02};

function num(s) {
  if (s == null) return NaN;
  let t = String(s).trim().replace(/^USD|^US\$|^\$|^SGD|^S\$/i, '').replace(/[,\s]/g, '').replace(/^−/, '-');
  if (/^\(.*\)$/.test(t)) t = '-' + t.slice(1, -1);
  if (!/^[+\-]?\d*\.?\d+$/.test(t)) return NaN;
  return parseFloat(t);
}
const isNum = s => !isNaN(num(s));

function parse(text) {
  const toks = String(text).split(/\r?\n|\t/).map(s => s.replace(/ /g, ' ').trim()).filter(s => s && s !== '—' && s !== '-');
  const pos = [], summary = {};
  let shown = null;
  const LABELS = {'Settled Cash':'settledCash','Maintenance Margin':'mm','Excess Liquidity':'el','Buying Power':'bp',
    'Net Liquidation Value':'nlv','Net Liquidation':'nlv','Unrealized P&L':'upl','Total Cash (in USD)':'cash','Total Cash':'cash'};
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (LABELS[t] && isNum(toks[i + 1])) { summary[LABELS[t]] = num(toks[i + 1]); continue; }
    if (t === 'Account') { // "Account" / U1234567 / USD2,403,571.95
      for (let j = i + 1; j <= i + 3 && j < toks.length; j++) if (/^[A-Z]{3}[\d,]+(\.\d+)?$/.test(toks[j])) { summary.nlv = num(toks[j]); summary.ccy = toks[j].slice(0, 3); break; }
      continue;
    }
    const m = t.match(/Showing\s+(\d+)\s+of\s+(\d+)/i); if (m) { shown = [+m[1], +m[2]]; continue; }
    const o = t.match(OPT_RE), stk = TICK_RE.test(t);
    if ((o || stk) && toks[i + 1] && !isNum(toks[i + 1]) && [2, 3, 4, 5].every(k => isNum(toks[i + k]))) {
      const qty = num(toks[i + 2]), mv = num(toks[i + 3]), avg = num(toks[i + 4]);
      if (o) {
        const right = o[6][0] === 'C' ? 'C' : 'P';
        pos.push({kind:'opt', und:o[1], right, K:+o[5], exp:new Date(Date.UTC(2000 + +o[4], MON[o[2]], +o[3])), qty, mv, avg, name:toks[i + 1], label:t});
      } else pos.push({kind:'stk', und:t, qty, mv, avg, name:toks[i + 1], label:t});
      i += 5;
    }
  }
  const cash = summary.cash != null ? summary.cash : summary.settledCash;
  return {positions:pos, cash:cash == null ? NaN : cash, summary, shown};
}

// ---------- Black–Scholes ----------
function ncdf(x) { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989423 * Math.exp(-x * x / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x > 0 ? 1 - p : p; }
function bs(right, S, K, T, r, q, v) {
  if (S <= 0) return right === 'P' ? K * Math.exp(-r * T) : 0;
  if (T <= 0 || v <= 0) return Math.max(right === 'C' ? S - K : K - S, 0);
  const sq = v * Math.sqrt(T), d1 = (Math.log(S / K) + (r - q + v * v / 2) * T) / sq, d2 = d1 - sq;
  const c = S * Math.exp(-q * T) * ncdf(d1) - K * Math.exp(-r * T) * ncdf(d2);
  const val = right === 'C' ? c : c - S * Math.exp(-q * T) + K * Math.exp(-r * T);
  return Math.max(val, Math.max(right === 'C' ? S - K : K - S, 0)); // American floor
}
function impliedVol(right, price, S, K, T, r, q) {
  let lo = 0.01, hi = 4;
  if (bs(right, S, K, T, r, q, lo) >= price) return lo;
  if (bs(right, S, K, T, r, q, hi) <= price) return hi;
  for (let k = 0; k < 80; k++) { const mid = (lo + hi) / 2; if (bs(right, S, K, T, r, q, mid) > price) hi = mid; else lo = mid; }
  return (lo + hi) / 2;
}

// ---------- analysis ----------
function analyze(pf, opt) {
  opt = opt || {};
  const driver = opt.driver || 'QQQ', r = opt.r == null ? 0.04 : opt.r;
  const val = opt.valDate ? new Date(opt.valDate) : new Date();
  const betas = Object.assign({}, BETA, opt.betas || {}), divs = Object.assign({}, DIVY, opt.divs || {});
  const prices = Object.assign({}, opt.prices || {});
  for (const p of pf.positions) if (p.kind === 'stk' && p.qty) prices[p.und] = prices[p.und] || Math.abs(p.mv / p.qty);
  const unds = [...new Set(pf.positions.map(p => p.und))];
  const missing = unds.filter(u => !(prices[u] > 0));
  if (!(prices[driver] > 0)) missing.includes(driver) || missing.push(driver);
  const beta = u => (u in betas ? betas[u] : 1);
  const legs = pf.positions.map(p => {
    const L = Object.assign({}, p, {beta:beta(p.und)});
    if (p.kind === 'opt') {
      L.T = Math.max((p.exp - val) / 864e5, 0.5) / 365;
      L.q = divs[p.und] || 0;
      const S = prices[p.und];
      L.px = Math.abs(p.mv) / (Math.abs(p.qty) * 100);
      L.iv = S > 0 ? impliedVol(p.right, L.px, S, p.K, L.T, r, L.q) : 0.3;
    }
    return L;
  });
  const cash = pf.cash || 0;
  const listed = legs.reduce((a, l) => a + l.mv, 0);
  const nlv = pf.summary.nlv || (cash + listed);
  const other = pf.summary.nlv ? nlv - cash - listed : 0;
  const S0 = prices[driver];

  function legVal(l, m) {
    const S = prices[l.und] * Math.max(0.005, 1 + l.beta * m);
    if (l.kind === 'stk') return l.qty * S;
    if (m === 0) return l.mv;
    return l.qty * 100 * bs(l.right, S, l.K, l.T, r, l.q, l.iv);
  }
  const isShortPut = l => l.kind === 'opt' && l.right === 'P' && l.qty < 0;
  function value(m, variant) {
    let v = cash + other;
    for (const l of legs) {
      if (variant === 'noputs' && isShortPut(l)) { v += l.mv; continue; } // bought back at today's price
      v += legVal(l, m);
    }
    if (variant === 'noputs') v += 0;
    return v;
  }
  const index = m => nlv * (1 + m);
  function solve(f, lo, hi) { // root of f on [lo,hi], f(lo)<0<f(hi) or reverse
    let flo = f(lo); for (let k = 0; k < 60; k++) { const mid = (lo + hi) / 2, fm = f(mid); if ((fm < 0) === (flo < 0)) { lo = mid; flo = fm; } else hi = mid; } return (lo + hi) / 2;
  }
  const wipe = value(-0.99) < 0 ? solve(m => value(m), -0.99, 0) : null;
  const wipeNoPuts = value(-0.99, 'noputs') < 0 ? solve(m => value(m, 'noputs'), -0.99, 0) : null;
  const el = pf.summary.el;
  const marginBound = el > 0 && nlv - value(-0.99) > el ? solve(m => (nlv - value(m)) - el, -0.99, 0) : null;

  const puts = legs.filter(isShortPut).map(l => {
    const commit = l.K * 100 * -l.qty, cost = -l.mv, itm = Math.max(l.K - prices[l.und], 0) * 100 * -l.qty;
    return Object.assign(l, {commit, cost, itm, ratio:cost > 0 ? commit / cost : Infinity});
  }).sort((a, b) => b.ratio - a.ratio);
  let run = 0, runc = 0; for (const p of puts) { run += p.commit; runc += p.cost; p.run = run; p.runCost = runc; }
  const commitment = puts.reduce((a, p) => a + p.commit, 0);

  const calls = {};
  for (const l of legs) if (l.kind === 'opt' && l.right === 'C' && l.qty < 0) (calls[l.und] = calls[l.und] || {short:0, shares:0}).short += -l.qty * 100;
  for (const u in calls) calls[u].shares = legs.filter(l => l.kind === 'stk' && l.und === u).reduce((a, l) => a + l.qty, 0)
      + legs.filter(l => l.kind === 'opt' && l.und === u && l.right === 'C' && l.qty > 0).reduce((a, l) => a + l.qty * 100, 0);
  const shortStock = legs.filter(l => l.kind === 'stk' && l.qty < 0);

  const grid = []; for (let m = -0.8; m <= 0.4001; m += 0.02) grid.push(+m.toFixed(2));
  const curves = grid.map(m => ({m, asis:value(m), noputs:value(m, 'noputs'), index:index(m)}));
  const table = [-0.5, -0.4, -0.3, -0.2, -0.1, 0, 0.1, 0.2, 0.3].map(m => ({m, asis:value(m), noputs:value(m, 'noputs'), index:index(m)}));

  return {driver, S0, r, val, legs, cash, nlv, other, listed, prices, missing, wipe, wipeNoPuts, marginBound, el, mm:pf.summary.mm,
    puts, commitment, calls, shortStock, curves, table, shown:pf.shown, value, index};
}


// ---------- reprice a saved portfolio at new share prices (options keep their implied volatility) ----------
function reprice(a, newPrices, valDate) {
  const val = new Date(valDate || Date.now());
  const positions = a.legs.map(l => {
    const S = newPrices[l.und] > 0 ? newPrices[l.und] : a.prices[l.und];
    let mv;
    if (l.kind === 'stk') mv = l.qty * S;
    else { const T = Math.max((l.exp - val) / 864e5, 0) / 365; mv = l.qty * 100 * bs(l.right, S, l.K, T, a.r, l.q, l.iv); }
    return {kind: l.kind, und: l.und, right: l.right, K: l.K, exp: l.exp, qty: l.qty, mv, avg: l.avg, name: l.name, label: l.label, qtyText: l.qtyText};
  });
  const listed = positions.reduce((t, p) => t + p.mv, 0);
  return {positions, cash: a.cash, summary: {nlv: a.cash + a.other + listed}, shown: a.shown};
}
// ---------- formatting ----------
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
function money(v, d) {
  const a = Math.abs(v), s = v < 0 ? '−' : '';
  if (a >= 1e9) return s + 'US$' + (a / 1e9).toFixed(d == null ? (a >= 1e11 ? 0 : 2) : d) + 'B';
  if (a >= 1e6) return s + 'US$' + (a / 1e6).toFixed(d == null ? 2 : d) + 'm';
  if (a >= 1e4) return s + 'US$' + Math.round(a / 1e3) + 'k';
  return s + 'US$' + Math.round(a).toLocaleString('en-US');
}
const full = v => (v < 0 ? '−' : '') + 'US$' + Math.round(Math.abs(v)).toLocaleString('en-US');
const pct = (v, d) => {
  let k = d == null ? 0 : d;
  // Never show 100% (or 0%) for something that is not exactly 100% (or 0): add decimals instead.
  while (k < 3 && Math.abs(v) < 1 && Math.abs(v) > 0 && (Number(Math.abs(v * 100).toFixed(k)) >= 100 || Number(Math.abs(v * 100).toFixed(k)) === 0)) k++;
  return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v * 100).toFixed(k) + '%';
};
const px = v => v.toLocaleString('en-US', {minimumFractionDigits:2, maximumFractionDigits:2});
const D = d => d.toLocaleDateString('en-GB', {day:'numeric', month:'short', year:'numeric', timeZone:'UTC'});

function chartSVG(a) {
  const W = 760, H = 380, L = 64, R = 16, T = 16, B = 44;
  const xs = a.curves.map(c => c.m), ys = a.curves.flatMap(c => a.puts.length ? [c.asis, c.noputs, c.index] : [c.asis, c.index]);
  const x0 = xs[0], x1 = xs[xs.length - 1];
  let y0 = Math.min(0, ...ys), y1 = Math.max(...ys);
  const step = niceStep((y1 - y0) / 6); y0 = Math.floor(y0 / step) * step; y1 = Math.ceil(y1 / step) * step;
  const X = m => L + (m - x0) / (x1 - x0) * (W - L - R), Y = v => T + (y1 - v) / (y1 - y0) * (H - T - B);
  let g = '';
  for (let v = y0; v <= y1 + 1e-6; v += step) g += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--grid)"${Math.abs(v) < 1e-6 ? ' stroke="var(--ink-2)" stroke-width="1.5"' : ''}/><text x="${L - 8}" y="${Y(v) + 4}" text-anchor="end">${money(v, 1)}</text>`;
  for (let m = -0.8; m <= 0.4001; m += 0.2) g += `<line x1="${X(m)}" x2="${X(m)}" y1="${T}" y2="${H - B}" stroke="var(--grid)"/><text x="${X(m)}" y="${H - B + 18}" text-anchor="middle">${pct(Math.round(m * 100) / 100)}</text>`;
  const path = k => 'M' + a.curves.map(c => X(c.m).toFixed(1) + ',' + Y(c[k]).toFixed(1)).join('L');
  let marks = `<line x1="${X(0)}" x2="${X(0)}" y1="${T}" y2="${H - B}" stroke="var(--muted)" stroke-dasharray="3 4"/>`;
  if (a.wipe != null) marks += `<circle cx="${X(a.wipe)}" cy="${Y(0)}" r="5" fill="var(--s1)"/><text x="${X(a.wipe) + 8}" y="${Y(0) - 8}" fill="var(--s1)" style="font-family:var(--body);font-size:12px;font-weight:600">Wiped out at ${a.driver} ${pct(a.wipe)}</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Account value as ${a.driver} rises or falls"><g class="axis">${g}</g>
<path d="${path('index')}" fill="none" stroke="var(--s3)" stroke-width="2.5"/>${a.puts.length ? `<path d="${path('noputs')}" fill="none" stroke="var(--s2)" stroke-width="2.5"/>` : ''}
<path d="${path('asis')}" fill="none" stroke="var(--s1)" stroke-width="3"/>${marks}
<text x="${(L + W - R) / 2}" y="${H - 6}" text-anchor="middle" class="axis-title">${a.driver} change from today${a.S0 > 0 ? ' (' + px(a.S0) + ')' : ''}</text></svg>`;
}

// ---------- past crashes, replayed on this portfolio ----------
const CRASHES = {
  QQQ: [['2020 Covid crash', 'Feb–Mar 2020', -0.28], ['2022 rate-rise bear market', 'Nov 2021–Dec 2022', -0.35], ['2008 financial crisis', 'Oct 2007–Mar 2009', -0.54], ['2000–02 dot-com crash', 'Mar 2000–Oct 2002', -0.83]],
  SPY: [['2020 Covid crash', 'Feb–Mar 2020', -0.34], ['2022 rate-rise bear market', 'Jan–Oct 2022', -0.25], ['2008 financial crisis', 'Oct 2007–Mar 2009', -0.57], ['2000–02 dot-com crash', 'Mar 2000–Oct 2002', -0.49]]
};
function crashSVG(a) {
  const list = CRASHES[a.driver] || CRASHES.QQQ;
  const W = 760, L = 210, R = 150, rowH = 74, T = 10, H = T + list.length * rowH + 30;
  const X = f => L + Math.min(Math.max(f, 0), 1) * (W - L - R);
  let g = '';
  for (let k = 0; k <= 4; k++) { const f = k / 4; g += `<line x1="${X(f)}" x2="${X(f)}" y1="${T}" y2="${H - 26}" stroke="var(--grid)"/><text x="${X(f)}" y="${H - 8}" text-anchor="middle" class="ax">−${f * 100}%</text>`; }
  list.forEach(([name, when, m], i) => {
    const y = T + i * rowH, v = a.value(m), loss = 1 - v / a.nlv, wiped = v <= 0;
    const lab = wiped ? (v < -1000 ? `Wiped out, owes ${money(-v)}` : 'Wiped out') : `${pct(-loss)} · ${money(v)} left`;
    g += `<text x="0" y="${y + 20}" class="nm">${esc(name)}</text><text x="0" y="${y + 38}" class="ax">${esc(when)}</text>
<rect x="${L}" y="${y + 8}" width="${Math.max(2, X(loss) - L)}" height="20" rx="3" fill="var(--s1)"/>
<text x="${X(loss) + 8}" y="${y + 23}" class="vl" fill="var(--s1)">${lab}</text>
<rect x="${L}" y="${y + 34}" width="${Math.max(2, X(-m) - L)}" height="14" rx="3" fill="var(--s3)"/>
<text x="${X(-m) + 8}" y="${y + 46}" class="ax">${a.driver} ${pct(m)}</text>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Loss in past crashes compared with ${a.driver}"><style>.nm{fill:var(--ink);font:600 14px var(--body)}.ax{fill:var(--muted);font:12px var(--mono)}.vl{font:700 14px var(--body)}</style>${g}</svg>`;
}
function niceStep(raw) { const p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; }

const CSS = `:root{--bg:#e7e4df;--surface:#fff;--ink:#161412;--ink-2:#5d5853;--muted:#837d76;--rule:#cfcac2;--grid:#e3dfd9;--s1:#c8371e;--s2:#2b3a55;--s3:#9a948c;--danger-bg:#f8e7e3;--danger:#b3261e;--ok-bg:#e6f0e6;--ok:#2f6b3f;--display:"Schibsted Grotesk",system-ui,sans-serif;--body:"Schibsted Grotesk",system-ui,sans-serif;--mono:"JetBrains Mono",ui-monospace,Menlo,monospace}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#171513;--surface:#221f1c;--ink:#efebe5;--ink-2:#c3bcb3;--muted:#a8a199;--rule:#3a3531;--grid:#2c2824;--s1:#ec5a3e;--s2:#9fb0cc;--s3:#7d776f;--danger-bg:#3a1f1d;--danger:#f19a93;--ok-bg:#1d3322;--ok:#8fd19e;color-scheme:dark}}
:root[data-theme="dark"]{--bg:#171513;--surface:#221f1c;--ink:#efebe5;--ink-2:#c3bcb3;--muted:#a8a199;--rule:#3a3531;--grid:#2c2824;--s1:#ec5a3e;--s2:#9fb0cc;--s3:#7d776f;--danger-bg:#3a1f1d;--danger:#f19a93;--ok-bg:#1d3322;--ok:#8fd19e;color-scheme:dark}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font-family:var(--body);font-size:16px;line-height:1.55}
.wrap{max-width:860px;margin:0 auto;padding:32px 16px 56px;display:grid;gap:32px}
h1{font-family:var(--display);font-weight:800;font-size:clamp(28px,5vw,38px);line-height:1.15;margin:0}
h2{font-family:var(--display);font-weight:600;font-size:23px;margin:0 0 6px}
p{margin:0;max-width:68ch;color:var(--ink-2)}.small{font-size:13px;color:var(--muted)}
.eyebrow{font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);font-weight:600;margin-bottom:8px}
.lede{font-size:18px;margin-top:12px}
.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}
.fact{background:var(--surface);border:1px solid var(--rule);border-radius:8px;padding:14px 16px}
.fact b{display:block;font-family:var(--mono);font-size:21px;font-weight:500;font-variant-numeric:tabular-nums}
.fact span{font-size:13px;color:var(--muted)}.fact.bad{background:var(--danger-bg);border-color:transparent}.fact.bad b{color:var(--danger)}
.panel{background:var(--surface);border:1px solid var(--rule);border-radius:10px;padding:20px;display:grid;gap:12px;min-width:0}
.callout{background:var(--danger-bg);border-radius:10px;padding:16px 18px;display:grid;gap:8px}.callout p{color:var(--ink)}
.good{background:var(--ok-bg)}
.legend{display:flex;flex-wrap:wrap;gap:16px;font-size:14px;color:var(--ink-2)}
.legend i{display:inline-block;width:14px;height:3px;border-radius:2px;vertical-align:middle;margin-right:6px}
svg{display:block;width:100%;height:auto;overflow:visible}.axis text{fill:var(--muted);font-family:var(--mono);font-size:11px}
.axis-title{fill:var(--muted);font-size:12px}
.tbl{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:14px;font-variant-numeric:tabular-nums}
th,td{padding:8px 10px;border-bottom:1px solid var(--rule);text-align:right;vertical-align:top}th:first-child,td:first-child{text-align:left}
th{font-weight:600;color:var(--muted);font-size:12px;text-transform:uppercase;letter-spacing:.04em}
td small{display:block;color:var(--muted);font-size:12px}.neg{color:var(--danger)}.pos{color:var(--ok)}
ol,ul{margin:0;padding-left:20px;color:var(--ink-2)}li{margin:4px 0}`;

function render(a, o) {
  o = o || {};
  const title = o.title || `Portfolio Risk – ${D(a.val)}`;
  const shortfall = a.commitment - a.cash;
  const comRatio = a.commitment / a.nlv;
  const facts = [
    [money(a.nlv), 'Account value now', ''],
    [o.cashText || money(a.cash), o.cashLabel || 'Cash in the account', ''],
    a.commitment ? [money(a.commitment), `Shares you must buy if all sold puts are exercised (${comRatio.toFixed(2)}× the account)`, a.commitment > a.cash ? 'bad' : ''] : ['None', 'Sold puts: no promises to buy more shares', ''],
    [a.wipe != null ? `${a.driver} ${pct(a.wipe)}` : 'None', a.wipe != null ? (a.S0 > 0 ? `Fall that wipes the account out (${a.driver} ≈ ${px(a.S0 * (1 + a.wipe))})` : 'Fall that wipes the account out') : 'Fall that wipes the account out – none without borrowing', a.wipe != null && a.wipe > -0.6 ? 'bad' : ''],
  ];
  if (a.marginBound != null) facts.push([`${a.driver} ${pct(a.marginBound)}`, 'Margin call at the latest by this fall – likely earlier', a.marginBound > -0.4 ? 'bad' : '']);
  if (a.S0 > 0) facts.push([Math.round(a.nlv / a.S0).toLocaleString('en-US'), `Account value in ${a.driver} shares`, '']);
  else facts.push([pct(a.value(-0.3) / a.nlv - 1), `If ${a.driver} falls 30%`, a.value(-0.3) / a.nlv - 1 < -0.4 ? 'bad' : '']);

  const verdict = a.commitment > a.cash
    ? `The sold puts promise to buy ${money(a.commitment)} of shares, but the account holds ${money(a.cash)} in cash. If they are all exercised, about <b>${money(shortfall)}</b> would have to be borrowed from the broker – at exactly the moment prices have fallen.`
    : a.commitment > 0 ? `The sold puts (${money(a.commitment)}) are covered by the cash in the account (${money(a.cash)}). If they are exercised, the shares can be paid for without borrowing.`
    : `There are no sold puts. Losses come only from the shares and options actually held.`;

  const putsRows = a.puts.map((p, i) => `<tr><td>${i + 1}. ${esc(p.label)} ×${-p.qty}<small>${a.driver === p.und || 1 ? `${p.und} ${px(a.prices[p.und])}: ${a.prices[p.und] >= p.K ? pct(a.prices[p.und] / p.K - 1, 1) + ' above strike' : 'US$' + px(p.K - a.prices[p.und]) + ' below strike'} · expires ${D(p.exp)}` : ''}</small></td><td>${full(p.commit)}</td><td>${full(p.cost)}</td><td>${p.itm > 0 ? full(p.itm) : '–'}</td><td><b>${isFinite(p.ratio) ? p.ratio.toFixed(1) : '∞'}</b></td><td>${money(p.run)}<small>${money(p.runCost)} spent</small></td></tr>`).join('');

  const callRows = Object.entries(a.calls).map(([u, c]) => `<tr><td>${u}</td><td>${c.short.toLocaleString()}</td><td>${c.shares.toLocaleString()}</td><td class="${c.shares >= c.short ? 'pos' : 'neg'}">${c.shares >= c.short ? 'Covered' : 'Not covered: ' + (c.short - c.shares).toLocaleString() + ' shares'}</td></tr>`).join('');

  const tRows = a.table.map(t => `<tr><td>${a.driver} ${pct(t.m)}${a.S0 > 0 ? '<small>' + px(a.S0 * (1 + t.m)) + '</small>' : ''}</td><td class="${t.asis < 0 ? 'neg' : ''}">${money(t.asis)}<small>${pct(t.asis / a.nlv - 1)}</small></td>${a.puts.length ? `<td>${money(t.noputs)}<small>${pct(t.noputs / a.nlv - 1)}</small></td>` : ''}<td>${money(t.index)}<small>${pct(t.m)}</small></td></tr>`).join('');

  const legRows = a.legs.map(l => `<tr><td>${esc(l.label)}</td><td>${l.qtyText != null ? esc(l.qtyText) : l.qty.toLocaleString()}</td><td>${full(l.mv)}</td><td>${l.beta}</td><td>${l.kind === 'opt' ? (l.iv * 100).toFixed(0) + '%' : '–'}</td></tr>`).join('');

  const notes = [];
  if (Math.abs(a.other) > Math.max(1000, a.nlv * 0.002)) notes.push(`About ${money(a.other)} of the account value is not in the pasted list${a.shown ? ` (the screen shows ${a.shown[0]} of ${a.shown[1]} positions)` : ''}; it is kept constant in every scenario.`);
  if (a.shortStock.length) notes.push(`Short shares (${a.shortStock.map(s => s.und).join(', ')}) lose money if prices rise and have no limit on that loss.`);
  const naked = Object.entries(a.calls).filter(([, c]) => c.shares < c.short).map(([u]) => u);
  if (naked.length) notes.push(`Sold calls on ${naked.join(', ')} are not fully covered by shares – a sharp rise there has no limit on losses.`);

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Schibsted+Grotesk:wght@400;500;700;800&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet"><style>${CSS}</style>${o.head || ''}</head><body>${o.header || ''}<main class="wrap">
<header><p class="eyebrow">${esc(o.eyebrow || 'SeeMyRisks · portfolio risk check')}</p><h1>${esc(o.h1 || 'What a market fall would do to this account')}</h1>
<p class="lede">${esc(o.subtitle || `Positions as pasted, prices as of ${D(a.val)} · US dollars`)}</p></header>
${o.top || ''}
<section class="facts">${facts.map(f => `<div class="fact ${f[2]}"><b>${f[0]}</b><span>${f[1]}</span></div>`).join('')}</section>
<section class="callout${a.commitment > a.cash ? '' : ' good'}"><p>${verdict}</p></section>
${o.mid || ''}
<section class="panel"><h2>If a past crash happened again</h2>
<p>Each red bar is what this portfolio would lose if ${a.driver} fell as much as it did in that crash, all at once. The grey bar is ${a.driver} itself. A red bar longer than the grey one means the portfolio falls harder than the market.</p>
<div class="legend"><span><i style="background:var(--s1)"></i>This portfolio</span><span><i style="background:var(--s3)"></i>${a.driver} itself</span></div>
${crashSVG(a)}
<p class="small">Peak-to-trough falls of the ${a.driver === 'SPY' ? 'S&amp;P 500' : 'Nasdaq-100'}. Same method as the chart below: each holding moves with ${a.driver} by its beta; options repriced at today's volatility.</p></section>
<section class="panel"><h2>Account value after a market move</h2>
<p>Each line shows what would be left if ${a.driver} moves from today's level${a.S0 > 0 ? ' (' + px(a.S0) + ')' : ''} by the amount on the bottom axis. Below zero, the account would owe the broker money.</p>
<div class="legend"><span><i style="background:var(--s1)"></i>As it is now</span>${a.puts.length ? '<span><i style="background:var(--s2)"></i>Sold puts bought back today</span>' : ''}<span><i style="background:var(--s3)"></i>Same money all in ${a.driver}</span></div>
${chartSVG(a)}
<div class="tbl"><table><tr><th>If ${a.driver} moves</th><th>As it is now</th>${a.puts.length ? '<th>Sold puts bought back</th>' : ''}<th>All in ${a.driver}</th></tr>${tRows}</table></div>
<p class="small">Estimate. Each holding moves by its sensitivity (beta) to ${a.driver} – listed at the bottom; options repriced with Black–Scholes at the volatility implied by today's prices, moved instantly. Real falls also raise volatility, which makes sold options cost more – so actual losses on sold puts are usually larger.</p></section>
${a.puts.length ? `<section class="panel"><h2>Sold puts, ranked by commitment removed per dollar spent</h2>
<p>"Commitment" is what you must pay if the shares are put to you (strike × 100 × contracts). "Cost to close" is today's market value. Close from the top down: each dollar there removes the most obligation.</p>
<div class="tbl"><table><tr><th>Sold put</th><th>Commitment</th><th>Cost to close</th><th>Already lost (in the money)</th><th>Commitment per US$1</th><th>Running total removed</th></tr>${putsRows}</table></div></section>` : ''}
${callRows ? `<section class="panel"><h2>Sold calls: covered or not?</h2><p>A sold call backed by shares you own cannot cause a margin call – it only caps your gain. A sold call without shares can lose without limit.</p>
<div class="tbl"><table><tr><th>Stock</th><th>Shares promised (calls sold)</th><th>Shares owned or bought calls</th><th>Status</th></tr>${callRows}</table></div></section>` : ''}
${notes.length ? `<section class="panel"><h2>Also worth knowing</h2><ul>${notes.map(n => `<li>${n}</li>`).join('')}</ul></section>` : ''}
<section class="panel"><h2>Falling is fast; climbing back takes years</h2>
<div class="tbl"><table><tr><th>Fall</th><th>Gain needed to get back</th><th>Years at 10% a year</th><th>Years at 7% a year</th></tr>
<tr><td>−20%</td><td>+25%</td><td>about 2⅓</td><td>about 3⅓</td></tr><tr><td>−30%</td><td>+43%</td><td>about 3¾</td><td>about 5¼</td></tr>
<tr><td>−50%</td><td>+100%</td><td>about 7.3</td><td>about 10</td></tr><tr><td>−80%</td><td>+400%</td><td>about 17</td><td>about 24</td></tr>
<tr><td>Wiped out or in debt</td><td colspan="3">Cannot recover – the debt must be repaid first</td></tr></table></div>
<p class="small">The Nasdaq-100 fell about 83% in 2000–02 and took about 15 years to regain its high; it fell about 54% in 2007–09 and about 35% in 2022.</p></section>
${o.bottom || ''}
<section class="panel"><h2>Holdings used and assumptions</h2>
<div class="tbl"><table><tr><th>Position</th><th>Qty</th><th>Market value</th><th>Beta to ${a.driver}</th><th>Implied vol</th></tr>${legRows}
<tr><td>Cash</td><td></td><td>${full(a.cash)}</td><td>0</td><td></td></tr></table></div>
<p class="small">Interest rate ${(a.r * 100).toFixed(1)}%. Option prices = market value ÷ (contracts × 100). Margin-call level is a bound from the broker's excess liquidity: the call comes no later than this, and usually earlier, because the margin required rises as prices fall. This is an educational estimate, not financial advice.</p></section>
<footer class="small">${esc(o.footer || 'Made with SeeMyRisks · seemyrisks.com · Educational estimate, not financial advice.')}</footer>
</main>${o.footerHTML || ''}</body></html>`;
}

const api = {parse, analyze, render, reprice, bs, impliedVol, money, pct, px, full, D, BETA, chartSVG};
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SMR = api;
})(typeof window !== 'undefined' ? window : globalThis);
