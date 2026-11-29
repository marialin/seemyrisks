/* SeeMyRisks web app: sign-in (Supabase), paste holdings, risk report, private saved reports. */
(function () {
'use strict';
const $ = id => document.getElementById(id);
const CFG = window.SMR_CONFIG || {};
const today = () => new Date().toISOString().slice(0, 10);
const scrub = t => String(t).replace(/\bU\d{6,9}\b/g, '[account]');
let current = null, overrides = {prices: {}, betas: {}}, lastHTML = '', lastSummary = '', user = null;
let base = null; // {row, a0: analysis at saved prices, live: {prices, date, at, missing} | null}

const configured = CFG.supabaseUrl && !/PASTE/.test(CFG.supabaseUrl) && CFG.supabaseAnonKey && !/PASTE/.test(CFG.supabaseAnonKey);
const sb = configured && window.supabase ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey) : null;
const redirect = location.origin + location.pathname;
// Feature counts for Google Tag Manager / Analytics. Only event names – never holdings, amounts or emails.
const track = (name) => { try { (window.dataLayer = window.dataLayer || []).push({event: 'smr_' + name}); } catch (e) {} };

// ---------- analysis UI ----------
function settings() { return {valDate: ($('valDate').value || today()) + 'T00:00:00Z', driver: $('driver').value, r: (parseFloat($('rate').value) || 0) / 100}; }

function fillUnderlyings(pf) {
  const a = SMR.analyze(pf, Object.assign(settings(), {prices: overrides.prices, betas: overrides.betas}));
  const tb = $('unds'); tb.textContent = '';
  const unds = [...new Set(pf.positions.map(p => p.und).concat([a.driver]))];
  for (const u of unds) {
    const tr = document.createElement('tr');
    const held = pf.positions.some(p => p.und === u && p.kind === 'stk');
    const price = a.prices[u];
    const beta = u in overrides.betas ? overrides.betas[u] : (u in SMR.BETA ? SMR.BETA[u] : 1);
    const td1 = document.createElement('td'); td1.textContent = u; tr.appendChild(td1);
    const td2 = document.createElement('td'); const ip = document.createElement('input');
    ip.type = 'number'; ip.step = '0.01'; ip.id = 'px-' + u; ip.setAttribute('aria-label', u + ' price');
    ip.value = price > 0 ? price.toFixed(2) : ''; if (!(price > 0)) ip.className = 'req';
    ip.addEventListener('change', () => { const v = parseFloat(ip.value); if (v > 0) { overrides.prices[u] = v; ip.className = ''; } });
    td2.appendChild(ip); tr.appendChild(td2);
    const td3 = document.createElement('td'); const ib = document.createElement('input');
    ib.type = 'number'; ib.step = '0.05'; ib.id = 'beta-' + u; ib.setAttribute('aria-label', u + ' beta'); ib.value = beta;
    ib.addEventListener('change', () => { const v = parseFloat(ib.value); if (!isNaN(v)) overrides.betas[u] = v; });
    td3.appendChild(ib); tr.appendChild(td3);
    const td4 = document.createElement('td'); td4.className = 'note'; td4.textContent = held ? 'market value' : (price > 0 ? 'entered' : 'needed'); tr.appendChild(td4);
    tb.appendChild(tr);
  }
}

function parseNow() {
  const pf = SMR.parse($('paste').value);
  const n = pf.positions.length;
  if (!n) { $('posBox').hidden = true; $('parseMsg').textContent = 'No positions found yet. Copy from "Your Holdings" down to "Total Cash" and paste again.'; $('unds').textContent = ''; return null; }
  const nu = new Set(pf.positions.map(p => p.und)).size, no = pf.positions.filter(p => p.kind === 'opt').length;
  const bits = [`Found ${n} position${n > 1 ? 's' : ''} (${n - no} share${n - no === 1 ? '' : 's'}/ETF lines, ${no} option${no === 1 ? '' : 's'}) on ${nu} ticker${nu > 1 ? 's' : ''}`];
  bits.push(isNaN(pf.cash) ? 'no cash line (counted as 0)' : `cash ${SMR.full(pf.cash)}`);
  if (pf.summary.nlv) bits.push(`account value ${SMR.full(pf.summary.nlv)}`);
  if (pf.shown && pf.shown[0] < pf.shown[1]) bits.push(`screen shows ${pf.shown[0]} of ${pf.shown[1]} positions – the missing value is kept constant`);
  $('parseMsg').textContent = bits.join(' · ') + '.';
  showPositions(pf);
  return pf;
}


// ---------- read-back of every pasted position, 10 per page ----------
const PER_PAGE = 10; let posPage = 1, posPf = null;
function showPositions(pf, page) {
  if (pf !== posPf) { posPf = pf; posPage = 1; }
  if (page) posPage = page;
  const list = pf.positions, n = list.length, pages = Math.max(1, Math.ceil(n / PER_PAGE));
  posPage = Math.min(Math.max(1, posPage), pages);
  const from = (posPage - 1) * PER_PAGE;
  $('posBox').hidden = false;
  const no = list.filter(p => p.kind === 'opt').length;
  $('posCount').textContent = `Showing ${from + 1}–${Math.min(from + PER_PAGE, n)} of ${n} positions (${n - no} shares/ETFs, ${no} options).`;
  const tb = $('posRows'); tb.textContent = '';
  list.slice(from, from + PER_PAGE).forEach((p, i) => {
    const tr = document.createElement('tr');
    const type = p.kind === 'opt' ? (p.qty < 0 ? 'Sold ' : 'Bought ') + (p.right === 'P' ? 'put' : 'call') : (p.qty < 0 ? 'Short shares' : 'Shares');
    [String(from + i + 1), p.label, type, p.qty.toLocaleString('en-US'), SMR.full(p.mv)].forEach(v => { const td = document.createElement('td'); td.textContent = v; tr.appendChild(td); });
    tb.appendChild(tr);
  });
  const pg = $('pager'); pg.textContent = '';
  if (pages > 1) {
    const btn = (label, target, cur, aria) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; if (aria) b.setAttribute('aria-label', aria); if (cur) b.setAttribute('aria-current', 'page'); if (target < 1 || target > pages) b.disabled = true; else b.onclick = () => showPositions(pf, target); pg.appendChild(b); };
    btn('‹', posPage - 1, false, 'Previous page');
    for (let k = 1; k <= pages; k++) {
      if (pages > 9 && k !== 1 && k !== pages && Math.abs(k - posPage) > 2) { if (k === 2 || k === pages - 1) { const s = document.createElement('span'); s.className = 'note'; s.textContent = '…'; pg.appendChild(s); } continue; }
      btn(String(k), k, k === posPage, 'Page ' + k);
    }
    btn('›', posPage + 1, false, 'Next page');
  }
  // reconcile: listed market values + cash vs the account value on the screen
  const listed = list.reduce((a, p) => a + p.mv, 0), cash = isNaN(pf.cash) ? 0 : pf.cash, total = listed + cash;
  const chk = $('posCheck'); chk.textContent = '';
  const line = `Positions ${SMR.full(listed)} + cash ${SMR.full(cash)} = ${SMR.full(total)}`;
  if (pf.summary.nlv) {
    const diff = pf.summary.nlv - total, small = Math.abs(diff) <= Math.max(100, pf.summary.nlv * 0.0005);
    const span = document.createElement('span'); const hidden = pf.shown && pf.shown[0] < pf.shown[1]; span.className = small ? 'ok' : hidden ? '' : 'warnTxt';
    span.textContent = small ? `${line} – matches the account value ${SMR.full(pf.summary.nlv)}. ✓`
      : `${line}; the account value is ${SMR.full(pf.summary.nlv)}, a difference of ${SMR.full(diff)}` + (pf.shown && pf.shown[0] < pf.shown[1] ? ` – that is the ${pf.shown[1] - pf.shown[0]} position${pf.shown[1] - pf.shown[0] > 1 ? 's' : ''} your IBKR screen did not show, kept at that value.` : ' – check that every position was copied.');
    chk.appendChild(span);
  } else chk.textContent = line + '. Paste the account summary too to check it against your account value.';
}

