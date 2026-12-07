#!/usr/bin/env node
// State of Disaster dashboard: data fetcher.
// Runs on a schedule (GitHub Actions) and writes data/*.json for the static site.
// Each source is independent: one failing never blocks the others, and a failed
// source keeps its last good file. Results are reported in data/status.json.
//
// Usage:  node scripts/fetch.mjs            (respect per-source intervals)
//         node scripts/fetch.mjs --force    (run everything now)
//         node scripts/fetch.mjs news media (run only the named sources)
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { sleep, iso, daysAgo, ymd, getJSON, getText, parseFeed, gnews, clean, termRx, merge, readJSON, writeJSON, countBy, pick, setContact } from './lib.mjs';
import { normalizeDeclarations, normalizeDenials, analyze } from './declarations.mjs';

process.on('unhandledRejection', (e) => console.error('unhandled:', e?.message || e));
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const cfg = await readJSON(join(ROOT, 'config', 'sources.json'));
setContact(cfg.contactEmail);
const mail = /CHANGE-ME/.test(cfg.contactEmail || '') ? '' : cfg.contactEmail;
const ENV = process.env;
const DIS = termRx(cfg.disasterTerms);
// Placeholder items from scripts/make-sample.mjs all link to example.com; never carry them into live data.
const isSample = (x) => x && typeof x === 'object' && x.url === 'https://example.com/';
const scrub = (v) => (Array.isArray(v) ? v.filter((x) => !isSample(x)).map(scrub) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, scrub(x)])) : v);
const prev = async (name) => scrub(await readJSON(join(DATA, `${name}.json`), {}));
const settle = async (jobs) => (await Promise.allSettled(jobs)).flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
const notes = [];
const tryEach = async (label, list, fn) => {
  const out = [];
  for (const x of list) {
    try { out.push(...(await fn(x))); } catch (e) { notes.push(`${label}: ${typeof x === 'string' ? x : x.name || ''} — ${e.message}`); }
  }
  return out;
};
const withKind = (items, kind) => items.map((i) => ({ ...i, kind }));

