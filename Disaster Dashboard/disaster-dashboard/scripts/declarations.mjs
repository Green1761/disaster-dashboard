// Turns raw OpenFEMA records into the declaration analytics the dashboard charts.
import { median, countBy, pick, iso } from './lib.mjs';

export const ADMINS = [
  ['Eisenhower', '1953-01-20'], ['Kennedy', '1961-01-20'], ['Johnson', '1963-11-22'], ['Nixon', '1969-01-20'],
  ['Ford', '1974-08-09'], ['Carter', '1977-01-20'], ['Reagan', '1981-01-20'], ['G.H.W. Bush', '1989-01-20'],
  ['Clinton', '1993-01-20'], ['G.W. Bush', '2001-01-20'], ['Obama', '2009-01-20'], ['Trump (1st)', '2017-01-20'],
  ['Biden', '2021-01-20'], ['Trump (2nd)', '2025-01-20'],
];
export const adminOf = (date) => {
  const t = Date.parse(date); let name = null;
  for (const [n, s] of ADMINS) if (t >= Date.parse(s)) name = n;
  return name;
};
const typeCode = (t = '') => /major/i.test(t) ? 'DR' : /emerg/i.test(t) ? 'EM' : /fire/i.test(t) ? 'FM' : String(t).toUpperCase().slice(0, 2);
const yes = (v) => v === true || v === 1 || v === '1' || /^(y|yes|true)$/i.test(String(v));
const day = (d) => (iso(d) || '').slice(0, 10) || null;

/** One row per declaration, whichever OpenFEMA dataset it came from. */
export function normalizeDeclarations(rows) {
  const byNum = new Map();
  for (const r of rows) {
    const n = pick(r, ['disasterNumber']);
    const type = typeCode(pick(r, ['declarationType']) || '');
    if (n == null) continue;
    const key = `${type}-${n}`;
    if (byNum.has(key)) continue;
    byNum.set(key, {
      n: +n, type, state: pick(r, ['stateCode', 'state']) || '',
      name: pick(r, ['disasterName', 'declarationTitle']) || '',
      incident: pick(r, ['incidentType']) || 'Other',
      declared: day(pick(r, ['declarationDate'])), requested: day(pick(r, ['declarationRequestDate'])),
      begin: day(pick(r, ['incidentBeginDate'])),
      ia: yes(pick(r, ['iaProgramDeclared'])) || yes(pick(r, ['ihProgramDeclared'])), pa: yes(pick(r, ['paProgramDeclared'])), hm: yes(pick(r, ['hmProgramDeclared'])),
      tribal: yes(pick(r, ['tribalRequest'])),
    });
  }
  return [...byNum.values()].filter((d) => d.declared).sort((a, b) => b.declared.localeCompare(a.declared) || b.n - a.n);
}

export function normalizeDenials(rows) {
  return rows.map((r) => ({
    id: pick(r, ['declarationRequestNumber', 'id']),
    state: pick(r, ['stateAbbreviation', 'stateCode', 'state']) || '',
    name: pick(r, ['incidentName', 'disasterName', 'declarationTitle']) || '',
    incident: pick(r, ['requestedIncidentTypes', 'incidentType']) || '',
    type: typeCode(pick(r, ['declarationRequestType', 'declarationType']) || ''),
    requested: day(pick(r, ['declarationRequestDate', 'requestDate'])),
    decided: day(pick(r, ['requestStatusDate', 'statusDate', 'denialDate'])),
    status: pick(r, ['currentRequestStatus', 'requestStatus', 'status']) || 'Denied',
    begin: day(pick(r, ['incidentBeginDate'])),
    tribal: yes(pick(r, ['tribalRequest'])),
    programs: ['ia', 'pa', 'hm', 'ih'].filter((p) => yes(r[`${p}ProgramRequested`])).map((p) => p.toUpperCase()).join(' '),
  })).filter((d) => d.requested || d.decided)
    .sort((a, b) => (b.decided || b.requested).localeCompare(a.decided || a.requested));
}

const lagDays = (d) => {
  if (!d.requested || !d.declared) return null;
  const n = Math.round((Date.parse(d.declared) - Date.parse(d.requested)) / 864e5);
  return n >= 0 && n <= 730 ? n : null;
};