function stat(v, label, cls) { const d = document.createElement('div'); d.className = 'stat ' + (cls || ''); const b = document.createElement('b'); b.textContent = v; const s = document.createElement('span'); s.textContent = label; d.append(b, s); return d; }

function analyzeText(text, opts) { return SMR.analyze(SMR.parse(text), opts); }

function run() {
  const pf = parseNow(); if (!pf) return;
  document.querySelectorAll('#unds input[id^="px-"]').forEach(ip => { const v = parseFloat(ip.value); if (v > 0) overrides.prices[ip.id.slice(3)] = v; });
  document.querySelectorAll('#unds input[id^="beta-"]').forEach(ib => { const v = parseFloat(ib.value); if (!isNaN(v)) overrides.betas[ib.id.slice(5)] = v; });
  const a = SMR.analyze(pf, Object.assign(settings(), {prices: overrides.prices, betas: overrides.betas}));
  if (a.missing.length) { fillUnderlyings(pf); $('parseMsg').textContent = 'Enter a price for: ' + a.missing.join(', ') + ' (options on shares you do not hold need the share price).'; return; }
  current = a;
  if ($('sampleTag').hidden) track('run_check');
  showResult(a);
  fillUnderlyings(pf);
  return a;
}

function showResult(a) {
  current = a;
  const S = $('stats'); S.textContent = '';
  const t30 = a.value(-0.3) / a.nlv - 1;
  S.append(
    stat(SMR.money(a.nlv), 'Account value'),
    stat(SMR.money(a.commitment), 'Sold puts: shares you must buy', a.commitment > a.cash ? 'bad' : a.commitment ? 'good' : ''),
    stat(a.wipe != null ? `${a.driver} ${SMR.pct(a.wipe)}` : 'None', 'Fall that wipes the account out', a.wipe == null ? 'good' : a.wipe > -0.85 ? 'bad' : ''),
    stat(SMR.pct(t30), `Your account if ${a.driver} falls 30%`, t30 < -0.33 ? 'bad' : '')
  );
  const v = $('verdict');
  if (a.commitment > a.cash) { v.className = 'verdict'; v.textContent = `Your sold puts promise ${SMR.money(a.commitment)} of purchases but you hold ${SMR.money(a.cash)} in cash. If all are exercised you would borrow about ${SMR.money(a.commitment - a.cash)} – just as prices have fallen.`; }
  else if (a.commitment > 0) { v.className = 'verdict good'; v.textContent = `Your sold puts (${SMR.money(a.commitment)}) are covered by your cash (${SMR.money(a.cash)}). No borrowing is needed if they are exercised.`; }
  else { v.className = 'verdict good'; v.textContent = 'No sold puts: no promises to buy more shares in a fall.'; }
  showReport(a);
  lastSummary = summaryText(a);
  $('wa').href = 'https://wa.me/?text=' + encodeURIComponent(lastSummary);
  $('download').disabled = false; $('save').disabled = !user || isSample(); $('save2').hidden = !user;
}