// ------------------------------------------------------------------ FEMA
async function femaAll(version, entity, extra = '') {
  const out = []; const top = 10000;
  for (let skip = 0; skip < 200000; skip += top) {
    const j = await getJSON(`https://www.fema.gov/api/open/${version}/${entity}?$top=${top}&$skip=${skip}${extra}`, { timeout: 90000, retries: 2 });
    const rows = j[entity] || [];
    out.push(...rows);
    if (rows.length < top) break;
  }
  return out;
}
async function declarations() {
  let raw;
  try { raw = await femaAll('v1', 'FemaWebDisasterDeclarations'); if (raw.length < 100) throw new Error('too few rows'); }
  catch (e) {
    notes.push(`declarations: per-declaration dataset unavailable (${e.message}); used DisasterDeclarationsSummaries, so request dates and lag are missing`);
    raw = await femaAll('v2', 'DisasterDeclarationsSummaries', '&$select=disasterNumber,state,declarationType,declarationDate,incidentType,declarationTitle,incidentBeginDate,iaProgramDeclared,ihProgramDeclared,paProgramDeclared,hmProgramDeclared,tribalRequest');
  }
  const decls = normalizeDeclarations(raw);
  if (decls.length < 100) throw new Error(`only ${decls.length} declarations parsed`);
  let denials = [];
  try { denials = normalizeDenials(await femaAll('v1', 'DeclarationDenials')); }
  catch (e) { notes.push(`declarations: denials dataset failed — ${e.message}`); denials = (await prev('declarations_all')).denials || []; }

  // Official notices in the Federal Register (declarations, amendments, rules, NOFOs).
  let notices = [];
  try {
    const j = await getJSON('https://www.federalregister.gov/api/v1/documents.json?per_page=100&order=newest&conditions[agencies][]=federal-emergency-management-agency');
    notices = (j.results || []).map((d) => ({ id: d.document_number, title: d.title, url: d.html_url, pdf: d.pdf_url, date: iso(d.publication_date), source: `Federal Register · ${d.type}`, summary: clean(d.abstract || '').slice(0, 320), docType: d.type }));
  } catch (e) { notes.push(`declarations: Federal Register — ${e.message}`); notices = (await prev('declarations')).notices || []; }

  // Preliminary Damage Assessment reports: the public part of request packages (best effort page read).
  let pda = (await prev('declarations')).pda || [];
  try {
    const html = await getText('https://www.fema.gov/disaster/how-declared/preliminary-damage-assessments/reports', { timeout: 60000, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; StateOfDisasterDashboard/1.0)', Accept: 'text/html' } });
    const found = [...html.matchAll(/<a[^>]+href="([^"]+\.pdf[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi)].map((m) => ({ url: new URL(m[1], 'https://www.fema.gov').href, title: clean(m[2]) || 'PDA report', source: 'FEMA PDA report' })).filter((x) => x.title.length > 3);
    if (found.length) pda = merge(found, pda, { max: 400, byTitle: false });
  } catch (e) { notes.push(`declarations: PDA report page — ${e.message}`); }

  const requestNews = await tryEach('declaration news', cfg.declarationRequests.queries, (q) => gnews(q));
  const old = await prev('declarations');
  const a = analyze(decls, denials);
  await writeJSON(join(DATA, 'declarations_all.json'), { updated: a.updated, declarations: decls, denials });
  return { ...a, notices, pda, requestNews: merge(requestNews, old.requestNews, { max: 150, maxAgeDays: 45 }) };
}

// ------------------------------------------------------------------ legislation
const BILL_PATH = { HR: 'house-bill', S: 'senate-bill', HJRES: 'house-joint-resolution', SJRES: 'senate-joint-resolution', HCONRES: 'house-concurrent-resolution', SCONRES: 'senate-concurrent-resolution', HRES: 'house-resolution', SRES: 'senate-resolution' };
const ordinal = (n) => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
async function legislation() {
  const old = await prev('legislation');
  const out = { federal: old.federal || [], state: old.state || [], local: old.local || [], stateNews: old.stateNews || [], localNews: old.localNews || [], keys: { congress: !!ENV.CONGRESS_API_KEY, legiscan: !!ENV.LEGISCAN_API_KEY } };

  if (ENV.CONGRESS_API_KEY) {
    try {
      const rx = termRx(cfg.legislation.federalKeywords); const bills = [];
      for (const offset of [0, 250, 500]) {
        const j = await getJSON(`https://api.congress.gov/v3/bill?format=json&limit=250&offset=${offset}&sort=updateDate+desc&api_key=${ENV.CONGRESS_API_KEY}`);
        bills.push(...(j.bills || []));
      }
      const fed = bills.filter((b) => rx.test(b.title || '')).map((b) => ({
        id: `${b.congress}-${b.type}-${b.number}`, title: `${b.type} ${b.number}: ${b.title}`,
        url: `https://www.congress.gov/bill/${ordinal(+b.congress)}-congress/${BILL_PATH[b.type] || 'house-bill'}/${b.number}`,
        date: iso(b.latestAction?.actionDate || b.updateDate), source: `${ordinal(+b.congress)} Congress · ${b.originChamber || ''}`.trim(),
        summary: b.latestAction?.text || '', chamber: b.originChamber || '', level: 'Federal',
      }));
      // Newest status wins for a bill already tracked.
      const ids = new Set(fed.map((f) => f.id));
      out.federal = merge(fed, out.federal.filter((f) => !ids.has(f.id)), { max: 400, byTitle: false });
    } catch (e) { notes.push(`legislation: Congress.gov — ${e.message}`); }
  } else notes.push('legislation: add CONGRESS_API_KEY to track federal bills');

  if (ENV.LEGISCAN_API_KEY) {
    const st = await tryEach('LegiScan', cfg.legislation.stateQueries, async (q) => {
      const j = await getJSON(`https://api.legiscan.com/?key=${ENV.LEGISCAN_API_KEY}&op=getSearch&state=ALL&query=${encodeURIComponent(q)}`);
      if (j.status !== 'OK') throw new Error(j.alert?.message || 'LegiScan error');
      return Object.entries(j.searchresult || {}).filter(([k]) => k !== 'summary').map(([, b]) => ({
        id: `ls-${b.bill_id}`, title: `${b.state} ${b.bill_number}: ${b.title}`, url: b.url, date: iso(b.last_action_date),
        source: `${b.state} legislature`, summary: b.last_action || '', state: b.state, level: 'State',
      }));
    });
    if (st.length) { const ids = new Set(st.map((s) => s.id)); out.state = merge(st, out.state.filter((s) => !ids.has(s.id)), { max: 500, byTitle: false }); }
  } else notes.push('legislation: add LEGISCAN_API_KEY to track state bills');

  // Ask for the most recently changed items and filter here: the service rejects text filters in the request.
  const LEG = termRx(cfg.legislation.legistarTerms);
  const loc = await tryEach('Legistar', cfg.legislation.legistarClients, async (c) => {
    const j = await getJSON(`https://webapi.legistar.com/v1/${c}/matters?$top=300&$orderby=${encodeURIComponent('MatterLastModifiedUtc desc')}`, { timeout: 30000, retries: 0 });
    return (Array.isArray(j) ? j : []).filter((m) => LEG.test(`${m.MatterTitle || ''} ${m.MatterName || ''}`)).map((m) => ({
      id: `lg-${c}-${m.MatterId}`, title: `${m.MatterFile || ''} ${m.MatterTitle || m.MatterName || ''}`.trim().slice(0, 260),
      url: `https://${c}.legistar.com/Legislation.aspx`, date: iso(m.MatterLastModifiedUtc || m.MatterIntroDate),
      source: `${c} · ${m.MatterTypeName || 'Matter'}`, summary: [m.MatterStatusName, m.MatterBodyName].filter(Boolean).join(' · '), level: 'Local', jurisdiction: c,
    }));
  });
  if (loc.length) { const ids = new Set(loc.map((s) => s.id)); out.local = merge(loc, out.local.filter((s) => !ids.has(s.id)), { max: 300, byTitle: false }); }

  out.stateNews = merge(await tryEach('state leg news', cfg.legislation.stateNewsQueries, (q) => gnews(q)), out.stateNews, { max: 120, maxAgeDays: 30 });
  out.localNews = merge(await tryEach('local leg news', cfg.legislation.localNewsQueries, (q) => gnews(q)), out.localNews, { max: 120, maxAgeDays: 30 });
  out.updated = new Date().toISOString();
  return out;
}

// ------------------------------------------------------------------ news
async function news() {
  const old = await prev('news');
  const fresh = [
    ...(await tryEach('news query', cfg.news.queries, (q) => gnews(q))),
    ...(await tryEach('news feed', cfg.news.feeds, async (f) => { const it = parseFeed(await getText(f.url), f.name); return f.filter ? it.filter((i) => DIS.test(`${i.title} ${i.summary}`)) : it; })),
  ];
  let volume = old.volume || [];
  try {
    const q = encodeURIComponent(cfg.news.gdeltQuery);
    const gdelt = async (rest) => { for (let i = 0; ; i++) { try { return await getJSON(`https://api.gdeltproject.org/api/v2/doc/doc?query=${q}&format=json&${rest}`, { retries: 0 }); } catch (e) { if (i >= 2) throw e; await sleep(12000 * (i + 1)); } } };
    const art = await gdelt('mode=ArtList&maxrecords=75&sort=DateDesc&timespan=1d');
    const gd = (s) => (s ? iso(s.replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/, '$1-$2-$3T$4:$5:$6Z')) : null);
    fresh.push(...(art.articles || []).map((a) => ({ title: a.title, url: a.url, date: gd(a.seendate), source: a.domain, summary: '' })));
    await sleep(6000); // GDELT asks for one request every five seconds
    const tl = await gdelt('mode=TimelineVolRaw&timespan=30d');
    const series = tl.timeline?.[0]?.data || [];
    const perDay = {};
    for (const p of series) { const d = (gd(p.date) || '').slice(0, 10); if (d) perDay[d] = (perDay[d] || 0) + (+p.value || 0); }
    const v = Object.entries(perDay).sort().map(([date, value]) => ({ date, value }));
    if (v.length) volume = v;
  } catch (e) { notes.push(`news: GDELT — ${e.message}`); }
  const items = merge(fresh, old.items, { max: 700, maxAgeDays: 14 });
  return { updated: new Date().toISOString(), items, volume, bySource: Object.entries(countBy(items, (i) => i.source)).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([key, count]) => ({ key, count })) };
}

