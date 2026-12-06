#!/usr/bin/env node
// Writes clearly labelled SAMPLE data so the site has something to show before the first live update.
// Every title starts with "Sample" and status.json carries sample:true, which puts a banner on the page.
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { writeJSON } from './lib.mjs';
import { analyze } from './declarations.mjs';
const DATA = join(dirname(fileURLToPath(import.meta.url)), '..', 'data');
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const pickOne = (a) => a[Math.floor(rnd() * a.length)];
const now = new Date(); const iso = (d) => new Date(now - d * 864e5).toISOString();
const STATES = ['TX', 'CA', 'FL', 'OK', 'WA', 'LA', 'NY', 'KY', 'MO', 'NC', 'TN', 'OR', 'AK', 'IA', 'KS', 'GA'];
const INC = ['Severe Storm', 'Flood', 'Hurricane', 'Fire', 'Tornado', 'Winter Storm', 'Earthquake'];
const decls = []; let n = 1;
for (let y = 1953; y <= now.getUTCFullYear(); y++) {
  const count = Math.round(12 + (y - 1953) * 1.4 + rnd() * 25);
  for (let i = 0; i < count; i++) {
    const declared = new Date(Date.UTC(y, Math.floor(rnd() * 12), 1 + Math.floor(rnd() * 27)));
    if (declared > now) continue;
    const type = rnd() < 0.55 ? 'DR' : rnd() < 0.5 ? 'EM' : 'FM'; const lag = Math.round(5 + rnd() * 60);
    decls.push({ n: n++, type, state: pickOne(STATES), name: `Sample ${pickOne(INC)} event`, incident: type === 'FM' ? 'Fire' : pickOne(INC), declared: declared.toISOString().slice(0, 10), requested: new Date(declared - lag * 864e5).toISOString().slice(0, 10), begin: null, ia: rnd() < 0.4, pa: true, hm: rnd() < 0.7, tribal: rnd() < 0.04 });
  }
}
decls.sort((a, b) => b.declared.localeCompare(a.declared));
const denials = [];
for (let y = 1990; y <= now.getUTCFullYear(); y++) for (let i = 0; i < Math.round(4 + rnd() * 10); i++) {
  const d = new Date(Date.UTC(y, Math.floor(rnd() * 12), 1 + Math.floor(rnd() * 27))); if (d > now) continue;
  denials.push({ id: `S${y}${i}`, state: pickOne(STATES), name: `Sample ${pickOne(INC)} request`, incident: pickOne(INC), type: 'DR', requested: new Date(d - 30 * 864e5).toISOString().slice(0, 10), decided: d.toISOString().slice(0, 10), status: rnd() < 0.8 ? 'Turndown' : 'Appeal Denied', begin: null, tribal: false, programs: 'IA PA' });
}
denials.sort((a, b) => b.decided.localeCompare(a.decided));
const items = (label, k, src, span = 10) => Array.from({ length: k }, (_, i) => ({ id: `s-${label}-${i}`, title: `Sample ${label} headline ${i + 1}`, url: 'https://example.com/', date: iso(rnd() * span), source: pickOne(src), summary: 'Placeholder item. Real items replace this after the first update.' })).sort((a, b) => b.date.localeCompare(a.date));
const tally = (list) => Object.entries(list.reduce((o, i) => { o[i.source] = (o[i.source] || 0) + 1; return o; }, {})).sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ key, count }));