function showReport(a) {
  const d = new Date(a.val);
  lastHTML = SMR.render(a, {title: `Portfolio Risk – ${SMR.D(d)}`, subtitle: `Positions as pasted · prices as of ${SMR.D(d)} · US dollars`});
  $('repTitle').textContent = ($('sampleTag').hidden ? 'Full report – ' : 'Example report – ') + SMR.D(d);
  const f = $('frame');
  f.onload = () => { try { f.style.height = (f.contentDocument.documentElement.scrollHeight + 8) + 'px'; } catch (e) { f.style.height = '2400px'; } };
  f.srcdoc = lastHTML;
}

function summaryText(a) {
  const lines = [`SeeMyRisks check – ${SMR.D(new Date(a.val))}`, `Account value: ${SMR.money(a.nlv)}`, `Cash: ${SMR.money(a.cash)}`];
  if (a.commitment) lines.push(`Sold puts commit: ${SMR.money(a.commitment)} (${(a.commitment / a.nlv).toFixed(2)}× the account)` + (a.commitment > a.cash ? ` – about ${SMR.money(a.commitment - a.cash)} to borrow if all are exercised` : ' – covered by cash'));
  lines.push(a.wipe != null ? `Wiped out if ${a.driver} falls ${Math.round(-a.wipe * 100)}%` : `Not wiped out even if ${a.driver} falls 99%`);
  lines.push(`If ${a.driver} falls 30%: account ${SMR.pct(a.value(-0.3) / a.nlv - 1)}`);
  lines.push(`If ${a.driver} rises 20%: account ${SMR.pct(a.value(0.2) / a.nlv - 1)}`);
  lines.push('Check yours at https://seemyrisks.com (educational estimate, not advice)');
  return lines.join('\n');
}

// ---------- actions ----------
$('download').onclick = () => {
  if (!lastHTML) return;
  const name = 'SeeMyRisks_Report_' + (($('valDate').value || today()).replace(/-/g, '')) + '.html';
  const url = URL.createObjectURL(new Blob([lastHTML], {type: 'text/html'}));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  track('download_report');
  $('actMsg').textContent = 'Report downloaded as ' + name + '. Attach it in WhatsApp to send the full report.';
};
$('copy').onclick = () => {
  if (!lastSummary) return;
  (navigator.clipboard ? navigator.clipboard.writeText(lastSummary) : Promise.reject())
    .then(() => { $('actMsg').textContent = 'Summary copied – paste it into WhatsApp.'; })
    .catch(() => { $('actMsg').textContent = lastSummary; });
};
$('wa').addEventListener('click', e => { if (!lastSummary) e.preventDefault(); else track('share_whatsapp'); });
$('clear').onclick = () => { $('paste').value = ''; $('valDate').value = today(); $('sampleTag').hidden = true; overrides = {prices: {}, betas: {}}; $('unds').textContent = ''; $('parseMsg').textContent = ''; $('paste').focus(); };
$('loadSample').onclick = () => { $('paste').value = SMR_SAMPLE; $('valDate').value = '2026-11-28'; $('sampleTag').hidden = false; overrides = {prices: {}, betas: {}}; run(); };
$('run').onclick = run;
$('save2').onclick = () => {
  if (isSample() || !$('paste').value.trim()) { $('parseMsg').textContent = 'Paste your own holdings in the box first, then press Save portfolio.'; $('paste').focus(); return; }
  clearTimeout(deb); run(); adoptUnsaved();
  if ($('save').disabled) { $('parseMsg').textContent = 'Could not read these holdings. Check the list below the box, then try again.'; return; }
  $('save').click();
};
$('analyse').onclick = () => { run(); adoptUnsaved(); if (current && $('sampleTag').hidden) $('h-result').scrollIntoView({behavior: 'smooth', block: 'start'}); };
let deb; $('paste').addEventListener('input', () => { if (!$('sampleTag').hidden) $('valDate').value = today(); $('sampleTag').hidden = true; clearTimeout(deb); deb = setTimeout(() => { const pf = parseNow(); if (pf) { fillUnderlyings(pf); run(); adoptUnsaved(); } }, 400); });
['driver', 'valDate', 'rate'].forEach(id => $(id).addEventListener('change', () => { if (current) run(); }));

// ---------- saved reports (private per user, enforced by row-level security) ----------
// A new user's first own analysis replaces the example on the dashboard, marked "not saved yet".
function adoptUnsaved() {
  if (!user || !current || isSample() || !base || !(base.example || base.unsaved)) return;
  base = {row: {paste: scrub($('paste').value), created_at: null}, a0: current, live: null, unsaved: true};
  $('dashEmpty').hidden = true; $('dashBody').hidden = false; $('refreshBtn').disabled = true;
  renderDash();
}
function isSample() { return $('paste').value.trim() === String(window.SMR_SAMPLE || '').trim(); }
$('save').onclick = async () => {
  if (!current || !user) return;
  if (isSample()) { $('actMsg').textContent = 'This is the example portfolio, so it cannot be saved as yours. Paste your own holdings first.'; return; }
  const a = current;
  $('save').disabled = true; $('save2').disabled = true; $('actMsg').textContent = 'Saving…'; $('parseMsg').textContent = 'Saving…';
  const {error} = await sb.from('reports').insert({
    label: `Portfolio of ${SMR.D(new Date(a.val))}`,
    paste: scrub($('paste').value).slice(0, 60000),
    settings: {valDate: $('valDate').value || today(), driver: $('driver').value, rate: parseFloat($('rate').value) || 0, prices: overrides.prices, betas: overrides.betas, live: livePasteMatches() ? base.live : null},
    nlv_text: SMR.money(a.nlv),
    wipe_text: a.wipe != null ? `wiped out at ${a.driver} ${SMR.pct(a.wipe)}` : 'no wipe-out within −99%'
  });
  $('actMsg').textContent = error ? 'Could not save right now. Please try again.' : 'Saved as your portfolio. Only you can see it, and it opens here next time you sign in.';
  $('save').disabled = false; $('save2').disabled = false;
  $('parseMsg').textContent = error ? 'Could not save right now. Please try again.' : 'Saved as your portfolio ✓ It will open here next time you sign in.';
  if (!error) { track('save_report'); loadSaved(); loadPortfolio(false); }
};