// ------------------------------------------------------------------ publications + tech
const pubItems = async (p) => {
  let items = [];
  if (p.url) { try { items = parseFeed(await getText(p.url, { retries: 0 }), p.name); } catch { /* fall through to site search */ } }
  if (!items.length && p.site) items = (await gnews(`site:${p.site} when:30d`)).map((i) => ({ ...i, source: p.name }));
  if (p.filter) items = items.filter((i) => DIS.test(`${i.title} ${i.summary}`));
  return items.map((i) => ({ ...i, source: p.name }));
};
async function publications() {
  const old = await prev('publications');
  const items = merge(await tryEach('publication', cfg.publications, pubItems), old.items, { max: 500, maxAgeDays: 60 });
  return { updated: new Date().toISOString(), items, bySource: Object.entries(countBy(items, (i) => i.source)).sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ key, count })) };
}
async function tech() {
  const old = await prev('tech');
  const fresh = [
    ...(await tryEach('tech query', cfg.tech.queries, (q) => gnews(q))),
    ...(await tryEach('tech feed', cfg.tech.feeds, async (f) => parseFeed(await getText(f.url), f.name))),
  ];
  return { updated: new Date().toISOString(), items: merge(fresh, old.items, { max: 400, maxAgeDays: 45 }) };
}

// ------------------------------------------------------------------ research
const crItem = (w, kind) => ({
  id: w.DOI, title: clean((w.title || [])[0] || ''), url: w.URL || `https://doi.org/${w.DOI}`,
  date: iso(w.created?.['date-time'] || (w.issued?.['date-parts']?.[0] || []).join('-')),
  source: clean((w['container-title'] || [])[0] || w.publisher || ''),
  summary: (w.author || []).slice(0, 6).map((a) => [a.given, a.family].filter(Boolean).join(' ') || a.name).filter(Boolean).join(', '),
  kind, cited: w['is-referenced-by-count'] || 0,
});
async function research() {
  const old = await prev('research');
  const from = ymd(daysAgo(cfg.research.lookbackDays || 60));
  const m = mail ? `&mailto=${encodeURIComponent(mail)}` : '';
  const sel = '&select=DOI,title,author,container-title,created,issued,type,URL,is-referenced-by-count,publisher';
  const issn = cfg.research.journals.map((j) => `issn:${j.issn}`).join(',');
  let articles = old.articles || [], dissertations = old.dissertations || [], topics = old.topics || [];
  try {
    const j = await getJSON(`https://api.crossref.org/works?filter=${issn},from-created-date:${from}&sort=created&order=desc&rows=200${sel}${m}`);
    articles = merge((j.message?.items || []).map((w) => crItem(w, 'article')), articles, { max: 500, maxAgeDays: 120, byTitle: false });
  } catch (e) { notes.push(`research: Crossref journals — ${e.message}`); }
  try {
    const j = await getJSON(`https://api.crossref.org/works?query.bibliographic=${encodeURIComponent(cfg.research.dissertationQuery)}&filter=type:dissertation,from-created-date:${ymd(daysAgo(365))}&rows=60${sel}${m}`);
    dissertations = merge((j.message?.items || []).map((w) => crItem(w, 'dissertation')).filter((w) => DIS.test(w.title)), dissertations, { max: 200, byTitle: false });
  } catch (e) { notes.push(`research: Crossref dissertations — ${e.message}`); }
  try { // OpenAlex adds theses that never get a Crossref DOI. Works without a key at low volume; a key raises the limit.
    const key = ENV.OPENALEX_API_KEY ? `&api_key=${ENV.OPENALEX_API_KEY}` : '';
    const j = await getJSON(`https://api.openalex.org/works?search=${encodeURIComponent('disaster OR "emergency management"')}&filter=type:dissertation,from_publication_date:${ymd(daysAgo(365))}&sort=publication_date:desc&per-page=50${key}${m}`, { retries: 0 });
    const oa = (j.results || []).map((w) => ({ id: w.doi || w.id, title: clean(w.display_name || w.title || ''), url: w.doi || w.primary_location?.landing_page_url || w.id, date: iso(w.publication_date), source: w.primary_location?.source?.display_name || w.authorships?.[0]?.institutions?.[0]?.display_name || 'OpenAlex', summary: (w.authorships || []).slice(0, 4).map((a) => a.author?.display_name).filter(Boolean).join(', '), kind: 'dissertation', cited: w.cited_by_count || 0 }));
    dissertations = merge(oa, dissertations, { max: 200 });
  } catch (e) { notes.push(`research: OpenAlex dissertations — ${e.message}`); }
  const tp = await tryEach('research topic', cfg.research.topicQueries, async (q) => {
    const j = await getJSON(`https://api.crossref.org/works?query.bibliographic=${encodeURIComponent(q)}&filter=type:journal-article,from-created-date:${from}&rows=25${sel}${m}`);
    return (j.message?.items || []).map((w) => ({ ...crItem(w, 'article'), topic: q }));
  });
  if (tp.length) topics = merge(tp, topics, { max: 200, maxAgeDays: 120, byTitle: false });
  return { updated: new Date().toISOString(), articles, dissertations, topics, byJournal: Object.entries(countBy(articles, (a) => a.source)).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([key, count]) => ({ key, count })) };
}

