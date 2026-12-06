// Shared helpers for the State of Disaster data fetcher. No dependencies: Node 20+ only.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const iso = (d) => { if (d == null || d === '') return null; const t = new Date(d); return isNaN(t) ? null : t.toISOString(); };
export const daysAgo = (n) => new Date(Date.now() - n * 864e5);
export const ymd = (d) => new Date(d).toISOString().slice(0, 10);

let UA = 'StateOfDisasterDashboard/1.0';
export const setContact = (email) => { if (email && !/CHANGE-ME/.test(email)) UA = `StateOfDisasterDashboard/1.0 (${email})`; };

export async function http(url, { headers = {}, method = 'GET', body, timeout = 30000, retries = 1 } = {}) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fetch(url, {
        method, body, redirect: 'follow', signal: AbortSignal.timeout(timeout),
        headers: { 'User-Agent': UA, Accept: 'application/json, application/xml, text/xml, */*', ...headers },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
      return res;
    } catch (e) { lastErr = e; if (i < retries) await sleep(1500 * (i + 1)); }
  }
  throw lastErr;
}
export const getJSON = async (url, o) => (await http(url, o)).json();
export const getText = async (url, o) => (await http(url, o)).text();

// ---------- text ----------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', hellip: '…' };
export function decode(s = '') {
  return String(s)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);
}
export function clean(s = '') {
  let t = String(s).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  t = decode(t).replace(/<[^>]*>/g, ' ');
  return decode(t).replace(/\s+/g, ' ').trim();
}
const tag = (b, name) => {
  const m = b.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? m[1].trim() : '';
};

// ---------- RSS / Atom ----------
export function parseFeed(xml, sourceName = '') {
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>|<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  const out = [];
  for (const b of blocks) {
    const title = clean(tag(b, 'title'));
    let link = clean(tag(b, 'link'));
    if (!/^https?:/i.test(link)) {
      const alt = b.match(/<link[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["']/i) || b.match(/<link[^>]*href=["']([^"']+)["']/i);
      link = alt ? decode(alt[1]) : clean(tag(b, 'guid'));
    }
    const date = iso(clean(tag(b, 'pubDate') || tag(b, 'published') || tag(b, 'updated') || tag(b, 'dc:date')));
    const summary = clean(tag(b, 'description') || tag(b, 'summary') || tag(b, 'content')).slice(0, 320);
    const src = clean(tag(b, 'source')) || sourceName;
    if (title && /^https?:/i.test(link)) out.push({ title, url: link, date, summary, source: src });
  }
  return out;
}
export const gnewsUrl = (q) => `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`;
export async function gnews(q, label) {
  const items = parseFeed(await getText(gnewsUrl(q)), label || 'Google News');
  for (const it of items) {
    // Google News titles end with " - Publisher"; split it off so the source is the outlet.
    const m = it.title.match(/^(.*) - ([^-]{2,60})$/);
    if (m) { it.title = m[1].trim(); if (!it.source || it.source === 'Google News' || it.source === label) it.source = m[2].trim(); }
    it.summary = ''; // Google News descriptions only repeat the headline
  }
  return items;
}

// ---------- items ----------
export const termRx = (terms) => new RegExp(terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'i');
const keyOf = (it) => (it.id || it.url || it.title || '').toLowerCase().replace(/[?#].*$/, '');
const titleKey = (it) => (it.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 90);
/** Merge new items into old ones, drop duplicates, newest first, keep within maxAgeDays and max count. */
export function merge(fresh = [], old = [], { max = 400, maxAgeDays = 0, byTitle = true } = {}) {
  const seen = new Set(), seenT = new Set(), out = [];
  const cutoff = maxAgeDays ? Date.now() - maxAgeDays * 864e5 : 0;
  for (const it of [...fresh, ...old]) {
    if (!it || !it.title) continue;
    const k = keyOf(it), t = titleKey(it);
    if (seen.has(k) || (byTitle && t && seenT.has(t))) continue;
    if (cutoff && it.date && Date.parse(it.date) < cutoff) continue;
    seen.add(k); if (t) seenT.add(t);
    if (!it.firstSeen) it.firstSeen = new Date().toISOString();
    out.push(it);
  }
  out.sort((a, b) => Date.parse(b.date || b.firstSeen || 0) - Date.parse(a.date || a.firstSeen || 0));
  return out.slice(0, max);
}

// ---------- files ----------
export async function readJSON(path, fallback = null) {
  try { return JSON.parse(await readFile(path, 'utf8')); } catch { return fallback; }
}
export async function writeJSON(path, data) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(data));
}

// ---------- stats ----------
export const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
export const countBy = (arr, fn) => { const o = {}; for (const x of arr) { const k = fn(x); if (k != null && k !== '') o[k] = (o[k] || 0) + 1; } return o; };
export const pick = (o, names) => { for (const n of names) if (o && o[n] != null && o[n] !== '') return o[n]; return null; };