async function loadSaved() {
  const box = $('saved');
  const {data, error} = await sb.from('reports').select('id,label,created_at,nlv_text,wipe_text').order('created_at', {ascending: false}).limit(50);
  box.textContent = '';
  const empty = t => { const p = document.createElement('p'); p.className = 'note'; p.textContent = t; box.appendChild(p); };
  if (error) return empty('Could not load your saved reports. Refresh the page to try again.');
  loadHistory();
  if (!data.length) return empty('No saved reports yet. Analyse your holdings and press "Save as my portfolio".');
  for (const r of data) {
    const it = document.createElement('div'); it.className = 'item';
    const info = document.createElement('div'); const t = document.createElement('span'); t.textContent = `${r.label || 'Report'} · ${r.nlv_text || ''}`;
    const s = document.createElement('small'); s.textContent = `Saved ${new Date(r.created_at).toLocaleString('en-GB', {day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'})} · ${r.wipe_text || ''}`;
    info.append(t, s);
    const btns = document.createElement('div'); btns.className = 'btns';
    const open = document.createElement('button'); open.type = 'button'; open.textContent = 'Open';
    open.onclick = async () => {
      const {data: row, error: e2} = await sb.from('reports').select('paste,settings').eq('id', r.id).single();
      if (e2 || !row) { $('actMsg').textContent = 'Could not open that report.'; return; }
      const st = row.settings || {};
      $('paste').value = row.paste || ''; $('valDate').value = st.valDate || today(); $('driver').value = st.driver || 'QQQ'; $('rate').value = st.rate != null ? st.rate : 4;
      overrides = {prices: st.prices || {}, betas: st.betas || {}}; $('sampleTag').hidden = true;
      const a0 = run(); if (a0 && st.live) showResult(liveAnalysis(a0, st.live));
      $('frame').scrollIntoView({behavior: 'smooth'});
    };
    const del = document.createElement('button'); del.type = 'button'; del.textContent = 'Delete';
    del.onclick = async () => {
      if (!del.dataset.confirm) { del.dataset.confirm = '1'; del.textContent = 'Tap again to delete'; setTimeout(() => { delete del.dataset.confirm; del.textContent = 'Delete'; }, 4000); return; }
      const {error: e3} = await sb.from('reports').delete().eq('id', r.id);
      if (e3) $('actMsg').textContent = 'Could not delete that report.'; else loadSaved();
    };
    btns.append(open, del); it.append(info, btns); box.appendChild(it);
  }
}


// ---------- my history: saved reports compared over time ----------
async function loadHistory() {
  const sec = $('history');
  const {data, error} = await sb.from('reports').select('paste,settings,created_at').order('created_at', {ascending: true}).limit(60);
  if (error || !data || !data.length) { sec.hidden = true; return; }
  const pts = [];
  for (const r of data) {
    const st = r.settings || {};
    try {
      const a = analyzeRow(r);
      if (!a || !(a.nlv > 0)) continue;
      pts.push({date: (st.live && st.live.date) || st.valDate || r.created_at.slice(0, 10), saved: r.created_at, nlv: a.nlv, cash: a.cash, puts: a.commitment, wipe: a.wipe, driver: a.driver, qqq: a.prices.QQQ || null, spy: a.prices.SPY || null});
    } catch (e) { /* skip a report that no longer parses */ }
  }
  pts.sort((x, y) => (x.date + x.saved).localeCompare(y.date + y.saved));
  if (!pts.length) { sec.hidden = true; return; }
  sec.hidden = false;
  const f = pts[0], qBase = pts.find(p => p.qqq), sBase = pts.find(p => p.spy);
  const rows = $('histRows'); rows.textContent = '';
  const cell = (main, sub, cls) => { const td = document.createElement('td'); if (cls) td.className = cls; const b = document.createElement('span'); b.textContent = main; td.appendChild(b); if (sub) { const s = document.createElement('small'); s.textContent = sub; td.appendChild(s); } return td; };
  const chg = (v, base) => base ? SMR.pct(v / base - 1, 1) : '';
  const sh = (n, base) => base == null ? '' : (Math.round(n) - Math.round(base) >= 0 ? '+' : '−') + Math.abs(Math.round(n) - Math.round(base)).toLocaleString('en-US') + ' shares';
  pts.forEach((p, i) => {
    const tr = document.createElement('tr');
    const qs = p.qqq ? p.nlv / p.qqq : null, ss = p.spy ? p.nlv / p.spy : null;
    tr.append(
      cell(SMR.D(new Date(p.date + 'T00:00:00Z'))),
      cell(SMR.money(p.nlv), i ? chg(p.nlv, f.nlv) : 'start'),
      cell(p.qqq ? SMR.px(p.qqq) : '–', p.qqq && qBase && p !== qBase ? chg(p.qqq, qBase.qqq) : ''),
      cell(qs ? Math.round(qs).toLocaleString('en-US') : '–', qs && qBase && p !== qBase ? sh(qs, qBase.nlv / qBase.qqq) : ''),
      cell(p.spy ? SMR.px(p.spy) : '–', p.spy && sBase && p !== sBase ? chg(p.spy, sBase.spy) : ''),
      cell(ss ? Math.round(ss).toLocaleString('en-US') : '–', ss && sBase && p !== sBase ? sh(ss, sBase.nlv / sBase.spy) : ''),
      cell(SMR.money(p.cash)),
      cell(p.puts ? SMR.money(p.puts) : '–', p.puts ? (p.puts / p.nlv).toFixed(2) + '× account' : ''),
      cell(p.wipe != null ? `${p.driver} ${SMR.pct(p.wipe)}` : 'none', '', p.wipe != null && p.wipe > -0.85 ? 'neg' : '')
    );
    rows.appendChild(tr);
  });
  const l = pts[pts.length - 1];
  let note = 'Prices are those in each saved report. Save a report on different days to build this history.';
  if (pts.length > 1 && qBase && l.qqq && l !== qBase) {
    const qq = l.qqq / qBase.qqq - 1, acc = l.nlv / qBase.nlv - 1, dShares = Math.round(l.nlv / l.qqq) - Math.round(qBase.nlv / qBase.qqq);
    note = `From ${SMR.D(new Date(qBase.date + 'T00:00:00Z'))} to ${SMR.D(new Date(l.date + 'T00:00:00Z'))}: QQQ ${SMR.pct(qq, 1)}, your account ${SMR.pct(acc, 1)} – worth ${Math.abs(dShares).toLocaleString('en-US')} ${dShares < 0 ? 'fewer' : 'more'} QQQ shares than at the start. Deposits or withdrawals in between also change these numbers. ` + note;
  }
  $('histNote').textContent = note;
  drawHistory(pts, qBase);
}