// ------------------------------------------------------------------ books
async function books() {
  const old = await prev('books');
  const key = ENV.GOOGLE_BOOKS_API_KEY ? `&key=${ENV.GOOGLE_BOOKS_API_KEY}` : '';
  const cutoff = ymd(daysAgo(30.4 * (cfg.books.lookbackMonths || 18)));
  let fresh = await tryEach('Google Books', cfg.books.queries, async (q) => {
    const j = await getJSON(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&orderBy=newest&maxResults=40&printType=books&langRestrict=en${key}`, { retries: 0 });
    await sleep(800);
    return (j.items || []).map((b) => { const v = b.volumeInfo || {}; return { id: `gb-${b.id}`, title: v.subtitle ? `${v.title}: ${v.subtitle}` : v.title, url: v.infoLink || `https://books.google.com/books?id=${b.id}`, date: iso(v.publishedDate), pub: v.publishedDate || '', source: v.publisher || '', summary: (v.authors || []).join(', '), about: clean(v.description || '').slice(0, 300), categories: (v.categories || []).join(', ') }; });
  });
  if (!fresh.length) {
    if (!ENV.GOOGLE_BOOKS_API_KEY) notes.push('books: Google Books refuses requests without a key from shared servers — add the GOOGLE_BOOKS_API_KEY secret. Showing the thinner Open Library list meanwhile.');
    const BOOKISH = /disaster|emergenc|hurricane|wildfire|flood|earthquake|tornado|tsunami|catastroph|hazard|resilien|crisis|climate|evacuat|pandemic|fema/i;
    fresh = await tryEach('Open Library', ['disasters', 'emergency management', 'natural disasters', 'disaster relief', 'wildfires', 'hurricanes', 'floods'], async (subj) => {
      const j = await getJSON(`https://openlibrary.org/search.json?q=${encodeURIComponent(`subject:"${subj}" language:eng`)}&sort=new&limit=60&fields=key,title,subtitle,author_name,first_publish_year,publisher,subject`);
      return (j.docs || []).filter((d) => BOOKISH.test(`${d.title} ${d.subtitle || ''}`)).map((d) => ({ id: `ol-${d.key}`, title: d.subtitle ? `${d.title}: ${d.subtitle}` : d.title, url: `https://openlibrary.org${d.key}`, date: d.first_publish_year ? iso(`${d.first_publish_year}-01-01`) : null, pub: String(d.first_publish_year || ''), source: (d.publisher || [])[0] || '', summary: (d.author_name || []).join(', '), about: '', categories: (d.subject || []).slice(0, 6).join(', ') }));
    });
  }
  fresh = fresh.filter((b) => b.title && b.date && b.date.slice(0, 10) >= cutoff && DIS.test(`${b.title} ${b.about} ${b.categories}`));
  const items = merge(fresh, (old.items || []).filter((b) => b.date && b.date.slice(0, 10) >= cutoff && String(b.id).startsWith('gb-')), { max: 300 });
  const today = ymd(new Date());
  return { updated: new Date().toISOString(), items, upcoming: items.filter((b) => b.date.slice(0, 10) > today).length };
}

// ------------------------------------------------------------------ media requests (public posts only)
// Adjacent beats a disaster expert can speak to. Override with "beatTerms" / "beatQueries" under "media" in config/sources.json.
const BEAT_TERMS = ['climate', 'extreme weather', 'severe weather', 'heat wave', 'heatwave', 'infrastructure', 'power outage', 'blackout', 'power grid', 'public health', 'pandemic', 'outbreak', 'crisis communication', 'crisis management', 'business continuity', 'risk management', 'emergency', 'cyber attack', 'cyberattack', 'cyber-attack', 'cybersecurity', 'cyber security', 'ransomware', 'data breach', 'hacking', 'hacked', 'terrorism', 'terrorist', 'terror attack', 'extremis', 'mass shooting', 'active shooter', 'homeland security'];
const BEAT_QUERIES = ['#journorequest cyber', '#journorequest ransomware', '#journorequest terrorism', '#journorequest infrastructure', '#journorequest "public health"', '#journorequest "extreme weather"', '#journorequest crisis', '#journorequest resilience'];
async function media() {
  const old = await prev('media');
  const m = { ...cfg.media, blueskyQueries: [...cfg.media.blueskyQueries, ...(cfg.media.beatQueries || BEAT_QUERIES)] };
  const BEAT = termRx(cfg.media.beatTerms || BEAT_TERMS);
  const fresh = [];
  fresh.push(...(await tryEach('Mastodon', m.mastodonTags, async (t) => {
    const j = await getJSON(`https://${m.mastodonHost}/api/v1/timelines/tag/${encodeURIComponent(t)}?limit=40`);
    return j.map((s) => ({ id: s.url, title: clean(s.content).slice(0, 280), url: s.url, date: iso(s.created_at), source: `Mastodon · @${s.account?.acct || ''}`, summary: `#${t}`, platform: 'Mastodon' }));
  })));
  let token = '';
  if (ENV.BSKY_HANDLE && ENV.BSKY_APP_PASSWORD) {
    try { token = (await getJSON('https://bsky.social/xrpc/com.atproto.server.createSession', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: ENV.BSKY_HANDLE, password: ENV.BSKY_APP_PASSWORD }) })).accessJwt; }
    catch (e) { notes.push(`media: Bluesky sign-in — ${e.message}`); }
  }
  const hosts = token ? ['https://bsky.social'] : ['https://public.api.bsky.app', 'https://api.bsky.app'];
  let bskyFailed = 0;
  for (const q of m.blueskyQueries) {
    let ok = false;
    for (const h of hosts) {
      try {
        const j = await getJSON(`${h}/xrpc/app.bsky.feed.searchPosts?q=${encodeURIComponent(q)}&sort=latest&limit=40`, { headers: token ? { Authorization: `Bearer ${token}` } : {}, retries: 0 });
        fresh.push(...(j.posts || []).map((p) => ({ id: p.uri, title: clean(p.record?.text || '').slice(0, 280), url: `https://bsky.app/profile/${p.author?.handle}/post/${p.uri.split('/').pop()}`, date: iso(p.record?.createdAt || p.indexedAt), source: `Bluesky · @${p.author?.handle || ''}`, summary: p.author?.displayName || '', platform: 'Bluesky' })));
        ok = true; break;
      } catch { /* try next host */ }
    }
    if (!ok) bskyFailed++;
  }
  if (bskyFailed) notes.push(`media: Bluesky search refused ${bskyFailed}/${m.blueskyQueries.length} queries${token ? '' : ' — add BSKY_HANDLE and BSKY_APP_PASSWORD secrets to sign in'}`);
  fresh.push(...(await tryEach('media news', m.newsQueries, (q) => gnews(q))).map((i) => ({ ...i, platform: 'News' })));
  const REQ = /journo ?request|prrequest|looking for|seeking|sources?\b|expert|interview|comment|speak (to|with)|talk to|deadline|case stud/i;
  const relevant = fresh.filter((i) => (DIS.test(i.title) || (i.platform !== 'News' && BEAT.test(i.title))) && (i.platform === 'News' || REQ.test(i.title)))
    .map((i) => (DIS.test(i.title) ? i : { ...i, summary: ['Adjacent beat', i.summary].filter(Boolean).join(' · ') }));
  return { updated: new Date().toISOString(), items: merge(relevant, old.items, { max: 300, maxAgeDays: 30 }), scanned: fresh.length };
}