const a = analyze(decls, denials, now);
await writeJSON(join(DATA, 'declarations_all.json'), { updated: a.updated, declarations: decls, denials });
await writeJSON(join(DATA, 'declarations.json'), { ...a, notices: items('Federal Register notice', 8, ['Federal Register · Notice']).map((i) => ({ ...i, docType: 'Notice' })), pda: items('PDA report', 5, ['FEMA PDA report']), requestNews: items('declaration request story', 10, ['Sample Tribune', 'Sample Gazette']) });
const lvl = (list, extra) => list.map((i) => ({ ...i, ...extra }));
await writeJSON(join(DATA, 'legislation.json'), { updated: iso(0), keys: { congress: true, legiscan: true }, federal: lvl(items('federal bill', 14, ['119th Congress · House', '119th Congress · Senate'], 40), { level: 'Federal' }), state: items('state bill', 30, ['State legislature'], 40).map((i) => ({ ...i, state: pickOne(STATES), level: 'State' })), local: lvl(items('local ordinance', 8, ['seattle · Ordinance'], 40), { level: 'Local', jurisdiction: 'seattle' }), stateNews: items('state legislation story', 8, ['Sample Tribune']), localNews: items('local legislation story', 8, ['Sample Gazette']) });
const opps = Array.from({ length: 16 }, (_, i) => { const left = Math.round(3 + rnd() * 120); const close = new Date(+now + left * 864e5).toISOString().slice(0, 10); const agency = pickOne(['Department of Homeland Security - FEMA', 'Department of Homeland Security - FEMA', 'NOAA', 'HUD']); return { id: `s-opp-${i}`, title: `Sample ${pickOne(['Hazard Mitigation', 'Emergency Management Performance', 'Homeland Security', 'Flood Mitigation'])} Grant ${i + 1}`, url: 'https://example.com/', number: `SAMPLE-${1000 + i}`, agency, agencyCode: 'DHS', status: i % 5 ? 'posted' : 'forecasted', open: iso(20).slice(0, 10), close, daysLeft: left, date: iso(20), source: agency, summary: `closes ${close}` }; }).sort((x, y) => x.daysLeft - y.daysLeft);
await writeJSON(join(DATA, 'funding.json'), { updated: iso(0), opportunities: opps, notices: items('funding notice', 6, ['Federal Register · Notice'], 60), news: items('grant program story', 8, ['Sample Tribune']), byAgency: tally(opps), closingSoon: opps.filter((o) => o.daysLeft <= 30).length, forecasted: opps.filter((o) => o.status === 'forecasted').length });
const news = items('disaster news', 60, ['Sample Tribune', 'Sample Gazette', 'Sample Wire', 'Sample Post', 'Sample Herald'], 6);
await writeJSON(join(DATA, 'news.json'), { updated: iso(0), items: news, volume: Array.from({ length: 30 }, (_, i) => ({ date: iso(29 - i).slice(0, 10), value: Math.round(900 + rnd() * 700 + (i > 20 ? 600 : 0)) })), bySource: tally(news) });
await writeJSON(join(DATA, 'media.json'), { updated: iso(0), scanned: 240, items: items('journalist request', 9, ['Mastodon · @sample', 'Bluesky · @sample.bsky.social'], 5).map((i) => ({ ...i, platform: i.source.split(' ')[0] })) });
await writeJSON(join(DATA, 'tech.json'), { updated: iso(0), items: items('disaster tech update', 25, ['Sample Tech Daily', 'Sample GovTech'], 30) });
const pubs = items('publication article', 40, ['Homeland Security Today', 'Domestic Preparedness', 'Natural Hazards Center', 'GAO reports', 'Crisis Response Journal'], 40);
await writeJSON(join(DATA, 'publications.json'), { updated: iso(0), items: pubs, bySource: tally(pubs) });
const arts = items('journal article', 45, ['Int. Journal of Disaster Risk Reduction', 'Disasters', 'Natural Hazards Review', 'Risk Analysis', 'Natural Hazards'], 50).map((i) => ({ ...i, summary: 'A. Sample, B. Sample', kind: 'article' }));
await writeJSON(join(DATA, 'research.json'), { updated: iso(0), articles: arts, dissertations: items('dissertation', 10, ['Sample University'], 300).map((i) => ({ ...i, summary: 'C. Sample' })), topics: items('topic alert article', 8, ['Sample Journal'], 50).map((i) => ({ ...i, topic: 'complex adaptive systems disaster' })), byJournal: tally(arts) });
const books = Array.from({ length: 14 }, (_, i) => { const d = new Date(+now + (60 - i * 35) * 864e5).toISOString(); return { id: `s-book-${i}`, title: `Sample Disaster Book ${i + 1}`, url: 'https://example.com/', date: d, pub: d.slice(0, 10), source: 'Sample Press', summary: 'Sample Author', about: 'Placeholder description.' }; });
await writeJSON(join(DATA, 'books.json'), { updated: iso(0), items: books, upcoming: books.filter((b) => b.date > now.toISOString()).length });
const ev = ['Winter Storm Warning', 'Flood Warning', 'High Wind Warning', 'Red Flag Warning', 'Winter Weather Advisory', 'Dense Fog Advisory'];
await writeJSON(join(DATA, 'hazards.json'), { updated: iso(0),
  quakes: Array.from({ length: 12 }, (_, i) => ({ id: `s-q-${i}`, title: `Sample M ${(4.5 + rnd() * 2).toFixed(1)} quake`, url: 'https://example.com/', date: iso(rnd() * 7), mag: +(4.5 + rnd() * 2).toFixed(1), place: `Sample location ${i + 1}`, source: 'USGS' })).sort((x, y) => y.date.localeCompare(x.date)),
  alerts: { total: 412, severe: 96, byEvent: ev.map((e, i) => ({ key: e, count: 120 - i * 17 })), top: ev.map((e, i) => ({ id: `s-al-${i}`, title: `Sample ${e}`, url: 'https://example.com/', date: iso(0.1 * i), source: 'NWS Sample Office', summary: 'Sample County', severity: i < 2 ? 'Extreme' : 'Severe', event: e })) },
  fires: Array.from({ length: 6 }, (_, i) => ({ id: `s-f-${i}`, title: `Sample ${i + 1} Fire`, url: 'https://example.com/', date: iso(5 + i), acres: 42000 - i * 6000, contained: 10 + i * 12, state: pickOne(STATES), source: 'NIFC' })),
  storms: [], global: items('global alert', 8, ['GDACS'], 5) });
const names = ['hazards', 'news', 'media', 'tech', 'publications', 'declarations', 'legislation', 'funding', 'research', 'books'];
await writeJSON(join(DATA, 'status.json'), { updated: iso(0), sample: true, sources: Object.fromEntries(names.map((s) => [s, { ok: true, lastSuccess: iso(0), count: 0, notes: ['sample data'], everyMin: 0 }])) });
console.log('sample data written');
