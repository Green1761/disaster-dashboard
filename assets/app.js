/* State of Disaster dashboard — front end. Reads data/*.json written by scripts/fetch.mjs. */
(() => {
'use strict';
const FILES = ['status', 'declarations', 'legislation', 'funding', 'rfps', 'news', 'media', 'tech', 'publications', 'research', 'books', 'hazards'];
const D = {};
const S = { tab: 'overview', q: '', declRange: 'all', after: [] };
const $ = (s, r = document) => r.querySelector(s);
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const SERIES = () => [css('--series-1'), css('--series-2'), css('--series-3'), css('--series-4')];

// ---------- tiny helpers ----------
function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) n.append(c.nodeType ? c : document.createTextNode(String(c)));
  return n;
}
const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : null);
const num = (n) => (n == null || isNaN(n) ? '—' : Number(n).toLocaleString('en-US'));
const dfmt = (d) => { const t = new Date(d); return !d || isNaN(t) ? '' : t.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: /^\d{4}-\d{2}-\d{2}$/.test(d) ? 'UTC' : undefined }); };
function ago(d) {
  const t = Date.parse(d); if (!d || isNaN(t)) return '';
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 0) return dfmt(d);
  if (m < 1) return 'just now'; if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  if (m < 43200) return `${Math.round(m / 1440)} d ago`;
  return dfmt(d);
}
const within = (d, days) => d && Date.now() - Date.parse(d) <= days * 864e5;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2200); }
function download(name, content, mime = 'text/plain') {
  try {
    const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
    const a = el('a', { href: URL.createObjectURL(blob), download: name });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    toast(`Saved ${name}`);
  } catch { toast('Download blocked here — open the hosted site'); }
}
async function copy(text) { try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { toast('Copy not available'); } }
const csvCell = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const toCSV = (rows, cols) => [cols.map((c) => csvCell(c.label || c.k)).join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c.k])).join(','))].join('\n');
const stampName = (base, ext) => `state-of-disaster_${base}_${new Date().toISOString().slice(0, 10)}.${ext}`;
const cite = (it) => `${it.title}. ${it.source || ''}${it.date ? `, ${dfmt(it.date)}` : ''}. ${it.url || ''}`.replace(/\s+/g, ' ').trim();
const store = {
  get(k, f) { try { return JSON.parse(localStorage.getItem(k)) ?? f; } catch { return f; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
};
let pins = store.get('sod.pins', []);
let watch = store.get('sod.watch', []);
const pinKey = (it) => it.id || it.url || it.title;
const isPinned = (it) => pins.some((p) => p.key === pinKey(it));
function togglePin(it, cat, btn) {
  const k = pinKey(it);
  if (isPinned(it)) pins = pins.filter((p) => p.key !== k);
  else pins.unshift({ key: k, title: it.title, url: it.url, source: it.source || '', date: it.date || '', cat, note: '', pinned: new Date().toISOString() });
  store.set('sod.pins', pins); btn.classList.toggle('on', isPinned(it)); btn.textContent = isPinned(it) ? '★' : '☆'; paintTabs();
}

// ---------- building blocks ----------
function card({ title, sub, source, tools = [], cls = '', body = [] }) {
  return el('section', { class: `card ${cls}` },
    el('div', { class: 'card-h' }, el('h2', { text: title }), el('div', { class: 'tools' }, tools)),
    sub && el('p', { class: 'sub', text: sub }), body, source && el('p', { class: 'src', text: `Source: ${source}` }));
}
const btn = (label, fn, cls = '') => el('button', { class: `btn ${cls}`, type: 'button', onclick: fn, text: label });
function kpi(label, value, delta) {
  return el('section', { class: 'card kpi' }, el('div', { class: 'label', text: label }), el('div', { class: 'value num', text: value }), delta && el('div', { class: 'delta', text: delta }));
}
function itemRow(it, cat, chips = []) {
  const url = safeUrl(it.url);
  const p = btn(isPinned(it) ? '★' : '☆', (e) => togglePin(it, cat, e.currentTarget)); p.className = `pin ${isPinned(it) ? 'on' : ''}`; p.title = 'Pin to notebook'; p.setAttribute('aria-label', 'Pin to notebook');
  return el('li', { class: 'item' },
    el('div', { class: 'item-b' },
      url ? el('a', { class: 't', href: url, target: '_blank', rel: 'noopener', text: it.title }) : el('span', { class: 't', text: it.title }),
      el('div', { class: 'meta' }, chips.map((c) => el('span', { class: `chip ${c.cls || ''}`, text: c.text })), it.source && el('b', { text: it.source }), it.source && it.date ? ' · ' : '', it.date && el('span', { title: new Date(it.date).toLocaleString(), text: ago(it.date) })),
      it.summary && el('div', { class: 'sum', text: it.summary })),
    p);
}
const ITEM_COLS = [{ k: 'date', label: 'Date' }, { k: 'title', label: 'Title' }, { k: 'source', label: 'Source' }, { k: 'summary', label: 'Summary' }, { k: 'url', label: 'URL' }];
function listCard({ title, sub, source, items = [], cat, chips, page = 20, wide, filter = true, empty = 'Nothing yet.' }) {
  let shown = page, q = '';
  const ul = el('ul', { class: 'list' });
  const more = btn('Show more', () => { shown += page * 2; draw(); }, 'more');
  const match = () => (q ? items.filter((i) => `${i.title} ${i.source} ${i.summary}`.toLowerCase().includes(q)) : items);
  function draw() {
    const m = match();
    ul.replaceChildren(...(m.length ? m.slice(0, shown).map((i) => itemRow(i, cat || title, chips ? chips(i) : [])) : [el('li', { class: 'empty', text: empty })]));
    more.hidden = m.length <= shown; more.textContent = `Show more (${num(m.length - shown)} left)`;
  }
  draw();
  const f = filter && items.length > 8 && el('input', { class: 'filter', type: 'search', placeholder: `Filter ${num(items.length)} items…`, oninput: (e) => { q = e.target.value.toLowerCase().trim(); shown = page; draw(); } });
  return card({ title, sub, source, cls: wide ? 'wide' : '', tools: items.length ? [btn('CSV', () => download(stampName(cat || title, 'csv').replace(/\s+/g, '-'), toCSV(match(), ITEM_COLS), 'text/csv')), btn('Cite', () => copy(match().slice(0, shown).map(cite).join('\n')))] : [], body: [f, ul, more] });
}
function tableCard({ title, sub, source, rows = [], cols, name, wide = true, page = 40, extraTools = [] }) {
  let shown = page, q = '';
  const tb = el('tbody'); const csvCols = cols; cols = cols.filter((c) => !c.hide);
  const more = btn('Show more', () => { shown += page * 2; draw(); }, 'more');
  const match = () => (q ? rows.filter((r) => cols.some((c) => String(r[c.k] ?? '').toLowerCase().includes(q))) : rows);
  function draw() {
    const m = match();
    tb.replaceChildren(...m.slice(0, shown).map((r) => el('tr', {}, cols.map((c) => {
      const v = c.fmt ? c.fmt(r[c.k], r) : r[c.k]; const link = c.link && safeUrl(c.link(r));
      return el('td', { class: c.n ? 'n' : '' }, link ? el('a', { href: link, target: '_blank', rel: 'noopener', text: v ?? '' }) : (v ?? ''));
    }))));
    if (!m.length) tb.append(el('tr', {}, el('td', { colspan: cols.length, class: 'empty', text: 'No rows.' })));
    more.hidden = m.length <= shown; more.textContent = `Show more (${num(m.length - shown)} left)`;
  }
  draw();
  return card({ title, sub, source, cls: wide ? 'wide' : '',
    tools: [...extraTools, btn('CSV', () => download(stampName(name, 'csv'), toCSV(match(), csvCols), 'text/csv'))],
    body: [rows.length > 10 && el('input', { class: 'filter', type: 'search', placeholder: `Filter ${num(rows.length)} rows…`, oninput: (e) => { q = e.target.value.toLowerCase().trim(); shown = page; draw(); } }),
      el('div', { class: 'scroll' }, el('table', {}, el('thead', {}, el('tr', {}, cols.map((c) => el('th', { class: c.n ? 'n' : '', text: c.label })))), tb)), more] });
}

// ---------- charts ----------
const chartColors = () => ({ series: SERIES(), text: css('--text'), soft: css('--text-soft'), line: css('--line'), surface: css('--surface') });
function chartCard({ title, sub, source, type = 'bar', labels, series, stacked, horizontal, tall, unit = '', name, wide, max }) {
  const box = el('div', { class: `chart-box ${tall ? 'tall' : ''}`, role: 'img', 'aria-label': `${title}. ${sub || ''}` });
  const rows = labels.map((l, i) => Object.fromEntries([['label', l], ...series.map((s) => [s.name, s.data[i]])]));
  const cols = [{ k: 'label', label: 'Label' }, ...series.map((s) => ({ k: s.name, label: s.name, n: true }))];
  const tbl = el('div', { class: 'scroll', hidden: true }, el('table', {}, el('thead', {}, el('tr', {}, cols.map((c) => el('th', { class: c.n ? 'n' : '', text: c.label })))), el('tbody', {}, rows.map((r) => el('tr', {}, cols.map((c) => el('td', { class: c.n ? 'n' : '', text: r[c.k] == null ? '—' : (c.n ? num(r[c.k]) : r[c.k]) })))))));
  const spec = { type, labels, series, stacked, horizontal, unit, max, colors: chartColors() };
  const fname = name || title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const node = card({ title, sub, source, cls: wide ? 'wide' : '', tools: [
    btn('PNG', () => exportPNG(spec, title, sub, source, fname)),
    btn('CSV', () => download(stampName(fname, 'csv'), toCSV(rows, cols), 'text/csv')),
    btn('Table', (e) => { tbl.hidden = !tbl.hidden; box.hidden = !tbl.hidden; e.currentTarget.classList.toggle('on', !tbl.hidden); }),
  ], body: [box, tbl] });
  S.after.push(() => SodChart.mount(box, spec));
  return node;
}
async function exportPNG(spec, title, sub, source, fname) {
  const W = 1600, H = 900, pad = 56, c = el('canvas', { width: W, height: H }), x = c.getContext('2d');
  x.fillStyle = css('--surface'); x.fillRect(0, 0, W, H);
  x.fillStyle = css('--brand-gold'); x.fillRect(0, 0, W, 18);
  x.fillStyle = css('--brand-navy'); x.fillRect(0, 18, W, 6);
  const logo = $('#logo'); let tx = pad;
  try { if (logo.complete && logo.naturalWidth) { x.drawImage(logo, pad, 50, 96, 96); tx = pad + 120; } } catch { /* no logo */ }
  x.fillStyle = css('--brand-navy'); x.font = '900 40px Montserrat, "Arial Black", sans-serif'; x.textBaseline = 'top';
  x.fillText(title.toUpperCase().slice(0, 56), tx, 56);
  x.fillStyle = css('--text-soft'); x.font = '400 23px Inter, Arial, sans-serif';
  x.fillText((sub || '').slice(0, 118), tx, 110);
  let top = 176;
  if (spec.series.length > 1) { // legend
    let lx = pad; x.font = '600 22px Inter, Arial, sans-serif'; x.textBaseline = 'middle';
    spec.series.forEach((s, i) => { x.fillStyle = s.color || spec.colors.series[i]; x.fillRect(lx, top, 20, 20); x.fillStyle = css('--text'); x.fillText(s.name, lx + 28, top + 11); lx += 28 + x.measureText(s.name).width + 34; });
    top += 40;
  }
  try {
    const img = await SodChart.toImage(spec, W - pad * 2, H - top - 88, 2);
    x.drawImage(img, pad, top);
  } catch { return toast('Image export failed'); }
  if (D.status?.sample) { x.save(); x.globalAlpha = 0.16; x.fillStyle = css('--bad'); x.font = '900 150px Montserrat, "Arial Black", sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.translate(W / 2, H / 2); x.rotate(-0.2); x.fillText('SAMPLE DATA', 0, 0); x.restore(); }
  x.fillStyle = css('--brand-navy'); x.fillRect(0, H - 64, W, 64);
  x.fillStyle = css('--brand-cream'); x.font = '700 20px Montserrat, Arial, sans-serif'; x.textBaseline = 'middle';
  x.fillText(`Source: ${source || ''}`.slice(0, 90), pad, H - 31);
  const right = `STATEOFDISASTER.COM · ${dfmt(new Date().toISOString())}`; x.fillStyle = css('--brand-gold');
  x.fillText(right, W - pad - x.measureText(right).width, H - 31);
  try { c.toBlob((b) => (b ? download(stampName(fname, 'png'), b) : toast('Image export blocked'))); } catch { toast('Image export blocked'); }
}
const hbar = (title, list, opts = {}) => chartCard({ title, horizontal: true, tall: list.length > 9, labels: list.map((x) => x.key), series: [{ name: opts.seriesName || 'Count', data: list.map((x) => x.count) }], ...opts });

// ---------- flattened view of everything (search, wire, watchlist) ----------
function allItems() {
  const out = []; const add = (cat, list, map) => (list || []).forEach((i) => out.push({ ...(map ? map(i) : i), cat }));
  const d = D.declarations || {}, l = D.legislation || {}, f = D.funding || {}, r = D.research || {}, h = D.hazards || {};
  add('Declarations', d.recent, declItem); add('Denials', d.recentDenials, denialItem);
  add('Declaration news', d.requestNews); add('Federal Register', d.notices); add('PDA reports', d.pda);
  add('Federal bills', l.federal); add('State bills', l.state); add('Local legislation', l.local); add('State legislation news', l.stateNews); add('Local legislation news', l.localNews);
  add('Funding', f.opportunities); add('Funding notices', f.notices); add('Funding news', f.news);
  add('Federal RFPs', D.rfps?.federal); add('State and local RFPs', D.rfps?.sled); add('RFP leads', D.rfps?.leads);
  add('News', D.news?.items); add('Media requests', D.media?.items); add('Tech', D.tech?.items); add('Publications', D.publications?.items);
  add('Research', r.articles); add('Dissertations', r.dissertations); add('Research', r.topics); add('Books', D.books?.items);
  add('Earthquakes', h.quakes); add('Weather alerts', h.alerts?.top); add('Wildfires', h.fires); add('Tropical', h.storms); add('Global alerts', h.global);
  return out;
}
const declItem = (d) => ({ id: `decl-${d.type}-${d.n}`, title: `${d.type}-${d.n} ${d.state}: ${d.name}`, url: `https://www.fema.gov/disaster/${d.n}`, date: d.declared, source: 'FEMA declaration', summary: `${d.incident}${d.lag != null ? ` · decided ${d.lag} days after request` : ''}` });
const denialItem = (d) => ({ id: `den-${d.id}`, title: `${d.status}: ${d.state} — ${d.name || d.incident}`, url: 'https://www.fema.gov/openfema-data-page/declaration-denials-v1', date: d.decided || d.requested, source: 'FEMA denial record', summary: [d.incident, d.requested && `requested ${dfmt(d.requested)}`, d.programs].filter(Boolean).join(' · ') });

// ---------- story leads ----------
function leads() {
  const L = []; const t = D.declarations?.totals, d = D.declarations || {}, f = D.funding || {}, h = D.hazards || {};
  const pct = (a, b) => (b ? Math.round(100 * (a - b) / b) : null);
  const push = (text, source, tab) => L.push({ text, source, tab });
  if (t) {
    const p = pct(t.ytd, t.ytdPrior);
    push(`FEMA has recorded ${num(t.ytd)} federal declarations so far this year, ${p == null ? '' : p === 0 ? 'level with' : `${Math.abs(p)}% ${p > 0 ? 'above' : 'below'}`} the ${num(t.ytdPrior)} at the same point last year.`, 'OpenFEMA declarations', 'declarations');
    if (t.approvalRate12 != null) push(`Over the last 12 months, ${t.approvalRate12}% of decided major disaster and emergency requests were approved (${num(t.denials12)} denials)${t.approvalRatePrior12 != null ? `, compared with ${t.approvalRatePrior12}% in the 12 months before` : ''}.`, 'OpenFEMA declarations and denials', 'declarations');
    if (t.medianLag12 != null) push(`The median wait from a governor's or tribe's request to a declaration was ${t.medianLag12} days over the last 12 months${t.medianLagAll != null ? `; the long-run median is ${t.medianLagAll} days` : ''}.`, 'OpenFEMA request and declaration dates', 'declarations');
    const top = d.byIncident12?.[0], st = d.byState12?.[0];
    if (top) push(`${top.key} was the most common declared incident type in the last 12 months (${num(top.count)} of ${num(t.last12)} declarations).`, 'OpenFEMA declarations', 'declarations');
    if (st) push(`${st.key} received the most federal declarations in the last 12 months (${num(st.count)}).`, 'OpenFEMA declarations', 'declarations');
    const ds = d.denialsByState?.[0];
    if (ds && t.firstDenialYear) push(`${ds.key} has the most recorded denials since ${t.firstDenialYear} (${num(ds.count)}).`, 'OpenFEMA denials', 'declarations');
  }
  if (f.opportunities?.length) {
    const next = f.opportunities.find((o) => o.daysLeft != null);
    push(`${num(f.opportunities.length)} mitigation, emergency management and homeland security funding opportunities are open or forecast; ${num(f.closingSoon)} close within 30 days${next ? `. Next deadline: ${next.title} (${dfmt(next.close)})` : ''}.`, 'Grants.gov', 'funding');
  }
  const rf = D.rfps?.federal || [];
  if (rf.length) { const nx = rf.find((o) => o.daysLeft != null); push(`${num(rf.length)} federal emergency management and disaster solicitations are open on SAM.gov; ${num(D.rfps.closingSoon)} are due within 14 days${nx ? `. Next due: ${nx.title} (${dfmt(nx.due)})` : ''}.`, 'SAM.gov', 'rfps'); }
  const l = D.legislation || {}; const moving = [...(l.federal || []), ...(l.state || [])].filter((b) => within(b.date, 7)).length;
  if (moving) push(`${num(moving)} tracked disaster-related bills had action in the last 7 days.`, 'Congress.gov and LegiScan', 'legislation');
  const ra = (D.research?.articles || []).filter((a) => within(a.date, 7)).length;
  if (ra) push(`${num(ra)} new articles appeared in the tracked disaster journals this week${D.research.byJournal?.[0] ? `; ${D.research.byJournal[0].key} is the most active` : ''}.`, 'Crossref', 'research');
  if (h.alerts?.total) push(`${num(h.alerts.severe)} severe or extreme weather alerts are active right now out of ${num(h.alerts.total)} nationwide; the most common is ${h.alerts.byEvent?.[0]?.key || 'n/a'}.`, 'National Weather Service', 'hazards');
  const big = [...(h.quakes || [])].sort((a, b) => b.mag - a.mag)[0];
  if (big) push(`The largest earthquake of the past week was magnitude ${big.mag}, ${big.place}.`, 'USGS', 'hazards');
  const fire = h.fires?.[0];
  if (fire) push(`The largest active U.S. wildfire is the ${fire.title} in ${fire.state} at ${num(Math.round(fire.acres))} acres, ${fire.contained ?? 0}% contained.`, 'NIFC', 'hazards');
  return L;
}
function briefMarkdown() {
  const top = (list, n = 6) => (list || []).slice(0, n).map((i) => `- [${i.title}](${i.url || ''})${i.source ? ` — ${i.source}` : ''}${i.date ? `, ${dfmt(i.date)}` : ''}`).join('\n') || '- none';
  const d = D.declarations || {}, f = D.funding || {};
  return [`# State of Disaster daily brief — ${dfmt(new Date().toISOString())}`, '', '## Story leads', ...leads().map((l) => `- ${l.text} _(${l.source})_`), '',
    '## Latest declarations', top((d.recent || []).map(declItem)), '', '## Latest denials', top((d.recentDenials || []).map(denialItem)), '',
    '## Declaration requests in the news', top(d.requestNews), '', '## Legislation', top([...(D.legislation?.federal || []), ...(D.legislation?.state || [])].sort((a, b) => Date.parse(b.date) - Date.parse(a.date))), '',
    '## Funding deadlines', (f.opportunities || []).slice(0, 8).map((o) => `- [${o.title}](${o.url}) — ${o.agency}, closes ${o.close || 'TBD'}`).join('\n') || '- none', '',
    '## Open RFPs', [...(D.rfps?.federal || []), ...(D.rfps?.sled || [])].slice(0, 8).map((o) => `- [${o.title}](${o.url}) — ${o.agency}, due ${o.due || 'TBD'}`).join('\n') || '- none', '',
    '## News', top(D.news?.items, 10), '', '## Media requests', top(D.media?.items), '', '## Technology', top(D.tech?.items), '',
    '## New research', top(D.research?.articles), '', '## New books', top(D.books?.items), '', `_Generated from the State of Disaster dashboard. Data as of ${new Date(D.status?.updated || Date.now()).toLocaleString()}._`].join('\n');
}

// ---------- tabs ----------
const TABS = {
  overview: ['Overview', () => {
    const t = D.declarations?.totals || {}, h = D.hazards || {}, f = D.funding || {}, l = D.legislation || {};
    const wire = allItems().filter((i) => i.date && !['Declarations', 'Denials', 'Weather alerts', 'Earthquakes', 'Wildfires', 'Global alerts', 'PDA reports', 'Books', 'Funding'].includes(i.cat) && Date.parse(i.date) <= Date.now()).sort((a, b) => Date.parse(b.date) - Date.parse(a.date)).slice(0, 120);
    const hits = watch.length ? allItems().filter((i) => watch.some((w) => `${i.title} ${i.summary || ''}`.toLowerCase().includes(w))).sort((a, b) => Date.parse(b.date || 0) - Date.parse(a.date || 0)) : [];
    const wIn = el('input', { type: 'text', placeholder: 'Add a term to watch (e.g. BRIC, Maui, Stafford Act)', 'aria-label': 'Watch term' });
    const addW = () => { const v = wIn.value.toLowerCase().trim(); if (v && !watch.includes(v)) { watch.push(v); store.set('sod.watch', watch); render(); } };
    wIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') addW(); });
    return [
      el('div', { class: 'grid kpis' },
        kpi('Declarations this year', num(t.ytd), t.ytdPrior != null ? `${num(t.ytdPrior)} at this point last year` : ''),
        kpi('Approval rate, 12 mo', t.approvalRate12 != null ? `${t.approvalRate12}%` : '—', t.approvalRatePrior12 != null ? `${t.approvalRatePrior12}% the year before` : ''),
        kpi('Denials, 12 mo', num(t.denials12), t.denialsPrior12 != null ? `${num(t.denialsPrior12)} the year before` : ''),
        kpi('Median days to decision', num(t.medianLag12), t.medianLagAll != null ? `${t.medianLagAll} long-run` : ''),
        kpi('Severe weather alerts', num(h.alerts?.severe), `${num(h.alerts?.total)} active alerts`),
        kpi('Funding closing ≤30 d', num(f.closingSoon), `${num(f.opportunities?.length)} open or forecast`),
        kpi('Bills moving, 7 d', num([...(l.federal || []), ...(l.state || [])].filter((b) => within(b.date, 7)).length), `${num((l.federal?.length || 0) + (l.state?.length || 0))} tracked`),
        kpi('New research, 7 d', num((D.research?.articles || []).filter((a) => within(a.date, 7)).length), 'tracked journals')),
      el('div', { class: 'grid' },
        card({ title: 'Story leads', sub: 'Sentences computed from the data, ready to check and quote.', cls: 'wide', tools: [btn('Copy all', () => copy(leads().map((x) => `${x.text} (Source: ${x.source})`).join('\n'))), btn('Daily brief .md', () => download(stampName('daily-brief', 'md'), briefMarkdown(), 'text/markdown')), btn('Copy brief', () => copy(briefMarkdown()))],
          body: leads().map((x) => el('div', { class: 'lead' }, el('p', {}, x.text, el('small', { text: `Source: ${x.source}` })), btn('Copy', () => copy(`${x.text} (Source: ${x.source})`)), btn('Open', () => go(x.tab)))) }),
        card({ title: 'Watchlist', sub: 'Terms you track across every feed. Saved in this browser.', body: [
          el('div', { class: 'row' }, wIn, btn('Add', addW)),
          el('div', { class: 'row' }, watch.map((w) => el('span', { class: 'chip hot' }, w, ' ', el('a', { href: '#', style: 'color:inherit;text-decoration:none', 'aria-label': `Remove ${w}`, onclick: (e) => { e.preventDefault(); watch = watch.filter((x) => x !== w); store.set('sod.watch', watch); render(); } }, '×')))),
          el('ul', { class: 'list' }, hits.length ? hits.slice(0, 12).map((i) => itemRow(i, i.cat, [{ text: i.cat }])) : el('li', { class: 'empty', text: watch.length ? 'No matches right now.' : 'Add a term to start.' }))] }),
        D.news?.volume?.length > 2 && chartCard({ title: 'Disaster news volume', sub: 'U.S. online articles per day matching disaster terms, last 30 days', source: 'GDELT', type: 'line', labels: D.news.volume.map((v) => v.date.slice(5)), series: [{ name: 'Articles', data: D.news.volume.map((v) => v.value) }] }),
        listCard({ title: 'The wire', sub: 'Newest items across news, legislation, funding, tech, research and media requests.', items: wire, cat: 'wire', chips: (i) => [{ text: i.cat }], wide: true, page: 25 })),
    ];
  }],

  declarations: ['Declarations', () => {
    const d = D.declarations; if (!d?.yearly) return [el('p', { class: 'empty', text: 'Declaration data has not loaded yet.' })];
    const t = d.totals, maxY = d.yearly[d.yearly.length - 1].year;
    const from = S.declRange === '15' ? maxY - 14 : S.declRange === '2000' ? 2000 : 0;
    const y = d.yearly.filter((r) => r.year >= from), yd = y.filter((r) => r.denials != null), yl = y.filter((r) => r.medianLagDays != null);
    const seg = (v, label) => btn(label, () => { S.declRange = v; render(); }, S.declRange === v ? 'on' : '');
    const fema = 'FEMA, OpenFEMA', partial = `${maxY} is a partial year.`;
    return [
      el('div', { class: 'grid kpis' },
        kpi('All declarations', num(t.all), `since ${t.firstYear}`), kpi('This year to date', num(t.ytd), `${num(t.ytdDR)} major disasters`),
        kpi('Approval rate, 12 mo', t.approvalRate12 != null ? `${t.approvalRate12}%` : '—', t.approvalRateAll != null ? `${t.approvalRateAll}% since ${t.firstDenialYear}` : ''),
        kpi('Denials on record', num(t.denialsAll), t.firstDenialYear ? `since ${t.firstDenialYear}` : ''), kpi('Median days to decision', num(t.medianLag12), `last 12 mo, n=${num(t.lagN12)}`)),
      el('div', { class: 'seg' }, seg('all', 'All years'), seg('2000', 'Since 2000'), seg('15', 'Last 15 years')),
      el('div', { class: 'grid' },
        chartCard({ title: 'Federal declarations per year', sub: `Major disaster (DR), emergency (EM) and fire management (FM). ${partial}`, source: fema, stacked: true, wide: true, labels: y.map((r) => r.year), series: [{ name: 'Major disaster', data: y.map((r) => r.DR) }, { name: 'Emergency', data: y.map((r) => r.EM) }, { name: 'Fire management', data: y.map((r) => r.FM) }] }),
        yd.length > 1 && chartCard({ title: 'Approved vs denied requests', sub: 'Major disaster and emergency requests by decision year. A denial can later be reversed on appeal.', source: fema, labels: yd.map((r) => r.year), series: [{ name: 'Approved', data: yd.map((r) => r.DR + r.EM) }, { name: 'Denied', data: yd.map((r) => r.denials) }] }),
        yd.length > 1 && chartCard({ title: 'Approval rate by year', sub: 'Approved ÷ (approved + denied), major disaster and emergency requests', source: fema, type: 'line', unit: '%', max: 100, labels: yd.map((r) => r.year), series: [{ name: 'Approval rate', data: yd.map((r) => r.approvalRate) }] }),
        yl.length > 1 && chartCard({ title: 'Days from request to declaration', sub: 'Median days per year, major disaster and emergency declarations', source: fema, type: 'line', labels: yl.map((r) => r.year), series: [{ name: 'Median days', data: yl.map((r) => r.medianLagDays) }] }),
        chartCard({ title: 'Declarations per year in office', sub: 'Major disaster + emergency declarations per year, by administration. Table view adds approval rate and wait.', source: fema, labels: d.byAdmin.map((a) => a.admin), series: [{ name: 'Per year', data: d.byAdmin.map((a) => a.perYear) }] }),
        tableCard({ title: 'By administration', rows: d.byAdmin, name: 'declarations-by-administration', wide: false, source: fema, cols: [{ k: 'admin', label: 'Administration' }, { k: 'DR', label: 'DR', n: true }, { k: 'EM', label: 'EM', n: true }, { k: 'FM', label: 'FM', n: true }, { k: 'denials', label: 'Denied', n: true, fmt: (v) => v ?? '—' }, { k: 'approvalRate', label: 'Approval %', n: true, fmt: (v) => v ?? '—' }, { k: 'medianLagDays', label: 'Median days', n: true, fmt: (v) => v ?? '—' }] }),
        d.byIncident12.length > 0 && hbar('Incident types, last 12 months', d.byIncident12, { source: fema, seriesName: 'Declarations' }),
        d.byState12.length > 0 && hbar('Most declarations by state, last 12 months', d.byState12, { source: fema, seriesName: 'Declarations' }),
        d.denialsByState.length > 0 && hbar('Most denials by state, all years on record', d.denialsByState, { source: fema, seriesName: 'Denials' }),
        tableCard({ title: 'Recent declarations', sub: 'Newest 150. Use Full history for every declaration on record.', source: fema, rows: d.recent, name: 'recent-declarations',
          extraTools: [btn('Full history CSV', async () => { try { const a = await (await fetch(`data/declarations_all.json?${Date.now()}`)).json(); download(stampName('all-declarations', 'csv'), toCSV(a.declarations.map((r) => ({ ...r, lag: r.requested && r.declared ? Math.round((Date.parse(r.declared) - Date.parse(r.requested)) / 864e5) : '' })), DECL_COLS), 'text/csv'); } catch { toast('Full history not available yet'); } })],
          cols: DECL_COLS.map((c) => (c.k === 'n' ? { ...c, link: (r) => `https://www.fema.gov/disaster/${r.n}` } : c)) }),
        tableCard({ title: 'Denials and appeals', sub: 'FEMA publishes denied requests, not pending ones. Pending requests surface in the news feed below.', source: 'FEMA, OpenFEMA declaration denials', rows: d.recentDenials, name: 'declaration-denials',
          extraTools: [btn('Full history CSV', async () => { try { const a = await (await fetch(`data/declarations_all.json?${Date.now()}`)).json(); download(stampName('all-denials', 'csv'), toCSV(a.denials, DENIAL_COLS), 'text/csv'); } catch { toast('Full history not available yet'); } })], cols: DENIAL_COLS }),
        listCard({ title: 'Requests, approvals, denials and appeals in the news', sub: 'Where pending requests and governors\' letters show up first.', items: d.requestNews, cat: 'declaration-news', source: 'Google News' }),
        listCard({ title: 'Federal Register: FEMA notices', sub: 'Official declaration notices, amendments, rules and comment requests.', items: d.notices, cat: 'federal-register', chips: (i) => [{ text: i.docType || 'Notice' }], source: 'Federal Register' }),
        listCard({ title: 'Preliminary damage assessment reports', sub: 'The public part of a request package: damage estimates, per-capita impact and the decision, for approved and denied requests.', items: d.pda, cat: 'pda-reports', source: 'FEMA', empty: 'FEMA\'s report page could not be read on the last update. Open fema.gov → How a disaster gets declared → PDA reports.' })),
    ];
  }],

  legislation: ['Legislation', () => {
    const l = D.legislation || {}; const all = [...(l.federal || []), ...(l.state || []), ...(l.local || [])];
    const byState = Object.entries((l.state || []).reduce((o, b) => { o[b.state] = (o[b.state] || 0) + 1; return o; }, {})).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([key, count]) => ({ key, count }));
    const need = []; if (l.keys && !l.keys.congress) need.push('Federal bills need a free Congress.gov key'); if (l.keys && !l.keys.legiscan) need.push('State bills need a free LegiScan key');
    return [
      need.length > 0 && card({ title: 'Finish setup', cls: 'wide', sub: `${need.join('. ')}. See the README, step 5. Until then this tab shows legislative news only.` }),
      el('div', { class: 'grid kpis' }, kpi('Federal bills', num(l.federal?.length)), kpi('State bills', num(l.state?.length)), kpi('Local items', num(l.local?.length)), kpi('Action in 7 days', num(all.filter((b) => within(b.date, 7)).length))),
      el('div', { class: 'grid' },
        listCard({ title: 'Federal bills', sub: 'Disaster-related bills in Congress, newest action first.', items: l.federal, cat: 'federal-bills', source: 'Congress.gov', chips: (i) => (within(i.date, 7) ? [{ text: 'Moving', cls: 'hot' }] : []) }),
        listCard({ title: 'State bills', sub: 'All 50 states, newest action first.', items: l.state, cat: 'state-bills', source: 'LegiScan', chips: (i) => [{ text: i.state || 'State' }] }),
        byState.length > 1 && hbar('State bills tracked, by state', byState, { source: 'LegiScan', seriesName: 'Bills' }),
        listCard({ title: 'Local ordinances and resolutions', sub: 'City and county councils that publish through Legistar. Edit the list in config/sources.json.', items: l.local, cat: 'local-legislation', source: 'Legistar', chips: (i) => [{ text: i.jurisdiction || 'Local' }] }),
        listCard({ title: 'State legislation in the news', items: l.stateNews, cat: 'state-leg-news', source: 'Google News' }),
        listCard({ title: 'Local legislation in the news', items: l.localNews, cat: 'local-leg-news', source: 'Google News' })),
    ];
  }],

  funding: ['Funding', () => {
    const f = D.funding || {}; const o = f.opportunities || [];
    return [
      el('div', { class: 'grid kpis' }, kpi('Open or forecast', num(o.length)), kpi('Closing within 30 days', num(f.closingSoon)), kpi('Forecast, not yet open', num(f.forecasted)), kpi('Funding notices', num(f.notices?.length), 'Federal Register')),
      el('div', { class: 'grid' },
        tableCard({ title: 'Notices of funding opportunity', sub: 'Mitigation, emergency management and homeland security grants, soonest deadline first.', source: 'Grants.gov', rows: o, name: 'funding-opportunities', cols: [
          { k: 'close', label: 'Closes', fmt: (v) => (v ? dfmt(v) : 'TBD') }, { k: 'daysLeft', label: 'Days left', n: true, fmt: (v) => v ?? '—' }, { k: 'title', label: 'Opportunity', link: (r) => r.url },
          { k: 'agency', label: 'Agency' }, { k: 'number', label: 'Number' }, { k: 'status', label: 'Status' }, { k: 'open', label: 'Posted', fmt: (v) => (v ? dfmt(v) : '') }, { k: 'url', label: 'URL', hide: true }] }),
        f.byAgency?.length > 1 && hbar('Opportunities by agency', f.byAgency, { source: 'Grants.gov', seriesName: 'Opportunities' }),
        listCard({ title: 'Funding notices in the Federal Register', items: f.notices, cat: 'funding-notices', source: 'Federal Register' }),
        listCard({ title: 'Grant program news', sub: 'BRIC, HMGP, FMA, EMPG, HSGP, UASI, NSGP and NOFO announcements.', items: f.news, cat: 'funding-news', source: 'Google News' })),
    ];
  }],

  rfps: ['RFPs', () => {
    const r = D.rfps || {}; const fed = r.federal || [], sled = r.sled || [];
    const cols = [{ k: 'due', label: 'Due', fmt: (v) => (v ? dfmt(v) : 'TBD') }, { k: 'daysLeft', label: 'Days left', n: true, fmt: (v) => v ?? '—' }, { k: 'title', label: 'Solicitation', link: (x) => x.url }, { k: 'agency', label: 'Agency' }, { k: 'type', label: 'Type' }, { k: 'setAside', label: 'Set-aside' }, { k: 'state', label: 'State' }, { k: 'number', label: 'Number' }, { k: 'posted', label: 'Posted', fmt: (v) => (v ? dfmt(v) : '') }, { k: 'url', label: 'URL', hide: true }];
    return [
      r.keys && !r.keys.sam && card({ title: 'Finish setup', cls: 'wide', sub: 'Federal solicitations need a free SAM.gov key: sign in at sam.gov, open Account Details, request a Public API Key, and add it to your repository as the secret SAM_API_KEY. Until then this tab shows news leads only.' }),
      el('div', { class: 'grid kpis' }, kpi('Federal, open', num(fed.length), 'SAM.gov'), kpi('Due within 14 days', num(r.closingSoon)), kpi('State and local', num(sled.length), r.keys?.highergov ? 'HigherGov' : 'needs a paid source'), kpi('Leads in the news', num(r.leads?.length), 'last 45 days')),
      el('div', { class: 'grid' },
        tableCard({ title: 'Federal solicitations', sub: 'Open emergency management, disaster, mitigation and homeland security notices, soonest deadline first. Builds up over the first day: one keyword search per update.', source: 'SAM.gov', rows: fed, name: 'federal-rfps', cols }),
        r.byAgency?.length > 1 && hbar('Federal solicitations by agency', r.byAgency, { source: 'SAM.gov', seriesName: 'Solicitations' }),
        r.byType?.length > 1 && hbar('Federal solicitations by notice type', r.byType, { source: 'SAM.gov', seriesName: 'Solicitations' }),
        sled.length > 0 && tableCard({ title: 'State and local solicitations', source: 'HigherGov', rows: sled, name: 'state-local-rfps', cols: cols.filter((c) => c.k !== 'setAside') }),
        listCard({ title: 'State and local RFP leads', sub: 'News and public-notice mentions of emergency management RFPs. Partial by nature: most state and local bids never make the news.', items: r.leads, cat: 'rfp-leads', source: 'Google News', wide: !sled.length })),
    ];
  }],

  news: ['News', () => {
    const n = D.news || {};
    return [el('div', { class: 'grid' },
      n.volume?.length > 2 && chartCard({ title: 'Disaster news volume', sub: 'U.S. online articles per day matching disaster terms, last 30 days', source: 'GDELT', type: 'line', labels: n.volume.map((v) => v.date.slice(5)), series: [{ name: 'Articles', data: n.volume.map((v) => v.value) }] }),
      n.bySource?.length > 1 && hbar('Most active outlets, last 14 days', n.bySource, { source: 'Dashboard news feed', seriesName: 'Articles' }),
      listCard({ title: 'Disaster news', sub: 'Rolling 14 days, newest first.', items: n.items, cat: 'news', source: 'Google News, GDELT and publisher feeds', wide: true, page: 40 }))];
  }],

  media: ['Media requests', () => [el('div', { class: 'grid' },
    listCard({ title: 'Journalists looking for disaster experts', sub: `Public posts only: #journorequest and similar on Mastodon and Bluesky, filtered for disaster topics. Email-only services such as HARO and Qwoted are not included. ${num(D.media?.scanned)} posts scanned on the last update.`, items: D.media?.items, cat: 'media-requests', source: 'Mastodon, Bluesky, Google News', wide: true, page: 30, chips: (i) => [{ text: i.platform || 'Post', cls: within(i.date, 1) ? 'hot' : '' }], empty: 'No disaster-related requests found in public posts right now.' }))]],

  tech: ['Tech', () => [el('div', { class: 'grid' }, listCard({ title: 'Disaster technology and product updates', sub: 'Launches, contracts, pilots and upgrades across emergency management, alerting, sensing and response tech. Rolling 45 days.', items: D.tech?.items, cat: 'tech', source: 'Google News', wide: true, page: 40 }))]],

  publications: ['Publications', () => {
    const p = D.publications || {};
    return [el('div', { class: 'grid' },
      p.bySource?.length > 1 && hbar('Articles by publication, last 60 days', p.bySource, { source: 'Publisher feeds', seriesName: 'Articles' }),
      listCard({ title: 'Emergency management publications', sub: 'Trade press, associations, GAO and FEMA releases.', items: p.items, cat: 'publications', source: 'Publisher feeds and site searches', wide: true, page: 40 }))];
  }],

  research: ['Research', () => {
    const r = D.research || {};
    return [
      el('div', { class: 'grid kpis' }, kpi('New articles, 7 days', num((r.articles || []).filter((a) => within(a.date, 7)).length)), kpi('Articles tracked', num(r.articles?.length)), kpi('Dissertations, 12 mo', num(r.dissertations?.length))),
      el('div', { class: 'grid' },
        r.byJournal?.length > 1 && hbar('New articles by journal', r.byJournal, { source: 'Crossref', seriesName: 'Articles' }),
        listCard({ title: 'New journal articles', sub: 'Newest registrations from the tracked disaster journals.', items: r.articles, cat: 'research-articles', source: 'Crossref', page: 25 }),
        listCard({ title: 'New dissertations and theses', items: r.dissertations, cat: 'dissertations', source: 'Crossref and OpenAlex', page: 25 }),
        listCard({ title: 'Topic alerts', sub: 'Articles from any journal matching the topics in config/sources.json.', items: r.topics, cat: 'research-topics', source: 'Crossref', chips: (i) => (i.topic ? [{ text: i.topic }] : []) })),
    ];
  }],

  books: ['Books', () => { const today = new Date().toISOString(); return [el('div', { class: 'grid' }, listCard({ title: 'New and upcoming disaster books', sub: `Published in the last 18 months or announced. ${num(D.books?.upcoming)} not yet released.`, items: (D.books?.items || []).map((b) => ({ ...b, summary: [b.summary, b.about].filter(Boolean).join(' — ') })), cat: 'books', source: 'Google Books', wide: true, page: 30, chips: (i) => [i.date > today ? { text: 'Upcoming', cls: 'warn' } : { text: (i.pub || '').slice(0, 7) }] }))]; }],

  hazards: ['Hazards', () => {
    const h = D.hazards || {};
    return [
      el('div', { class: 'grid kpis' }, kpi('Active weather alerts', num(h.alerts?.total), `${num(h.alerts?.severe)} severe or extreme`), kpi('M4.5+ quakes, 7 days', num(h.quakes?.length)), kpi('Large wildfires', num(h.fires?.length), '1,000+ acres'), kpi('Tropical systems', num(h.storms?.length))),
      el('div', { class: 'grid' },
        h.alerts?.byEvent?.length > 0 && hbar('Active alerts by type', h.alerts.byEvent, { source: 'National Weather Service', seriesName: 'Alerts' }),
        listCard({ title: 'Most severe active alerts', items: h.alerts?.top, cat: 'weather-alerts', source: 'National Weather Service', chips: (i) => [{ text: i.severity, cls: i.severity === 'Extreme' ? 'hot' : 'warn' }] }),
        tableCard({ title: 'Earthquakes, magnitude 4.5+, past 7 days', source: 'USGS', wide: false, rows: h.quakes || [], name: 'earthquakes', cols: [{ k: 'date', label: 'Time', fmt: (v) => ago(v) }, { k: 'mag', label: 'Mag', n: true }, { k: 'place', label: 'Location', link: (r) => r.url }] }),
        tableCard({ title: 'Largest active U.S. wildfires', source: 'NIFC', wide: false, rows: h.fires || [], name: 'wildfires', cols: [{ k: 'title', label: 'Fire' }, { k: 'state', label: 'State' }, { k: 'acres', label: 'Acres', n: true, fmt: (v) => num(Math.round(v)) }, { k: 'contained', label: 'Contained %', n: true, fmt: (v) => v ?? '—' }] }),
        listCard({ title: 'Active tropical systems', items: h.storms, cat: 'tropical', source: 'National Hurricane Center', empty: 'No active tropical systems.' }),
        listCard({ title: 'Global disaster alerts', items: h.global, cat: 'global-alerts', source: 'GDACS' })),
    ];
  }],

  notebook: ['Notebook', () => {
    const md = () => pins.map((p) => `- [${p.title}](${p.url || ''}) — ${p.source}${p.date ? `, ${dfmt(p.date)}` : ''}${p.note ? `\n  - Note: ${p.note}` : ''}`).join('\n');
    return [card({ title: 'Research notebook', cls: 'wide', sub: 'Items you pinned with ☆, with your notes. Saved in this browser only; export to keep them.', tools: [btn('Markdown', () => download(stampName('notebook', 'md'), `# Research notebook\n\n${md()}`, 'text/markdown')), btn('CSV', () => download(stampName('notebook', 'csv'), toCSV(pins, [{ k: 'pinned', label: 'Pinned' }, { k: 'cat', label: 'Category' }, { k: 'title', label: 'Title' }, { k: 'source', label: 'Source' }, { k: 'date', label: 'Date' }, { k: 'url', label: 'URL' }, { k: 'note', label: 'Note' }]), 'text/csv')), btn('Copy citations', () => copy(pins.map(cite).join('\n'))), btn('Clear', () => { pins = []; store.set('sod.pins', pins); render(); })],
      body: el('ul', { class: 'list' }, pins.length ? pins.map((p) => { const li = itemRow(p, p.cat, [{ text: p.cat }]); li.firstChild.append(el('textarea', { class: 'note', placeholder: 'Add a note…', 'aria-label': 'Note', oninput: (e) => { p.note = e.target.value; store.set('sod.pins', pins); } }, p.note || '')); return li; }) : el('li', { class: 'empty', text: 'Nothing pinned yet. Tap ☆ on any item.' })) })];
  }],

  sources: ['Sources', () => {
    const s = D.status?.sources || {};
    const rows = Object.entries(s).map(([name, v]) => ({ name, state: v.ok ? 'OK' : 'Failed', last: v.lastSuccess, count: v.count, every: v.everyMin ? `${v.everyMin} min` : 'every run', notes: [v.error, ...(v.notes || [])].filter(Boolean).join(' | ') }));
    return [tableCard({ title: 'Data source health', sub: 'Each source updates on its own schedule. A failed source keeps its last good data.', rows, name: 'source-status', cols: [{ k: 'name', label: 'Source' }, { k: 'state', label: 'Status' }, { k: 'last', label: 'Last success', fmt: (v) => (v ? `${ago(v)}` : 'never') }, { k: 'count', label: 'Items', n: true }, { k: 'every', label: 'Refresh' }, { k: 'notes', label: 'Notes' }] })];
  }],
};
const DECL_COLS = [{ k: 'declared', label: 'Declared' }, { k: 'n', label: 'Number' }, { k: 'type', label: 'Type' }, { k: 'state', label: 'State' }, { k: 'incident', label: 'Incident' }, { k: 'name', label: 'Title' }, { k: 'requested', label: 'Requested' }, { k: 'lag', label: 'Days', n: true }, { k: 'tribal', label: 'Tribal', fmt: (v) => (v ? 'Yes' : '') }];
const DENIAL_COLS = [{ k: 'decided', label: 'Decided' }, { k: 'status', label: 'Status' }, { k: 'state', label: 'State' }, { k: 'type', label: 'Type' }, { k: 'incident', label: 'Incident' }, { k: 'name', label: 'Event' }, { k: 'requested', label: 'Requested' }, { k: 'programs', label: 'Programs' }, { k: 'tribal', label: 'Tribal', fmt: (v) => (v ? 'Yes' : '') }];

// ---------- render ----------
function searchView() {
  const terms = S.q.toLowerCase().split(/\s+/).filter(Boolean);
  const res = allItems().filter((i) => { const hay = `${i.title} ${i.summary || ''} ${i.source || ''}`.toLowerCase(); return terms.every((t) => hay.includes(t)); }).sort((a, b) => Date.parse(b.date || 0) - Date.parse(a.date || 0));
  return [el('div', { class: 'grid' }, listCard({ title: `Search: ${S.q}`, sub: `${num(res.length)} matches across every feed.`, items: res, cat: `search-${S.q}`, chips: (i) => [{ text: i.cat }], wide: true, page: 40, filter: false, empty: 'No matches.' }))];
}
function paintTabs() {
  $('#tabs').replaceChildren(...Object.entries(TABS).map(([id, [label]]) => el('button', { class: 'tab', role: 'tab', type: 'button', 'aria-selected': String(!S.q && S.tab === id), onclick: () => go(id) }, label, id === 'notebook' && pins.length ? el('span', { class: 'badge', text: pins.length }) : null)));
}
function render() {
  S.after = [];
  let nodes;
  try { nodes = S.q ? searchView() : TABS[S.tab][1](); } catch (e) { console.error(e); nodes = [el('p', { class: 'empty', text: `This section could not be drawn: ${e.message}` })]; }
  $('#main').replaceChildren(...nodes.flat().filter(Boolean));
  S.after.forEach((f) => { try { f(); } catch (e) { console.error(e); } });
  paintTabs(); paintStamp();
}
function go(tab) { if (!TABS[tab]) tab = 'overview'; S.tab = tab; S.q = ''; $('#search').value = ''; if (location.hash !== `#${tab}`) history.replaceState(null, '', `#${tab}`); render(); window.scrollTo(0, 0); }
function paintStamp() {
  const u = D.status?.updated; const m = u ? (Date.now() - Date.parse(u)) / 60000 : Infinity;
  $('#dot').className = `dot ${m < 45 ? '' : m < 360 ? 'stale' : 'down'}`;
  $('#stampText').textContent = u ? `Updated ${ago(u)}${S.live ? ' · hazards live' : ''}` : 'No data yet';
  const b = $('#banner'); b.hidden = !D.status?.sample; if (D.status?.sample) b.textContent = 'SAMPLE DATA — placeholder figures shown until the first live update runs';
}

// ---------- data ----------
async function loadAll() {
  await Promise.all(FILES.map(async (f) => { try { const r = await fetch(`data/${f}.json?t=${Date.now()}`, { cache: 'no-store' }); if (r.ok) D[f] = await r.json(); } catch { /* keep last */ } }));
}
async function poll() {
  try {
    const r = await fetch(`data/status.json?t=${Date.now()}`, { cache: 'no-store' }); if (!r.ok) return;
    const s = await r.json();
    if (s.updated !== D.status?.updated) { await loadAll(); if (!document.activeElement || !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) render(); }
    else paintStamp();
  } catch { /* offline */ }
}
// Straight from the agencies to the browser, so hazards stay current between scheduled updates.
async function liveHazards() {
  if (D.status?.sample) return;
  try {
    const [q, a] = await Promise.all([
      fetch('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_week.geojson').then((r) => r.json()),
      fetch('https://api.weather.gov/alerts/active?status=actual&message_type=alert', { headers: { Accept: 'application/geo+json' } }).then((r) => r.json()),
    ]);
    const h = (D.hazards ||= {});
    h.quakes = q.features.map((f) => ({ id: f.id, title: f.properties.title, url: f.properties.url, date: new Date(f.properties.time).toISOString(), mag: f.properties.mag, place: f.properties.place, source: 'USGS' })).sort((x, y) => Date.parse(y.date) - Date.parse(x.date));
    const p = a.features.map((x) => x.properties), cnt = {}; p.forEach((x) => { cnt[x.event] = (cnt[x.event] || 0) + 1; });
    const rank = { Extreme: 0, Severe: 1, Moderate: 2, Minor: 3 };
    h.alerts = { total: p.length, severe: p.filter((x) => x.severity === 'Extreme' || x.severity === 'Severe').length,
      byEvent: Object.entries(cnt).sort((x, y) => y[1] - x[1]).slice(0, 14).map(([key, count]) => ({ key, count })),
      top: p.sort((x, y) => (rank[x.severity] ?? 9) - (rank[y.severity] ?? 9) || Date.parse(y.sent) - Date.parse(x.sent)).slice(0, 60).map((x) => ({ id: x.id, title: x.headline || x.event, url: x['@id'] || x.id, date: x.sent, source: x.senderName || 'NWS', summary: x.areaDesc || '', severity: x.severity, event: x.event })) };
    S.live = true;
    if ((S.tab === 'hazards' || S.tab === 'overview') && !S.q && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName || '')) render(); else paintStamp();
  } catch { S.live = false; }
}

let st;
$('#search').addEventListener('input', (e) => { clearTimeout(st); st = setTimeout(() => { S.q = e.target.value.trim(); render(); }, 250); });
window.addEventListener('hashchange', () => { const t = location.hash.slice(1); if (TABS[t] && t !== S.tab) go(t); });
(async () => {
  const t = location.hash.slice(1); if (TABS[t]) S.tab = t;
  await loadAll(); render();
  liveHazards();
  setInterval(poll, 60000); setInterval(liveHazards, 120000); setInterval(paintStamp, 30000);
})();
})();