// ------------------------------------------------------------------ funding (NOFOs)
const usDate = (s) => { const m = String(s || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : (iso(s) || '').slice(0, 10) || null; };
async function funding() {
  const old = await prev('funding');
  const g = cfg.grants; const PROG = termRx(g.programTerms);
  const search = async (body) => {
    const j = await getJSON('https://api.grants.gov/v1/api/search2', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rows: 100, oppStatuses: 'forecasted|posted', ...body }) });
    return (j.data?.oppHits || []).map((o) => ({
      id: `gg-${o.id}`, title: clean(o.title || ''), url: `https://www.grants.gov/search-results-detail/${o.id}`,
      number: o.number || '', agency: pick(o, ['agencyName', 'agency', 'agencyCode']) || '', agencyCode: o.agencyCode || '',
      status: o.oppStatus || '', open: usDate(o.openDate), close: usDate(o.closeDate), aln: (o.cfdaList || o.alnList || []).join(', '),
    }));
  };
  let opps = [
    ...(await tryEach('Grants.gov keyword', g.keywords, (k) => search({ keyword: k }))),
    ...(await tryEach('Grants.gov agency', g.agencies, (a) => search({ agencies: a }))),
  ];
  const seen = new Set();
  opps = opps.filter((o) => !seen.has(o.id) && seen.add(o.id) && (PROG.test(o.title) || /^DHS/i.test(o.agencyCode)));
  const today = ymd(new Date());
  if (!opps.length && old.opportunities?.length) { notes.push('funding: Grants.gov returned nothing; kept last list'); opps = old.opportunities; }
  opps = opps.map((o) => ({ ...o, date: iso(o.open), daysLeft: o.close ? Math.round((Date.parse(o.close) - Date.parse(today)) / 864e5) : null, source: o.agency, summary: [o.number, o.status, o.close ? `closes ${o.close}` : 'no close date listed'].filter(Boolean).join(' · ') }))
    .filter((o) => o.daysLeft == null || o.daysLeft >= 0)
    .sort((a, b) => (a.daysLeft ?? 9999) - (b.daysLeft ?? 9999));
  let notices = old.notices || [];
  try {
    const terms = ['"notice of funding opportunity"', '"hazard mitigation" grant', '"homeland security grant"', '"emergency management performance grant"'];
    const got = await tryEach('Federal Register funding', terms, async (t) => {
      const j = await getJSON(`https://www.federalregister.gov/api/v1/documents.json?per_page=40&order=newest&conditions[term]=${encodeURIComponent(t)}&conditions[agencies][]=federal-emergency-management-agency&conditions[agencies][]=homeland-security-department`);
      return (j.results || []).map((d) => ({ id: d.document_number, title: d.title, url: d.html_url, date: iso(d.publication_date), source: `Federal Register · ${d.type}`, summary: clean(d.abstract || '').slice(0, 320) }));
    });
    notices = merge(got, notices, { max: 150, maxAgeDays: 365, byTitle: false });
  } catch (e) { notes.push(`funding: Federal Register — ${e.message}`); }
  const newsItems = merge(await tryEach('funding news', g.newsQueries, (q) => gnews(q)), old.news, { max: 150, maxAgeDays: 45 });
  return {
    updated: new Date().toISOString(), opportunities: opps, notices, news: newsItems,
    byAgency: Object.entries(countBy(opps, (o) => o.agency)).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([key, count]) => ({ key, count })),
    closingSoon: opps.filter((o) => o.daysLeft != null && o.daysLeft <= 30).length,
    forecasted: opps.filter((o) => /forecast/i.test(o.status)).length,
  };
}

