/* Small dependency-free SVG charts for the State of Disaster dashboard.
   SodChart.draw(host, spec, width, height, scale) -> draws bar (grouped / stacked / horizontal) or line charts.
   spec: { type:'bar'|'line', labels:[], series:[{name,data:[],color}], stacked, horizontal, unit, max } */
window.SodChart = (() => {
  const NS = 'http://www.w3.org/2000/svg';
  const s = (tag, attrs = {}, text) => { const n = document.createElementNS(NS, tag); for (const k in attrs) if (attrs[k] != null) n.setAttribute(k, attrs[k]); if (text != null) n.textContent = text; return n; };
  const fmt = (v) => (v == null || isNaN(v) ? '—' : Math.abs(v) >= 10000 ? Number(v).toLocaleString('en-US', { maximumFractionDigits: 0 }) : Number(v).toLocaleString('en-US', { maximumFractionDigits: 1 }));
  function ticks(min, max, count = 5) {
    if (max === min) max = min + 1;
    const raw = (max - min) / count, mag = 10 ** Math.floor(Math.log10(raw)), n = raw / mag;
    const step = (n >= 5 ? 10 : n >= 2 ? 5 : n >= 1 ? 2 : 1) * mag;
    const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step, out = [];
    for (let v = lo; v <= hi + step / 2; v += step) out.push(+v.toFixed(10));
    return out;
  }
  const short = (t, n) => { t = String(t); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

  function draw(host, spec, W, H, k = 1) {
    const C = spec.colors, { labels, series, unit = '' } = spec, n = labels.length, horiz = !!spec.horizontal, line = spec.type === 'line';
    const fs = 11.5 * k, font = 'Inter, Helvetica, Arial, sans-serif';
    const svg = s('svg', { xmlns: NS, width: W, height: H, viewBox: `0 0 ${W} ${H}`, 'font-family': font, 'font-size': fs });
    const all = series.flatMap((x) => x.data).filter((v) => v != null && !isNaN(v));
    const totals = spec.stacked ? labels.map((_, i) => series.reduce((a, x) => a + (+x.data[i] || 0), 0)) : all;
    let lo = line && all.length ? Math.min(...all) : 0, hi = all.length ? Math.max(...totals, 0) : 1;
    if (line) { const pad = (hi - lo) * 0.12 || 1; lo = lo >= 0 ? Math.max(0, lo - pad) : lo - pad; hi += pad; }
    const tk = ticks(lo, hi, horiz ? Math.max(2, Math.floor(W / (90 * k))) : 5); lo = tk[0]; hi = tk[tk.length - 1];
    if (spec.max != null && hi > spec.max && Math.max(...all, 0) <= spec.max) hi = spec.max;
    const tkv = tk.filter((v) => v <= hi + 1e-9);
    const longest = Math.max(...labels.map((l) => String(l).length), 1);
    const m = horiz ? { l: Math.max(Math.min(longest, 26) * 6.6 * k + 12, 36 * k), r: 46 * k, t: 6, b: 22 * k } : { l: (fmt(hi).length + unit.length) * 6.6 * k + 12, r: 10 * k, t: 10 * k, b: 24 * k };
    const pw = Math.max(10, W - m.l - m.r), ph = Math.max(10, H - m.t - m.b);
    const g = s('g', { transform: `translate(${m.l},${m.t})` }); svg.append(g);
    const V = (v) => (horiz ? ((v - lo) / (hi - lo)) * pw : ph - ((v - lo) / (hi - lo)) * ph);
    const band = (horiz ? ph : pw) / n;
    // grid + value axis
    for (const v of tkv) {
      const p = V(v);
      g.append(horiz ? s('line', { x1: p, x2: p, y1: 0, y2: ph, stroke: C.line }) : s('line', { x1: 0, x2: pw, y1: p, y2: p, stroke: C.line }));
      g.append(horiz ? s('text', { x: p, y: ph + 15 * k, 'text-anchor': 'middle', fill: C.soft }, fmt(v) + unit) : s('text', { x: -8, y: p + fs * 0.35, 'text-anchor': 'end', fill: C.soft }, fmt(v) + unit));
    }
    // category axis
    if (horiz) labels.forEach((l, i) => g.append(s('text', { x: -8, y: i * band + band / 2 + fs * 0.35, 'text-anchor': 'end', fill: C.text }, short(l, 26))));
    else {
      const every = Math.max(1, Math.ceil((longest * 6.8 * k + 10) / band));
      labels.forEach((l, i) => { if ((n - 1 - i) % every === 0) g.append(s('text', { x: i * band + band / 2, y: ph + 16 * k, 'text-anchor': 'middle', fill: C.soft }, l)); });
      g.append(s('line', { x1: 0, x2: pw, y1: V(Math.max(lo, 0)), y2: V(Math.max(lo, 0)), stroke: C.soft, 'stroke-opacity': 0.5 }));
    }
    const color = (i) => series[i].color || C.series[i % C.series.length];
    if (line) {
      series.forEach((x, si) => {
        const pts = x.data.map((v, i) => (v == null || isNaN(v) ? null : [i * band + band / 2, V(v)])).filter(Boolean);
        if (pts.length) g.append(s('path', { d: `M${pts.map((p) => p.map((q) => q.toFixed(1)).join(',')).join('L')}`, fill: 'none', stroke: color(si), 'stroke-width': 2.2 * k, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
        if (n <= 45) pts.forEach((p) => g.append(s('circle', { cx: p[0], cy: p[1], r: 3.2 * k, fill: color(si), stroke: C.surface, 'stroke-width': 1.5 * k })));
      });
      if (series.length === 1) { // label the latest point
        const d = series[0].data; let i = d.length - 1; while (i >= 0 && d[i] == null) i--;
        if (i >= 0) g.append(s('text', { x: Math.min(i * band + band / 2, pw - 4), y: V(d[i]) - 9 * k, 'text-anchor': 'end', fill: C.text, 'font-weight': 700 }, fmt(d[i]) + unit));
      }
    } else if (horiz) {
      const bh = Math.min(band * 0.68, 26 * k), x0 = V(0);
      labels.forEach((_, i) => {
        const v = +series[0].data[i] || 0, w = Math.max(V(v) - x0, 1), y = i * band + (band - bh) / 2, r = Math.min(4 * k, w, bh / 2);
        g.append(s('path', { d: `M${x0},${y}H${x0 + w - r}Q${x0 + w},${y} ${x0 + w},${y + r}V${y + bh - r}Q${x0 + w},${y + bh} ${x0 + w - r},${y + bh}H${x0}Z`, fill: color(0) }));
        g.append(s('text', { x: x0 + w + 6, y: y + bh / 2 + fs * 0.35, fill: C.text, 'font-weight': 700 }, fmt(v) + unit));
      });
    } else {
      const groups = spec.stacked ? 1 : series.length, inner = band * (n > 40 ? 0.86 : 0.7), bw = Math.min(inner / groups, 34 * k), off = (band - bw * groups) / 2, base = V(0);
      labels.forEach((_, i) => {
        let acc = 0;
        series.forEach((x, si) => {
          const v = +x.data[i] || 0; if (!v) return;
          const y = V(acc + v), h = Math.max((spec.stacked ? V(acc) : base) - y, 0.5), xx = i * band + off + (spec.stacked ? 0 : si * bw), w = Math.max(bw - (spec.stacked || groups === 1 ? 0 : 1.5), 1);
          const top = !spec.stacked || si === series.length - 1 || series.slice(si + 1).every((z) => !(+z.data[i])), r = top ? Math.min(4 * k, w / 2, h) : 0;
          g.append(s('path', { d: `M${xx},${y + h}V${y + r}Q${xx},${y} ${xx + r},${y}H${xx + w - r}Q${xx + w},${y} ${xx + w},${y + r}V${y + h}Z`, fill: color(si), stroke: spec.stacked ? C.surface : null, 'stroke-width': spec.stacked ? Math.min(1, bw / 8) : null }));
          if (spec.stacked) acc += v;
        });
      });
    }
    host.replaceChildren(svg);
    return { m, pw, ph, band, n, horiz };
  }

  /** Interactive chart in a box: legend, hover tooltip, redraws on resize. Returns { svg(), legend } */
  function mount(box, spec) {
    box.style.position = 'relative';
    const legend = document.createElement('div'); legend.className = 'legend';
    if (spec.series.length > 1) spec.series.forEach((x, i) => { const e = document.createElement('span'); const sw = document.createElement('i'); sw.style.background = x.color || spec.colors.series[i]; e.append(sw, x.name); legend.append(e); });
    const host = document.createElement('div'); host.className = 'plot';
    const tip = document.createElement('div'); tip.className = 'tip'; tip.hidden = true;
    const hl = document.createElement('div'); hl.className = 'hl'; hl.hidden = true;
    box.replaceChildren(legend, host, hl, tip);
    let geo;
    const paint = () => { const w = host.clientWidth, h = host.clientHeight; if (w > 40 && h > 40) geo = draw(host, spec, w, h); };
    paint();
    if (window.ResizeObserver) new ResizeObserver(paint).observe(host);
    const move = (ev) => {
      if (!geo) return; const r = host.getBoundingClientRect(), pt = ev.touches ? ev.touches[0] : ev;
      const pos = geo.horiz ? pt.clientY - r.top - geo.m.t : pt.clientX - r.left - geo.m.l, i = Math.floor(pos / geo.band);
      if (i < 0 || i >= geo.n) { tip.hidden = hl.hidden = true; return; }
      tip.replaceChildren(); const b = document.createElement('b'); b.textContent = spec.labels[i]; tip.append(b);
      spec.series.forEach((x, si) => { const row = document.createElement('div'); const sw = document.createElement('i'); sw.style.background = x.color || spec.colors.series[si]; row.append(sw, `${x.name}: ${fmt(x.data[i])}${x.data[i] == null ? '' : spec.unit || ''}`); tip.append(row); });
      tip.hidden = hl.hidden = false;
      const top = host.offsetTop;
      if (geo.horiz) Object.assign(hl.style, { left: `${geo.m.l}px`, width: `${geo.pw}px`, top: `${top + geo.m.t + i * geo.band}px`, height: `${geo.band}px` });
      else Object.assign(hl.style, { left: `${geo.m.l + i * geo.band}px`, width: `${Math.max(geo.band, 2)}px`, top: `${top + geo.m.t}px`, height: `${geo.ph}px` });
      const x = pt.clientX - r.left, tw = tip.offsetWidth;
      tip.style.left = `${Math.max(4, Math.min(x + 14, r.width - tw - 4))}px`;
      tip.style.top = `${Math.max(0, top + (pt.clientY - r.top) - tip.offsetHeight - 10)}px`;
    };
    const leave = () => { tip.hidden = hl.hidden = true; };
    host.addEventListener('mousemove', move); host.addEventListener('mouseleave', leave);
    host.addEventListener('touchstart', move, { passive: true }); host.addEventListener('touchmove', move, { passive: true });
    return { spec };
  }

  /** Renders the chart to a PNG-ready image at the given size. Resolves to an HTMLImageElement. */
  function toImage(spec, W, H, k = 2) {
    const tmp = document.createElement('div'); draw(tmp, spec, W, H, k);
    const xml = new XMLSerializer().serializeToString(tmp.firstChild);
    return new Promise((res, rej) => { const img = new Image(); img.onload = () => res(img); img.onerror = rej; img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`; });
  }
  return { draw, mount, toImage, fmt };
})();