export function analyze(decls, denials, now = new Date()) {
  const year = now.getUTCFullYear();
  const yr = (s) => +s.slice(0, 4);
  const denialDate = (d) => d.decided || d.requested;
  const firstDenialYear = denials.length ? Math.min(...denials.map((d) => yr(denialDate(d)))) : null;

  // --- yearly series ---
  const years = {};
  const row = (y) => (years[y] ||= { year: y, DR: 0, EM: 0, FM: 0, denials: 0, lags: [] });
  for (const d of decls) {
    const r = row(yr(d.declared)); if (r[d.type] != null) r[d.type]++;
    const l = lagDays(d); if (l != null && d.type !== 'FM') r.lags.push(l);
  }
  for (const d of denials) row(yr(denialDate(d))).denials++;
  const yearly = Object.values(years).sort((a, b) => a.year - b.year).map((r) => {
    const approved = r.DR + r.EM;
    const hasDenials = firstDenialYear != null && r.year >= firstDenialYear;
    return {
      year: r.year, DR: r.DR, EM: r.EM, FM: r.FM, denials: hasDenials ? r.denials : null,
      approvalRate: hasDenials && approved + r.denials > 0 ? +(100 * approved / (approved + r.denials)).toFixed(1) : null,
      medianLagDays: r.lags.length >= 3 ? median(r.lags) : null, lagN: r.lags.length,
    };
  });

  // --- by administration ---
  const adm = {};
  const arow = (n) => (adm[n] ||= { admin: n, DR: 0, EM: 0, FM: 0, denials: 0, lags: [] });
  for (const d of decls) { const n = adminOf(d.declared); if (!n) continue; const r = arow(n); if (r[d.type] != null) r[d.type]++; const l = lagDays(d); if (l != null && d.type !== 'FM') r.lags.push(l); }
  for (const d of denials) { const n = adminOf(denialDate(d)); if (n) arow(n).denials++; }
  const byAdmin = ADMINS.map(([n, start], i) => {
    const r = adm[n]; if (!r) return null;
    const end = ADMINS[i + 1] ? Date.parse(ADMINS[i + 1][1]) : now.getTime();
    const yrs = Math.max(0.1, (end - Date.parse(start)) / (365.25 * 864e5));
    const approved = r.DR + r.EM;
    const covered = firstDenialYear != null && +start.slice(0, 4) >= firstDenialYear;
    return {
      admin: n, start, DR: r.DR, EM: r.EM, FM: r.FM, denials: covered ? r.denials : null,
      approvalRate: covered && approved + r.denials ? +(100 * approved / (approved + r.denials)).toFixed(1) : null,
      perYear: +(approved / yrs).toFixed(1), medianLagDays: r.lags.length >= 3 ? median(r.lags) : null,
    };
  }).filter(Boolean);

  // --- windows ---
  const since = (n) => new Date(now.getTime() - n * 864e5).toISOString().slice(0, 10);
  const d365 = since(365), d730 = since(730);
  const last12 = decls.filter((d) => d.declared >= d365), prior12 = decls.filter((d) => d.declared >= d730 && d.declared < d365);
  const den12 = denials.filter((d) => denialDate(d) >= d365), denPrior = denials.filter((d) => denialDate(d) >= d730 && denialDate(d) < d365);
  const nonFM = (a) => a.filter((d) => d.type !== 'FM');
  const rate = (a, dn) => { const ap = nonFM(a).length; return ap + dn.length ? +(100 * ap / (ap + dn.length)).toFixed(1) : null; };
  const doy = now.toISOString().slice(5, 10);
  const ytd = (y) => decls.filter((d) => yr(d.declared) === y && d.declared.slice(5) <= doy);
  const top = (obj, n) => Object.entries(obj).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => ({ key: k, count: v }));
  const lags12 = nonFM(last12).map(lagDays).filter((x) => x != null);
  const lagsAll = nonFM(decls).map(lagDays).filter((x) => x != null);

  return {
    updated: now.toISOString(),
    totals: {
      all: decls.length, firstYear: decls.length ? yr(decls[decls.length - 1].declared) : null,
      ytd: ytd(year).length, ytdPrior: ytd(year - 1).length, ytdDR: ytd(year).filter((d) => d.type === 'DR').length,
      last12: last12.length, prior12: prior12.length,
      denials12: den12.length, denialsPrior12: denPrior.length, denialsAll: denials.length, firstDenialYear,
      approvalRate12: rate(last12, den12), approvalRatePrior12: rate(prior12, denPrior),
      approvalRateAll: firstDenialYear ? rate(decls.filter((d) => yr(d.declared) >= firstDenialYear), denials) : null,
      medianLag12: median(lags12), medianLagAll: median(lagsAll), lagN12: lags12.length,
    },
    yearly, byAdmin,
    byIncident12: top(countBy(last12, (d) => d.incident), 12),
    byIncidentAll: top(countBy(decls, (d) => d.incident), 12),
    byState12: top(countBy(last12, (d) => d.state), 15),
    byStateAll: top(countBy(decls, (d) => d.state), 15),
    denialsByState: top(countBy(denials, (d) => d.state), 15),
    denialsByStatus: top(countBy(denials, (d) => d.status), 8),
    recent: decls.slice(0, 150).map((d) => ({ ...d, lag: lagDays(d) })),
    recentDenials: denials.slice(0, 150),
  };
}