function drawHistory(pts, qBase) {
  const box = $('histChart'); box.textContent = '';
  if (pts.length < 2) return;
  const W = 760, H = 260, L = 70, R = 16, T = 14, B = 36;
  const t = p => Date.parse(p.date + 'T00:00:00Z');
  const t0 = t(pts[0]), t1 = Math.max(t(pts[pts.length - 1]), t0 + 864e5);
  const bench = qBase ? pts.map(p => p.qqq && t(p) >= t(qBase) ? qBase.nlv * p.qqq / qBase.qqq : null) : pts.map(() => null);
  const vals = pts.map(p => p.nlv).concat(bench.filter(v => v != null));
  let y0 = Math.min(...vals), y1 = Math.max(...vals); const pad = (y1 - y0) * 0.15 || y1 * 0.05; y0 -= pad; y1 += pad;
  const X = v => L + (v - t0) / (t1 - t0) * (W - L - R), Y = v => T + (y1 - v) / (y1 - y0) * (H - T - B);
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'Account value over time compared with QQQ');
  const el = (n, a, txt) => { const e = document.createElementNS(ns, n); for (const k in a) e.setAttribute(k, a[k]); if (txt != null) e.textContent = txt; svg.appendChild(e); return e; };
  for (let i = 0; i <= 4; i++) { const v = y0 + (y1 - y0) * i / 4; el('line', {x1: L, x2: W - R, y1: Y(v), y2: Y(v), stroke: 'var(--rule)'}); el('text', {x: L - 8, y: Y(v) + 4, 'text-anchor': 'end'}, SMR.money(v)); }
  const ticks = pts.length <= 6 ? pts : [pts[0], pts[Math.floor(pts.length / 2)], pts[pts.length - 1]];
  ticks.forEach((p, i) => el('text', {x: X(t(p)), y: H - 12, 'text-anchor': i === 0 ? 'start' : i === ticks.length - 1 ? 'end' : 'middle'}, new Date(p.date + 'T00:00:00Z').toLocaleDateString('en-GB', {day: 'numeric', month: 'short', timeZone: 'UTC'})));
  const line = (arr, color) => { const d = arr.map((v, i) => v == null ? null : [X(t(pts[i])), Y(v)]).filter(Boolean); if (d.length < 2) return; el('path', {d: 'M' + d.map(q => q[0].toFixed(1) + ',' + q[1].toFixed(1)).join('L'), fill: 'none', stroke: color, 'stroke-width': 2.5}); d.forEach(q => el('circle', {cx: q[0], cy: q[1], r: 3.5, fill: color})); };
  line(bench, 'var(--accent)');
  line(pts.map(p => p.nlv), 'var(--danger)');
  box.appendChild(svg);
}

$('wipeData').onclick = async () => {
  const b = $('wipeData');
  if (!b.dataset.confirm) { b.dataset.confirm = '1'; b.textContent = 'Tap again: this deletes your account and every saved report'; setTimeout(() => { delete b.dataset.confirm; b.textContent = 'Delete my account and all my reports'; }, 6000); return; }
  $('wipeMsg').textContent = 'Deleting…';
  const {error} = await sb.rpc('delete_my_account');
  if (error) { $('wipeMsg').textContent = 'Could not delete your account. Please email the address in the privacy policy.'; return; }
  await sb.auth.signOut();
  $('wipeMsg').textContent = 'Your account and reports have been deleted.';
};

