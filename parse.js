// MEP Code Finder: PDF text -> numbered sections, and a small keyword search.
// Runs in the browser (window.MEP) and in Node for tests (module.exports).
(function (root) {
  'use strict';

  // ---------- 1. Text lines from one pdf.js page ----------
  // items: textContent.items, vw: page width in PDF units.
  function pageLines(items, vw) {
    const its = items
      .filter(i => i.str && i.str.trim())
      .map(i => ({
        s: i.str,
        x: i.transform[4],
        y: i.transform[5],
        w: i.width || 0,
        h: Math.abs(i.transform[3]) || i.height || 10
      }));
    if (!its.length) return [];
    const mid = vw / 2;
    let left = 0, right = 0, cross = 0;
    for (const i of its) {
      if (i.x + i.w <= mid + 4) left++;
      else if (i.x >= mid - 4) right++;
      else cross++;
    }
    const n = its.length;
    const twoCol = left > n * 0.2 && right > n * 0.2 && cross < n * 0.12;
    const groups = twoCol
      ? [its.filter(i => i.x + i.w / 2 < mid), its.filter(i => i.x + i.w / 2 >= mid)]
      : [its];
    const out = [];
    groups.forEach((g, col) => {
      g.sort((a, b) => b.y - a.y || a.x - b.x);
      const lines = [];
      for (const it of g) {
        const ln = lines[lines.length - 1];
        if (ln && Math.abs(ln.y - it.y) < Math.max(2, Math.min(ln.h, it.h) * 0.45)) ln.items.push(it);
        else lines.push({ y: it.y, h: it.h, items: [it] });
      }
      for (const ln of lines) {
        ln.items.sort((a, b) => a.x - b.x);
        let t = '', end = null;
        for (const it of ln.items) {
          if (end !== null && it.x - end > it.h * 0.15 && !t.endsWith(' ') && !it.s.startsWith(' ')) t += ' ';
          t += it.s;
          end = it.x + it.w;
        }
        const x0 = ln.items[0].x;
        const x1 = Math.max(...ln.items.map(i => i.x + i.w));
        out.push({ t: t.replace(/\s+/g, ' ').trim(), x0, x1, y: ln.y, h: ln.h, col });
      }
    });
    return out;
  }

  // ---------- 2. Section headings ----------
  const RX = {
    icc: /^((?:[A-Z]{1,2})?\d{3,4}(?:\.\d{1,3}){1,6})(?:\s+|(?=[A-Z]))([A-Z(].*)$/,
    nfpa: /^((?:[A-Z]\.)?\d{1,2}(?:\.\d{1,3}){1,7})\*?(?:\s+|(?=[A-Z]))([A-Z(\[].*)$/,
    table: /^(TABLE|Table)\s+([A-Z]{0,2}\d{1,4}(?:\.\d{1,3})*(?:\(\d+\))?)\b\s*(.*)$/
  };

  // Which numbering a document uses: 'icc' (704.1), 'nfpa' (8.6.2.2.1) or 'both'.
  function detectStyle(lines) {
    let a = 0, b = 0;
    for (const l of lines) {
      if (RX.icc.test(l.t)) a++;
      else if (RX.nfpa.test(l.t)) b++;
    }
    if (a > b * 3) return 'icc';
    if (b > a * 3) return 'nfpa';
    return 'both';
  }

  function headingOf(t, style) {
    let m = t.match(RX.table);
    if (m) return { n: 'Table ' + m[2], rest: m[3] };
    if (style !== 'nfpa') { m = t.match(RX.icc); if (m) return { n: m[1], rest: m[2] }; }
    if (style !== 'icc') { m = t.match(RX.nfpa); if (m) return { n: m[1], rest: m[2] }; }
    return null;
  }

  function looksLikeTableRow(t) {
    const nums = t.match(/\d+(?:[.\/]\d+)?/g) || [];
    const words = t.match(/[A-Za-z]{3,}/g) || [];
    return nums.length >= 4 && words.length <= 2;
  }

  function joinLines(arr) {
    let s = '';
    for (const t of arr) {
      if (!s) { s = t; continue; }
      if (/[a-z]-$/.test(s) && /^[a-z]/.test(t)) s = s.slice(0, -1) + t;
      else s += ' ' + t;
    }
    return s;
  }

  // pages: [{p (1-based), lines}] -> sections
  // Each section: {n, t, x, p, pe, segs:[{p,col,x0,x1,yT,yB}]}
  function splitSections(pages, styleOpt) {
    const all = [];
    for (const pg of pages) for (const l of pg.lines) all.push(Object.assign({ p: pg.p }, l));
    const style = styleOpt && styleOpt !== 'auto' ? styleOpt : detectStyle(all);
    const secs = [];
    let cur = null, buf = [];
    const close = () => {
      if (!cur) return;
      cur.x = joinLines(buf).slice(0, 12000);
      secs.push(cur);
    };
    const addSeg = (l) => {
      const s = cur.segs[cur.segs.length - 1];
      if (s && s.p === l.p && s.col === l.col) {
        s.x0 = Math.min(s.x0, l.x0); s.x1 = Math.max(s.x1, l.x1);
        s.yB = Math.min(s.yB, l.y - l.h * 0.3);
      } else {
        cur.segs.push({ p: l.p, col: l.col, x0: l.x0, x1: l.x1, yT: l.y + l.h, yB: l.y - l.h * 0.3 });
      }
      cur.pe = l.p;
    };
    for (const l of all) {
      const hd = !looksLikeTableRow(l.t) && headingOf(l.t, style);
      if (hd) {
        close();
        const rest = hd.rest.trim();
        const dot = rest.search(/\.(\s|$)/);
        const title = (dot > 0 && dot < 140 ? rest.slice(0, dot) : rest.slice(0, 100)).trim();
        cur = { n: hd.n, t: title, x: '', p: l.p, pe: l.p, segs: [] };
        buf = [l.t];
        addSeg(l);
      } else if (cur) {
        if (isRunningHeader(l, all)) continue;
        buf.push(l.t);
        addSeg(l);
      }
    }
    close();
    // Give repeated numbers (same number twice) a suffix so ids stay unique.
    const seen = {};
    secs.forEach((s, i) => {
      s.i = i;
      seen[s.n] = (seen[s.n] || 0) + 1;
      s.k = seen[s.n] > 1 ? s.n + '#' + seen[s.n] : s.n;
    });
    return { style, sections: secs };
  }

  // Page headers and footers: short lines near the top or bottom that repeat on many pages.
  let hfCache = null, hfFor = null;
  function isRunningHeader(l, all) {
    if (hfFor !== all) {
      hfFor = all; hfCache = {};
      const count = {};
      for (const x of all) {
        const key = x.t.replace(/\d+/g, '#');
        count[key] = (count[key] || 0) + 1;
      }
      const pages = new Set(all.map(x => x.p)).size;
      for (const k in count) if (pages >= 2 && count[k] >= Math.max(2, pages * 0.5)) hfCache[k] = 1;
    }
    return !!hfCache[l.t.replace(/\d+/g, '#')];
  }

  // ---------- 3. Search ----------
  const STOP = new Set('a an and are as at be by for from has have how in is it of on or per shall the to what when where which with without this that than then there these those i my me do does should can must be been into any all not no'.split(' '));
  function stem(w) {
    if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
    if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
    if (w.length > 4 && w.endsWith('es') && !w.endsWith('ses')) return w.slice(0, -2);
    if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
    if (w.length > 5 && w.endsWith('ed')) return w.slice(0, -2);
    return w;
  }
  function tokens(s) {
    return (String(s).toLowerCase().match(/[a-z]+|\d+(?:\.\d+)*/g) || [])
      .filter(w => !STOP.has(w))
      .map(w => (/^[a-z]/.test(w) ? stem(w) : w));
  }

  // docs: [{key, text, title, n, code}] -> index object
  function buildIndex(docs) {
    const df = {}, tf = [], len = [];
    let total = 0;
    docs.forEach((d, i) => {
      const tk = tokens(d.n + ' ' + d.title + ' ' + d.title + ' ' + d.text);
      const m = {};
      for (const t of tk) m[t] = (m[t] || 0) + 1;
      tf[i] = m; len[i] = tk.length; total += tk.length;
      for (const t in m) df[t] = (df[t] || 0) + 1;
    });
    return { docs, df, tf, len, avg: total / Math.max(1, docs.length) };
  }

  // terms: [{t: string, w: weight}] ; filter(doc) -> bool
  function search(ix, terms, filter, limit) {
    const N = ix.docs.length, k1 = 1.2, b = 0.75;
    const q = {};
    for (const { t, w } of terms) for (const tk of tokens(t)) q[tk] = Math.max(q[tk] || 0, w);
    const numbers = terms.flatMap(x => String(x.t).match(/\b[A-Z]?\d{1,4}(?:\.\d+)+\b/g) || []);
    const scores = [];
    for (let i = 0; i < N; i++) {
      const d = ix.docs[i];
      if (filter && !filter(d)) continue;
      let s = 0;
      const m = ix.tf[i];
      for (const t in q) {
        const f = m[t];
        if (!f) continue;
        const idf = Math.log(1 + (N - ix.df[t] + 0.5) / (ix.df[t] + 0.5));
        s += q[t] * idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * ix.len[i] / ix.avg));
      }
      if (numbers.includes(d.n) || numbers.includes(d.n.replace(/^Table /, ''))) s += 25;
      if (s > 0) scores.push([s, i]);
    }
    scores.sort((a, b) => b[0] - a[0]);
    return scores.slice(0, limit || 25).map(([s, i]) => ({ score: s, doc: ix.docs[i] }));
  }

  // Section numbers this text points to (e.g. "Section 704.2", "Table 704.1", "in 8.6.2.2.2").
  function references(text, style) {
    const out = new Set();
    const rx = /\b(Sections?|Tables?)\s+((?:[A-Z]{1,2})?\d{1,4}(?:\.\d{1,3})+)/g;
    let m;
    while ((m = rx.exec(text))) out.add((/^T/.test(m[1]) ? 'Table ' : '') + m[2]);
    if (style !== 'icc') {
      const rx2 = /\b(\d{1,2}(?:\.\d{1,3}){2,7})\b/g;
      while ((m = rx2.exec(text))) out.add(m[1]);
    }
    return [...out];
  }

  const api = { pageLines, splitSections, detectStyle, tokens, buildIndex, search, references };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MEP = api;
})(typeof self !== 'undefined' ? self : this);