// ------------------------------------------------------------------ RFPs and solicitations
// SAM.gov gives a personal key about 10 requests a day, so each run spends ONE request and
// rotates through the searches below; results accumulate between runs.
const SAM_SEARCHES = [
  { title: 'emergency management' }, { title: 'disaster' }, { title: 'hazard mitigation' }, { title: 'emergency preparedness' },
  { title: 'emergency operations' }, { title: 'continuity of operations' }, { title: 'homeland security' }, { title: 'emergency response' },
  { title: 'wildfire' }, { title: 'flood' },
];
const RFP_NEWS = [
  '("request for proposals" OR RFP OR "request for qualifications") ("emergency management" OR "hazard mitigation plan" OR "emergency operations plan") when:21d',
  '(RFP OR "request for proposals" OR "seeking bids") ("disaster recovery" OR "debris removal" OR "emergency operations center" OR "after-action report") (city OR county OR state) when:21d',
  '("request for proposals" OR RFP) ("emergency notification" OR "mass notification" OR "emergency alert") (city OR county) when:21d',
];
const mdY = (d) => { const t = new Date(d); return `${String(t.getUTCMonth() + 1).padStart(2, '0')}/${String(t.getUTCDate()).padStart(2, '0')}/${t.getUTCFullYear()}`; };
async function rfps() {
  const old = await prev('rfps'); const r = cfg.rfps || {};
  const today = ymd(new Date());
  let federal = old.federal || [], sled = old.sled || [], cursor = old.samCursor || 0;
  if (ENV.SAM_API_KEY) {
    const searches = r.samSearches || SAM_SEARCHES; const q = searches[cursor % searches.length];
    try {
      const params = new URLSearchParams({ api_key: ENV.SAM_API_KEY, postedFrom: mdY(daysAgo(r.lookbackDays || 45)), postedTo: mdY(new Date()), limit: '1000', offset: '0', ...q });
      const j = await getJSON(`https://api.sam.gov/opportunities/v2/search?${params}`, { retries: 0, timeout: 60000 });
      const got = (j.opportunitiesData || []).filter((o) => o.active !== 'No').map((o) => ({
        id: `sam-${o.noticeId}`, title: clean(o.title || ''), url: o.uiLink || `https://sam.gov/opp/${o.noticeId}/view`,
        agency: String(o.fullParentPathName || o.organizationName || '').split('.').slice(0, 2).join(' · '),
        type: o.type || o.baseType || '', setAside: o.typeOfSetAsideDescription || '', number: o.solicitationNumber || '', naics: o.naicsCode || '',
        posted: (iso(o.postedDate) || '').slice(0, 10), due: /^\d{4}-\d{2}-\d{2}/.test(o.responseDeadLine || '') ? o.responseDeadLine.slice(0, 10) : (iso(o.responseDeadLine) || '').slice(0, 10) || null,
        state: o.placeOfPerformance?.state?.code || '', match: Object.values(q)[0],
      }));
      const ids = new Set(got.map((g) => g.id));
      federal = [...got, ...federal.filter((f) => !ids.has(f.id))];
      cursor++;
    } catch (e) { notes.push(`rfps: SAM.gov (${Object.values(q)[0]}) — ${e.message}${/429/.test(e.message) ? ' — daily request allowance used up; it resets tomorrow' : ''}`); }
  } else notes.push('rfps: add the SAM_API_KEY secret to track federal solicitations');
  federal = federal.filter((f) => (f.due ? f.due >= today : f.posted >= ymd(daysAgo(60)))).map((f) => ({ ...f, date: iso(f.posted), daysLeft: f.due ? Math.round((Date.parse(f.due) - Date.parse(today)) / 864e5) : null, source: f.agency, summary: [f.type, f.number, f.due ? `due ${f.due}` : 'no deadline listed'].filter(Boolean).join(' · ') }))
    .sort((a, b) => (a.daysLeft ?? 9999) - (b.daysLeft ?? 9999)).slice(0, 600);

  // Optional paid source for state and local bids. Unverified until a subscription exists: field names are tolerant on purpose.
  if (ENV.HIGHERGOV_API_KEY) {
    try {
      const params = new URLSearchParams({ api_key: ENV.HIGHERGOV_API_KEY, source_type: 'sled', page_size: '100', ordering: '-posted_date' });
      if (ENV.HIGHERGOV_SEARCH_ID) params.set('search_id', ENV.HIGHERGOV_SEARCH_ID);
      const j = await getJSON(`https://www.highergov.com/api-external/opportunity/?${params}`, { retries: 0, timeout: 60000 });
      const got = (j.results || []).map((o) => ({
        id: `hg-${pick(o, ['opp_key', 'source_id', 'id'])}`, title: clean(pick(o, ['title']) || ''), url: pick(o, ['path', 'source_path', 'url']) || 'https://www.highergov.com/',
        agency: o.agency?.agency_name || pick(o, ['agency_name']) || '', type: pick(o, ['opp_type', 'source_type']) || '', number: pick(o, ['source_id']) || '',
        posted: (iso(pick(o, ['posted_date', 'captured_date'])) || '').slice(0, 10), due: (iso(pick(o, ['due_date'])) || '').slice(0, 10) || null, state: o.agency?.state || pick(o, ['pop_state']) || '',
      })).filter((o) => o.title && (ENV.HIGHERGOV_SEARCH_ID || DIS.test(o.title)));
      const ids = new Set(got.map((g) => g.id));
      sled = [...got, ...sled.filter((f) => !ids.has(f.id))];
    } catch (e) { notes.push(`rfps: HigherGov — ${e.message}`); }
  }
  sled = sled.filter((f) => (f.due ? f.due >= today : f.posted >= ymd(daysAgo(60)))).map((f) => ({ ...f, date: iso(f.posted), daysLeft: f.due ? Math.round((Date.parse(f.due) - Date.parse(today)) / 864e5) : null, source: f.agency, summary: [f.state, f.number, f.due ? `due ${f.due}` : ''].filter(Boolean).join(' · ') }))
    .sort((a, b) => (a.daysLeft ?? 9999) - (b.daysLeft ?? 9999)).slice(0, 600);

  const leads = merge(await tryEach('RFP news', r.newsQueries || RFP_NEWS, (q) => gnews(q)), old.leads, { max: 200, maxAgeDays: 45 });
  const tally = (list, fn, n) => Object.entries(countBy(list, fn)).sort((a, b) => b[1] - a[1]).slice(0, n).map(([key, count]) => ({ key, count }));
  return {
    updated: new Date().toISOString(), federal, sled, leads, samCursor: cursor, keys: { sam: !!ENV.SAM_API_KEY, highergov: !!ENV.HIGHERGOV_API_KEY },
    byAgency: tally(federal, (f) => f.agency.split(' · ').pop(), 12), byType: tally(federal, (f) => f.type, 8),
    closingSoon: federal.filter((f) => f.daysLeft != null && f.daysLeft <= 14).length,
  };
}