// ---------- saved portfolio + live prices ----------
function rowSettings(st, valDate) {
  return {valDate: (valDate || st.valDate || today()) + 'T00:00:00Z', driver: st.driver || 'QQQ', r: (st.rate != null ? st.rate : 4) / 100, prices: st.prices || {}, betas: st.betas || {}};
}
// Analysis at the prices in the saved paste, then (if live prices were saved) moved to those prices.
function analyzeRow(r) {
  const st = r.settings || {};
  const a0 = SMR.analyze(SMR.parse(r.paste || ''), rowSettings(st));
  if (!a0.legs.length) return null;
  return st.live ? liveAnalysis(a0, st.live) : a0;
}
function liveAnalysis(a0, live) {
  const d = live.date + 'T00:00:00Z';
  const pf = SMR.reprice(a0, live.prices || {}, d);
  return SMR.analyze(pf, {valDate: d, driver: a0.driver, r: a0.r, prices: Object.assign({}, a0.prices, live.prices || {}), betas: overrides.betas});
}
// Live prices may only be saved alongside the same holdings they were applied to.
function livePasteMatches() { return !!(base && base.live && base.row && scrub($('paste').value) === (base.row.paste || '')); }

async function loadPortfolio(autoRefresh) {
  if (!sb || !user) return;
  $('dash').hidden = false;
  const {data, error} = await sb.from('reports').select('id,paste,settings,created_at').order('created_at', {ascending: false}).limit(1);
  if (error) { $('dashMsg').textContent = 'Could not load your portfolio. Refresh the page to try again.'; return; }
  if (!data || !data.length) {
    // New user: show the example portfolio, clearly labelled, until they paste their own.
    if ($('sampleTag').hidden && !isSample()) { $('dashEmpty').hidden = true; return; }
    $('paste').value = SMR_SAMPLE; $('valDate').value = '2026-11-28'; $('sampleTag').hidden = false; overrides = {prices: {}, betas: {}};
    const ex = run();
    base = ex ? {row: {paste: SMR_SAMPLE, created_at: null}, a0: ex, live: null, example: true} : null;
    $('dashEmpty').hidden = false; $('dashBody').hidden = !ex; $('refreshBtn').disabled = true;
    renderDash();
    return;
  }
  const row = data[0], st = row.settings || {};
  $('paste').value = row.paste || ''; $('valDate').value = st.valDate || today(); $('driver').value = st.driver || 'QQQ'; $('rate').value = st.rate != null ? st.rate : 4;
  overrides = {prices: st.prices || {}, betas: st.betas || {}}; $('sampleTag').hidden = true;
  const a0 = run();
  if (!a0) { $('dashMsg').textContent = 'Your saved portfolio could not be read. Paste your holdings again below.'; return; }
  base = {row, a0, live: st.live || null};
  $('dashEmpty').hidden = true; $('h-dash').textContent = 'My portfolio'; $('dashBody').hidden = false; $('refreshBtn').disabled = false;
  if (base.live) showResult(liveAnalysis(a0, base.live));
  renderDash();
  if (autoRefresh && CFG.livePrices !== false) refreshPrices(true);
}

function renderDash() {
  if (!base) return;
  const a0 = base.a0, now = base.live ? liveAnalysis(a0, base.live) : a0;
  if (base.unsaved) {
    $('h-dash').textContent = 'My portfolio (not saved yet)';
    $('dashSrc').textContent = 'Press "Save as my portfolio" to keep it. Next time you sign in it will be here, with today\'s prices.';
  }
  if (base.example) {
    $('h-dash').textContent = 'Example portfolio';
    $('dashSrc').textContent = 'Example data with prices as of ' + SMR.D(new Date(base.a0.val)) + ' – replace it with your own holdings.';
  }
  const saved = new Date(base.row.created_at);
  if (!base.example && !base.unsaved) $('dashSrc').textContent = `Holdings saved ${saved.toLocaleString('en-GB', {day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'})} · prices ` +
    (base.live ? `refreshed ${new Date(base.live.at || base.live.date).toLocaleString('en-GB', {day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'})}` : `as saved (${SMR.D(new Date(a0.val))})`);
  const d = now.nlv - a0.nlv, S = $('dashStats'); S.textContent = '';
  S.append(
    stat(SMR.money(now.nlv), base.live ? 'Value now' : base.example || base.unsaved ? 'Account value' : 'Value when saved'),
    base.example || base.unsaved ? stat('—', 'Change since saved: starts after you save your own') : stat((d >= 0 ? '+' : '−') + SMR.money(Math.abs(d)).replace('−', '') + ' (' + SMR.pct(now.nlv / a0.nlv - 1, 1) + ')', 'Change since saved', d > 0 ? 'good' : d < 0 ? 'bad' : ''),
    stat(SMR.money(now.cash), 'Cash'),
    stat(now.commitment ? SMR.money(now.commitment) : 'None', now.commitment > now.cash ? `Sold puts – ${SMR.money(now.commitment - now.cash)} more than your cash` : 'Sold puts: shares you must buy', now.commitment > now.cash ? 'bad' : ''),
    stat(now.wipe != null ? `${now.driver} ${SMR.pct(now.wipe)}` : 'None', 'Fall that wipes the account out', now.wipe != null && now.wipe > -0.85 ? 'bad' : now.wipe == null ? 'good' : '')
  );
  const tb = $('dashRows'); tb.textContent = '';
  const unit = l => l.kind === 'opt' ? Math.abs(l.mv) / (Math.abs(l.qty) * 100) : Math.abs(l.mv / l.qty);
  a0.legs.forEach((l, i) => {
    const n = now.legs[i] || l, tr = document.createElement('tr');
    const cells = [[l.label, l.kind === 'opt' ? 'option, estimated' : ''], [l.qty.toLocaleString('en-US')], [SMR.px(unit(l))], [SMR.px(unit(n))], [SMR.full(n.mv)], [(n.mv - l.mv >= 0 ? '+' : '−') + SMR.full(Math.abs(n.mv - l.mv)).replace('−', ''), '', n.mv - l.mv > 0 ? 'pos' : n.mv - l.mv < 0 ? 'neg' : '']];
    for (const [v, sub, cls] of cells) { const td = document.createElement('td'); if (cls) td.className = cls; td.append(v); if (sub) { const sm = document.createElement('small'); sm.textContent = sub; td.appendChild(sm); } tr.appendChild(td); }
    tb.appendChild(tr);
  });
  const miss = base.live && base.live.missing && base.live.missing.length ? ` No live price for ${base.live.missing.join(', ')}: kept at the saved price.` : '';
  $('dashNote').textContent = 'Option values are estimated from today\'s share price with the volatility they had when saved. Cash' + (Math.abs(a0.other) > 1 ? ' and positions not shown on your IBKR screen are' : ' is') + ' kept at the saved amount. Share prices may be delayed.' + miss + ' To change holdings, paste a new copy and save it.';
}

async function refreshPrices(quiet) {
  if (!base || !sb) return;
  const syms = [...new Set(base.a0.legs.map(l => l.und).concat([base.a0.driver, 'QQQ', 'SPY']))];
  $('refreshBtn').disabled = true; $('dashMsg').textContent = 'Getting today\'s prices…';
  try {
    const {data, error} = await sb.functions.invoke(CFG.quotesFunction || 'quotes', {body: {symbols: syms}});
    if (error || !data || !data.prices) throw error || new Error('no prices');
    const prices = {}; for (const [k, v] of Object.entries(data.prices)) if (v > 0) prices[k] = v;
    if (!Object.keys(prices).length) throw new Error('no prices');
    base.live = {prices, date: today(), at: new Date().toISOString(), missing: syms.filter(s => !(prices[s] > 0) && base.a0.legs.some(l => l.und === s))};
    showResult(liveAnalysis(base.a0, base.live));
    renderDash();
    $('dashMsg').textContent = 'Prices updated. Press "Save as my portfolio" to keep today\'s values in your history.';
    track('refresh_prices');
  } catch (e) {
    $('dashMsg').textContent = quiet ? '' : 'Live prices are not available right now. You can type today\'s prices in step 2 and press "Update with these prices".';
  }
  $('refreshBtn').disabled = false;
}
$('refreshBtn').onclick = () => refreshPrices(false);
$('pasteOwn').onclick = () => { $('paste').value = ''; $('sampleTag').hidden = true; $('valDate').value = today(); overrides = {prices: {}, betas: {}}; $('unds').textContent = ''; $('posBox').hidden = true; $('parseMsg').textContent = 'Paste your holdings above, then press Analyse my portfolio.'; $('h-paste').scrollIntoView({behavior: 'smooth', block: 'start'}); $('paste').focus({preventScroll: true}); };
$('editBtn').onclick = () => { $('h-paste').scrollIntoView({behavior: 'smooth', block: 'start'}); $('paste').focus({preventScroll: true}); };

// ---------- sign-in: email + password, one-time codes only to confirm or reset ----------
let codeMode = null, codeEmail = '', recovering = false;
const forms = ['inForm', 'upForm', 'codeForm', 'forgotForm', 'newPassForm'];
function showForm(id) { forms.forEach(f => { $(f).hidden = f !== id; }); $('tabIn').setAttribute('aria-selected', String(id === 'inForm')); $('tabUp').setAttribute('aria-selected', String(id === 'upForm')); }
const authMsg = t => { $('signinMsg').textContent = t || ''; };
const validEmail = e => /^\S+@\S+\.\S+$/.test(e);
function friendly(err) {
  const m = (err && err.message) || '';
  if (/invalid login/i.test(m)) return 'That email and password do not match. Try again, or use "Forgot password?".';
  if (/not confirmed/i.test(m)) return 'Please confirm your email first: we have sent you a new code.';
  if (/rate limit|too many/i.test(m)) return 'Too many tries in a short time. Please wait a few minutes and try again.';
  if (/expired|invalid.*(otp|token)/i.test(m)) return 'That code is wrong or has expired. Check the latest email, or go back and ask for a new one.';
  if (/password/i.test(m) && /(weak|short|least|contain|character)/i.test(m)) return 'Please choose a password of at least 8 characters that has both letters and numbers.';
  return m || 'Something went wrong. Please try again.';
}
function askCode(mode, email) {
  codeMode = mode; codeEmail = email;
  $('codeTitle').textContent = 'Check your email';
  $('codeHelp').textContent = mode === 'signup'
    ? `We sent an email to ${email}. Open it and tap "Confirm email address". It brings you back here, signed in. It can take a minute; check your spam folder too. You can close this tab.`
    : `We sent an email to ${email}. Open it and tap the reset link. It brings you back here to choose a new password. It can take a minute; check your spam folder too.`;
  $('code').value = ''; $('codeBox').hidden = true; $('codeBtn').hidden = true; $('haveCode').hidden = false; showForm('codeForm');
}
$('haveCode').onclick = () => { $('codeBox').hidden = false; $('codeBtn').hidden = false; $('haveCode').hidden = true; $('code').focus(); };
$('tabIn').onclick = () => { authMsg(); showForm('inForm'); };
$('tabUp').onclick = () => { authMsg(); showForm('upForm'); };
$('forgotBtn').onclick = () => { authMsg(); $('fgEmail').value = $('inEmail').value; showForm('forgotForm'); };
$('fgBack').onclick = $('codeBack').onclick = () => { authMsg(); showForm('inForm'); };