// ------------------------------------------------------------------ live hazards
async function hazards() {
  const old = await prev('hazards');
  const out = { updated: new Date().toISOString(), quakes: old.quakes || [], alerts: old.alerts || { total: 0, byEvent: [], top: [] }, fires: old.fires || [], storms: old.storms || [], global: old.global || [] };
  const part = async (label, fn) => { try { await fn(); } catch (e) { notes.push(`hazards: ${label} — ${e.message}`); } };
  await Promise.all([
    part('USGS', async () => {
      const j = await getJSON('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_week.geojson');
      out.quakes = (j.features || []).map((f) => ({ id: f.id, title: f.properties.title, url: f.properties.url, date: iso(f.properties.time), mag: f.properties.mag, place: f.properties.place, tsunami: !!f.properties.tsunami, alert: f.properties.alert, source: 'USGS' })).sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
    }),
    part('NWS', async () => {
      const j = await getJSON('https://api.weather.gov/alerts/active?status=actual&message_type=alert', { headers: { Accept: 'application/geo+json' } });
      const f = (j.features || []).map((x) => x.properties);
      const rank = { Extreme: 0, Severe: 1, Moderate: 2, Minor: 3, Unknown: 4 };
      out.alerts = {
        total: f.length, severe: f.filter((a) => a.severity === 'Extreme' || a.severity === 'Severe').length,
        byEvent: Object.entries(countBy(f, (a) => a.event)).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([key, count]) => ({ key, count })),
        bySeverity: Object.entries(countBy(f, (a) => a.severity)).map(([key, count]) => ({ key, count })),
        top: f.sort((a, b) => (rank[a.severity] ?? 9) - (rank[b.severity] ?? 9) || Date.parse(b.sent) - Date.parse(a.sent)).slice(0, 60).map((a) => ({ id: a.id, title: a.headline || a.event, url: a['@id'] || a.id, date: iso(a.sent), source: a.senderName || 'NWS', summary: a.areaDesc || '', severity: a.severity, event: a.event, expires: iso(a.expires) })),
      };
    }),
    part('NIFC wildfires', async () => {
      const base = 'https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Incident_Locations_Current/FeatureServer/0/query?';
      const ask = async (params) => { const j = await getJSON(base + new URLSearchParams({ returnGeometry: 'false', f: 'json', ...params })); if (j.error) throw new Error(j.error.message); return j.features || []; };
      let rows;
      try { rows = await ask({ where: "IncidentTypeCategory='WF' AND IncidentSize>=1000", outFields: '*', orderByFields: 'IncidentSize DESC', resultRecordCount: '40' }); }
      catch { rows = await ask({ where: '1=1', outFields: '*', resultRecordCount: '2000' }); } // field names changed: take everything and sort here
      out.fires = rows.map(({ attributes: a }) => ({ id: a.UniqueFireIdentifier || a.IrwinID || a.OBJECTID, title: `${a.IncidentName || 'Unnamed'} Fire`, url: 'https://inciweb.wildfire.gov/', date: iso(a.FireDiscoveryDateTime), acres: +(a.IncidentSize ?? a.DailyAcres ?? 0), contained: a.PercentContained, state: String(a.POOState || '').replace('US-', ''), county: a.POOCounty, type: a.IncidentTypeCategory, source: 'NIFC' }))
        .filter((f) => f.acres >= 1000 && (!f.type || f.type === 'WF')).sort((a, b) => b.acres - a.acres).slice(0, 40);
    }),
    part('NHC', async () => {
      const j = await getJSON('https://www.nhc.noaa.gov/CurrentStorms.json');
      out.storms = (j.activeStorms || []).map((s) => ({ id: s.id, title: `${s.classification || ''} ${s.name}`.trim(), url: s.publicAdvisory?.url || 'https://www.nhc.noaa.gov/', date: iso(s.lastUpdate), intensity: s.intensity, pressure: s.pressure, movement: `${s.movementDir ?? ''}° at ${s.movementSpeed ?? ''} mph`, source: 'NHC' }));
    }),
    part('GDACS', async () => {
      out.global = parseFeed(await getText('https://www.gdacs.org/xml/rss.xml'), 'GDACS').slice(0, 40);
    }),
  ]);
  return out;
}

// ------------------------------------------------------------------ runner
// minutes between runs: fast-moving sources run every time, slow ones less often.
const SOURCES = {
  hazards: { fn: hazards, every: 0 },
  news: { fn: news, every: 0 },
  media: { fn: media, every: 20 },
  tech: { fn: tech, every: 30 },
  publications: { fn: publications, every: 30 },
  declarations: { fn: declarations, every: 30 },
  legislation: { fn: legislation, every: 60 },
  funding: { fn: funding, every: 60 },
  rfps: { fn: rfps, every: 175 },   // about 8 runs a day, one SAM.gov request each
  research: { fn: research, every: 180 },
  books: { fn: books, every: 360 },
};

const args = process.argv.slice(2);
const force = args.includes('--force');
const only = args.filter((a) => !a.startsWith('--'));
const status = await readJSON(join(DATA, 'status.json'), { sources: {} });
status.sources ||= {};
const size = (d) => ['items', 'recent', 'articles', 'opportunities', 'quakes', 'federal', 'leads'].reduce((n, k) => n + (Array.isArray(d?.[k]) ? d[k].length : 0), 0);

// One-time cleanup: strip placeholder items from every saved file now, and re-run any source that had them.
for (const name of [...Object.keys(SOURCES), 'declarations_all']) {
  const file = join(DATA, `${name}.json`); const raw = await readJSON(file, null); if (!raw) continue;
  const cleaned = scrub(raw);
  if (JSON.stringify(cleaned) !== JSON.stringify(raw)) { await writeJSON(file, cleaned); if (status.sources[name]) status.sources[name].lastSuccess = null; console.log(`cleaned placeholder items from ${name}`); }
}

for (const [name, s] of Object.entries(SOURCES)) {
  if (only.length && !only.includes(name)) continue;
  const st = (status.sources[name] ||= {});
  if (!force && !only.length && st.lastSuccess && Date.now() - Date.parse(st.lastSuccess) < s.every * 60000 - 60000) continue;
  const t0 = Date.now(); notes.length = 0;
  try {
    const data = await s.fn();
    await writeJSON(join(DATA, `${name}.json`), data);
    Object.assign(st, { ok: true, lastSuccess: new Date().toISOString(), error: null, count: size(data) });
    console.log(`✓ ${name} (${size(data)} items, ${Date.now() - t0} ms)`);
  } catch (e) {
    Object.assign(st, { ok: false, error: String(e.message || e).slice(0, 300) });
    console.error(`✗ ${name}: ${e.message}`);
  }
  Object.assign(st, { lastRun: new Date().toISOString(), ms: Date.now() - t0, everyMin: s.every, notes: [...notes].slice(0, 25) });
  for (const n of notes) console.log(`   · ${n}`);
}
status.updated = new Date().toISOString();
status.sample = false;
await writeJSON(join(DATA, 'status.json'), status);