$('inForm').addEventListener('submit', async e => {
  e.preventDefault(); if (!sb) return authMsg('Sign-in is not set up yet.');
  const email = $('inEmail').value.trim(), password = $('inPass').value;
  if (!validEmail(email) || !password) return authMsg('Enter your email and password.');
  $('inBtn').disabled = true; authMsg('Signing in…');
  const {error} = await sb.auth.signInWithPassword({email, password});
  $('inBtn').disabled = false;
  if (!error) { authMsg(); track('sign_in'); return; }
  if (/not confirmed/i.test(error.message || '')) { await sb.auth.resend({type: 'signup', email, options: {emailRedirectTo: redirect}}); askCode('signup', email); }
  authMsg(friendly(error));
});
$('upForm').addEventListener('submit', async e => {
  e.preventDefault(); if (!sb) return authMsg('Sign-in is not set up yet.');
  const email = $('upEmail').value.trim(), p1 = $('upPass').value, p2 = $('upPass2').value;
  if (!validEmail(email)) return authMsg('Enter a valid email address.');
  if (p1.length < 8 || !/[A-Za-z]/.test(p1) || !/\d/.test(p1)) return authMsg('Please choose a password of at least 8 characters that has both letters and numbers.');
  if (p1 !== p2) return authMsg('The two passwords are different.');
  $('upBtn').disabled = true; authMsg('Creating your account…');
  const {data, error} = await sb.auth.signUp({email, password: p1, options: {emailRedirectTo: redirect}});
  $('upBtn').disabled = false;
  if (error) return authMsg(friendly(error));
  track('sign_up');
  if (data.session) return authMsg();
  if (data.user && Array.isArray(data.user.identities) && !data.user.identities.length) { $('inEmail').value = email; showForm('inForm'); return authMsg('You already have an account with this email. Please sign in.'); }
  askCode('signup', email); authMsg();
});
$('codeForm').addEventListener('submit', async e => {
  e.preventDefault();
  const token = $('code').value.replace(/\s/g, '');
  if (!/^\d{6,10}$/.test(token)) return authMsg('Enter the number code from the email.');
  $('codeBtn').disabled = true; authMsg('Checking…');
  if (codeMode === 'recovery') recovering = true;
  const {error} = await sb.auth.verifyOtp({email: codeEmail, token, type: codeMode === 'signup' ? 'signup' : 'recovery'});
  $('codeBtn').disabled = false;
  if (error) { recovering = false; return authMsg(friendly(error)); }
  if (codeMode === 'recovery') { showForm('newPassForm'); authMsg('Code accepted. Choose your new password.'); $('newPass').focus(); }
  else authMsg();
});
$('forgotForm').addEventListener('submit', async e => {
  e.preventDefault(); if (!sb) return;
  const email = $('fgEmail').value.trim();
  if (!validEmail(email)) return authMsg('Enter the email you signed up with.');
  $('fgBtn').disabled = true; authMsg('Sending…');
  const {error} = await sb.auth.resetPasswordForEmail(email, {redirectTo: redirect});
  $('fgBtn').disabled = false;
  if (error) return authMsg(friendly(error));
  askCode('recovery', email); authMsg();
});
$('newPassForm').addEventListener('submit', async e => {
  e.preventDefault();
  const password = $('newPass').value;
  if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) return authMsg('Please choose a password of at least 8 characters that has both letters and numbers.');
  $('npBtn').disabled = true;
  const {error} = await sb.auth.updateUser({password});
  $('npBtn').disabled = false;
  if (error) return authMsg(friendly(error));
  recovering = false; authMsg('Password saved. You are signed in.'); setUser(user);
});
$('signout').onclick = async () => { await sb.auth.signOut(); };

function setUser(u) {
  const was = user && user.id; user = u;
  const showTool = !!u && !recovering;
  $('signin').hidden = showTool; $('tool').hidden = !showTool; $('who').hidden = !u; $('dash').hidden = !showTool;
  if (!showTool) $('history').hidden = true;
  $('whoEmail').textContent = u ? 'Signed in as ' + (u.email || '') : '';
  if (!u) {
    base = null; $('save2').hidden = true;
    if (was) { showForm('inForm'); $('paste').value = SMR_SAMPLE; $('valDate').value = '2026-11-28'; $('sampleTag').hidden = false; overrides = {prices: {}, betas: {}}; run(); }
    return;
  }
  if (!showTool) return;
  $('save').disabled = !current || isSample(); $('save2').hidden = false;
  if (!was || !base) { loadSaved(); loadPortfolio(true); }
}

// ---------- start: example report while signed out; your own portfolio once signed in ----------
$('valDate').value = '2026-11-28';
$('paste').value = SMR_SAMPLE; $('sampleTag').hidden = false;
run();
showForm('inForm');
if (sb) {
  sb.auth.getSession().then(({data}) => setUser(data.session ? data.session.user : null));
  sb.auth.onAuthStateChange((event, session) => {
    const u = session ? session.user : null;
    if (event === 'PASSWORD_RECOVERY') { recovering = true; setUser(u); showForm('newPassForm'); authMsg('Choose a new password to finish.'); return; }
    if ((u && u.id) !== (user && user.id)) setUser(u);
  });
} else {
  setUser(null);
  authMsg('Sign-in is not set up yet: add the Supabase project URL and key to config.js.');
}
})();
