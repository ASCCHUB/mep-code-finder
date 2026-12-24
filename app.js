// MEP Code Finder app. Code text is never bundled: everything comes from PDFs the user uploads.
{
'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = u => (/^https:\/\//i.test(String(u || '')) ? String(u) : '');

const ICC = 'https://support.iccsafe.org/ht_kb/codes-faq/where-can-i-view-the-codes-for-free/';
const NFPA = 'https://www.nfpa.org/for-professionals/codes-and-standards/list-of-codes-and-standards/free-access';
const SBC = 'https://sbc.gov.sa/En/BC/Pages/BuildingCode/live_browsinghome.aspx';
const CATALOG = [
  { id: 'IPC', full: 'International Plumbing Code', d: ['Plumbing'], style: 'icc', v: ICC },
  { id: 'IMC', full: 'International Mechanical Code', d: ['Mechanical'], style: 'icc', v: ICC },
  { id: 'IFGC', full: 'International Fuel Gas Code', d: ['Mechanical', 'Plumbing'], style: 'icc', v: ICC },
  { id: 'IECC', full: 'International Energy Conservation Code', d: ['Mechanical', 'Electrical'], style: 'icc', v: ICC },
  { id: 'NFPA 13', full: 'Installation of Sprinkler Systems', d: ['Fire'], style: 'nfpa', v: NFPA },
  { id: 'NFPA 14', full: 'Standpipe and Hose Systems', d: ['Fire'], style: 'nfpa', v: NFPA },
  { id: 'NFPA 20', full: 'Stationary Fire Pumps', d: ['Fire'], style: 'nfpa', v: NFPA },
  { id: 'NFPA 72', full: 'National Fire Alarm and Signaling Code', d: ['Fire', 'Electrical'], style: 'nfpa', v: NFPA },
  { id: 'NFPA 101', full: 'Life Safety Code', d: ['Fire'], style: 'nfpa', v: NFPA },
  { id: 'NEC', full: 'National Electrical Code (NFPA 70)', d: ['Electrical'], style: 'icc', v: NFPA },
  { id: 'SBC 501', full: 'Saudi Mechanical Code', d: ['Mechanical'], style: 'icc', v: 'https://www.sbc.gov.sa/En/BuildingCode/Pages/SBC_501E.aspx' },
  { id: 'SBC 701', full: 'Saudi Sanitary Code (Plumbing)', d: ['Plumbing'], style: 'icc', v: 'https://www.sbc.gov.sa/En/BuildingCode/Pages/SBC_701E.aspx' },
  { id: 'SBC 702', full: 'Saudi Private Sewage Code', d: ['Plumbing'], style: 'icc', v: SBC },
  { id: 'SBC 801', full: 'Saudi Fire Code', d: ['Fire'], style: 'icc', v: 'https://www.sbc.gov.sa/En/BuildingCode/Pages/SBC_801E.aspx' },
  { id: 'SBC 401', full: 'Saudi Electrical Code', d: ['Electrical'], style: 'auto', v: SBC },
  { id: 'OTHER', full: 'Another code or standard', d: [], style: 'auto', v: '' }
];
const cat = id => CATALOG.find(c => c.id === id);
const SUPPORTED = CATALOG.filter(c => c.id !== 'OTHER').map(c => c.id).join(', ');
const EXAMPLES = ['minimum slope for a 4 inch drain pipe', 'sprinkler spacing for light hazard', 'cleanout spacing on a building drain', 'fire pump room requirements', 'GFCI protection in kitchens'];

const S = { db: null, assets: null, uid: null, sample: null, downloads: null, cloud: false,
  codes: [], idx: {}, search: null, saved: [], pdfs: new Map(), last: null, view: 'ask' };

// ---------- small helpers ----------
let toastT;
function toast(msg) {
  let el = $('.toast');
  if (!el) { el = document.createElement('div'); el.className = 'toast'; el.setAttribute('role', 'status'); document.body.append(el); }
  el.textContent = msg; el.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { el.hidden = true; }, 3200);
}
function withTimeout(p, ms) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej({ code: 'timeout', message: 'Timed out' }), ms))]);
}
function codeLabel(m) { return m ? (m.name + (m.edition ? ' ' + m.edition : '')) : ''; }
function secRef(m, s) {
  if (!m || !s) return '';
  const isTable = /^Table /.test(s.n);
  return codeLabel(m) + ', ' + (isTable ? s.n : 'Section ' + s.n);
}
function disciplinesOf(m) { return m.d && m.d.length ? m.d : (cat(m.code)?.d || []); }
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); toast('Copied: ' + t.slice(0, 80)); }
  catch (e) { dialog('<h3>Copy this</h3><textarea rows="4" readonly>' + esc(t) + '</textarea>', [['Close', '']]); }
}
function dialog(html, buttons) {
  const d = $('#dlg'), f = $('#dlgForm');
  f.innerHTML = html + '<div class="row" style="margin-top:16px;justify-content:flex-end">' +
    buttons.map(([label, val, cls]) => `<button value="${esc(val)}" class="${cls || ''}">${esc(label)}</button>`).join('') + '</div>';
  return new Promise(res => {
    d.onclose = () => res(d.returnValue);
    d.returnValue = '';
    try { d.showModal(); } catch (e) { d.setAttribute('open', ''); }
    const first = f.querySelector('input,select,textarea'); if (first) first.focus();
  });
}

// ---------- local storage on this device (IndexedDB) ----------
const IDB = (() => {
  let p;
  const open = () => p || (p = new Promise((res, rej) => {
    let r;
    try { r = indexedDB.open('mep-code-finder', 1); } catch (e) { rej(e); return; }
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  const tx = (mode, fn) => open().then(d => new Promise((res, rej) => {
    const t = d.transaction('kv', mode); const rq = fn(t.objectStore('kv'));
    t.oncomplete = () => res(rq ? rq.result : undefined); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  }));
  return {
    get: k => tx('readonly', s => s.get(k)).catch(() => undefined),
    set: (k, v) => tx('readwrite', s => s.put(v, k)).then(() => true).catch(() => false),
    del: k => tx('readwrite', s => s.delete(k)).then(() => true).catch(() => false)
  };
})();

// ---------- account storage (private to the signed-in user) ----------
const col = name => S.db.collection('data/users/' + S.uid).doc(name + 'lib').collection('items');

function mergeById(a, b) {
  const m = new Map();
  for (const x of b || []) m.set(x.id, x);
  for (const x of a || []) m.set(x.id, x);
  return [...m.values()];
}
async function loadCodes() {
  const local = (await IDB.get('codes')) || [];
  let cloud = null;
  if (S.cloud) {
    try {
      const snap = await withTimeout(col('code').get(), 10000);
      cloud = snap.docs.map(d => Object.assign({ id: d.id }, d.data()));
    } catch (e) { cloud = null; }
  }
  const list = cloud ? mergeById(cloud, local) : local;
  list.sort((a, b) => (a.name + a.edition).localeCompare(b.name + b.edition));
  S.codes = list;
  await IDB.set('codes', list);
}
async function putCodeMeta(meta) {
  S.codes = S.codes.filter(c => c.id !== meta.id).concat(meta);
  await IDB.set('codes', S.codes);
  if (S.cloud) { try { await col('code').doc(meta.id).set(meta); } catch (e) { toast('Saved on this device only: your account storage did not answer.'); } }
}
async function loadSaved() {
  const local = (await IDB.get('saved')) || [];
  let cloud = null;
  if (S.cloud) {
    try {
      const snap = await withTimeout(col('saved').get(), 10000);
      cloud = snap.docs.map(d => Object.assign({ id: d.id }, d.data()));
    } catch (e) { cloud = null; }
  }
  const list = cloud ? mergeById(cloud, local) : local;
  S.saved = list.sort((a, b) => (b.at || 0) - (a.at || 0));
  await IDB.set('saved', S.saved);
}
async function putSaved(item) {
  S.saved = [item].concat(S.saved.filter(x => x.id !== item.id));
  await IDB.set('saved', S.saved);
  if (S.cloud) { try { await col('saved').doc(item.id).set(item); } catch (e) { toast('Saved on this device only.'); } }
}
async function delSaved(id) {
  S.saved = S.saved.filter(x => x.id !== id);
  await IDB.set('saved', S.saved);
  if (S.cloud) { try { await col('saved').doc(id).delete(); } catch (e) { /* kept locally deleted */ } }
}

async function fetchBlob(id, kind) {
  const r = await fetch('/_blob/' + encodeURIComponent(id));
  if (!r.ok) throw new Error('Could not load the stored ' + kind);
  return kind === 'index' ? r.json() : r.arrayBuffer();
}
async function getIndex(meta) {
  if (S.idx[meta.id]) return S.idx[meta.id];
  let ix = await IDB.get('idx:' + meta.id);
  if (!ix && meta.idxAsset) { try { ix = await fetchBlob(meta.idxAsset, 'index'); await IDB.set('idx:' + meta.id, ix); } catch (e) { ix = null; } }
  if (ix) S.idx[meta.id] = ix;
  return ix;
}
async function getPdfBytes(meta) {
  let buf = await IDB.get('pdf:' + meta.id);
  if (!buf && meta.pdfAsset) { try { buf = await fetchBlob(meta.pdfAsset, 'PDF'); await IDB.set('pdf:' + meta.id, buf); } catch (e) { buf = null; } }
  return buf;
}
async function getPdf(meta) {
  if (S.pdfs.has(meta.id)) return S.pdfs.get(meta.id);
  const p = (async () => {
    const buf = await getPdfBytes(meta);
    if (!buf) throw new Error('nopdf');
    return pdfjsLib.getDocument({ data: new Uint8Array(buf.slice(0)) }).promise;
  })();
  S.pdfs.set(meta.id, p);
  p.catch(() => S.pdfs.delete(meta.id));
  return p;
}

// ---------- search index over every uploaded code ----------
async function rebuildSearch() {
  const docs = [];
  for (const m of S.codes) {
    const ix = await getIndex(m);
    if (!ix) continue;
    for (const s of ix.sections) docs.push({ key: m.id + '|' + s.k, n: s.n, title: s.t, text: s.x, codeId: m.id, sec: s });
  }
  S.search = MEP.buildIndex(docs);
  S.byKey = new Map(docs.map(d => [d.key, d]));
}
const metaOf = id => S.codes.find(c => c.id === id);

// ---------- upload and index a PDF ----------
async function indexPdf(buf, onProg, style) {
  if (!window.pdfjsLib) throw new Error('The PDF reader did not load. Connect to the internet once and reload the app.');
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(buf.slice(0)) }).promise;
  const pages = [];
  let chars = 0;
  for (let p = 1; p <= pdf.numPages; p++) {
    const pg = await pdf.getPage(p);
    const vp = pg.getViewport({ scale: 1 });
    const tc = await pg.getTextContent();
    const lines = MEP.pageLines(tc.items, vp.width);
    for (const l of lines) chars += l.t.length;
    pages.push({ p, lines });
    pg.cleanup();
    onProg(p, pdf.numPages);
  }
  const r = MEP.splitSections(pages, style);
  pdf.destroy();
  return { style: r.style, pages: pages.length, chars, sections: r.sections.map(s => ({ k: s.k, n: s.n, t: s.t, x: s.x, p: s.p, pe: s.pe, segs: s.segs.map(g => ({ p: g.p, x0: +g.x0.toFixed(1), x1: +g.x1.toFixed(1), yT: +g.yT.toFixed(1), yB: +g.yB.toFixed(1) })) })) };
}

async function addCode({ buf, fileName, code, name, edition, disc, style, viewer }) {
  const prog = $('#upProg'), bar = prog.querySelector('i'), msg = $('#upMsg');
  prog.hidden = false; bar.style.width = '0';
  msg.textContent = 'Opening ' + fileName + '…';
  const res = await indexPdf(buf, (p, n) => { bar.style.width = (100 * p / n) + '%'; msg.textContent = 'Reading page ' + p + ' of ' + n + '…'; }, style);
  const id = (code + '-' + (edition || 'x')).replace(/[^A-Za-z0-9]+/g, '-') + '-' + Math.random().toString(36).slice(2, 7);
  const meta = { id, code, name, edition, d: disc, viewer, fileName, pages: res.pages, sections: res.sections.length, style: res.style, at: Date.now(), bytes: buf.byteLength };
  const idx = { v: 1, style: res.style, sections: res.sections };
  msg.textContent = 'Saving…';
  await IDB.set('pdf:' + id, buf);
  await IDB.set('idx:' + id, idx);
  if (S.assets) {
    try {
      const ia = await S.assets.upload(new Blob([JSON.stringify(idx)], { type: 'application/json' }));
      meta.idxAsset = ia.id;
      if (buf.byteLength <= 32 * 1024 * 1024) {
        const pa = await S.assets.upload(new Blob([buf], { type: 'application/pdf' }));
        meta.pdfAsset = pa.id;
      } else meta.deviceOnly = true;
    } catch (e) { meta.deviceOnly = true; }
  } else meta.deviceOnly = true;
  S.idx[id] = idx;
  await putCodeMeta(meta);
  await rebuildSearch();
  prog.hidden = true;
  const scanned = res.sections.length < 5 && res.chars < res.pages * 200;
  msg.textContent = '';
  renderLib(); fillCodeFilter();
  if (scanned) {
    dialog(`<h3>Very little text found</h3><p>${esc(name)} has ${res.pages} pages but almost no text the app can read, so it may be a scanned PDF. Run it through OCR (for example Adobe Acrobat's "Recognize text") and upload it again.</p>`, [['OK', '', 'pri']]);
  } else if (res.sections.length < 20 && res.pages > 20) {
    dialog(`<h3>Only ${res.sections.length} sections found</h3><p>The section numbers in ${esc(name)} may use a different style. Delete it and upload again with the other "Section numbering" choice.</p>`, [['OK', '', 'pri']]);
  } else {
    toast(`${codeLabel(meta)}: ${res.sections.length} sections indexed from ${res.pages} pages.`);
  }
  return meta;
}

async function removeCode(id) {
  const m = metaOf(id); if (!m) return;
  const ok = await dialog(`<h3>Delete ${esc(codeLabel(m))}?</h3><p>This removes the PDF and its index from the app. Saved references stay, but their page pictures will no longer show.</p>`, [['Cancel', ''], ['Delete', 'yes', 'pri']]);
  if (ok !== 'yes') return;
  await IDB.del('pdf:' + id); await IDB.del('idx:' + id);
  if (S.assets) {
    for (const a of [m.pdfAsset, m.idxAsset]) if (a) { try { await S.assets.delete(a); } catch (e) { /* already gone */ } }
  }
  if (S.cloud) { try { await col('code').doc(id).delete(); } catch (e) { /* ignore */ } }
  delete S.idx[id]; S.pdfs.delete(id);
  S.codes = S.codes.filter(c => c.id !== id);
  await IDB.set('codes', S.codes);
  await rebuildSearch();
  renderLib(); fillCodeFilter();
}

// ---------- asking ----------
function localSuggest(q) {
  const t = q.toLowerCase();
  const rules = [
    [/sprinkler|hazard|deflector/, 'NFPA 13'], [/standpipe|hose (valve|connection)/, 'NFPA 14'], [/fire pump|jockey|pump room/, 'NFPA 20'],
    [/alarm|detector|notification|smoke det|strobe/, 'NFPA 72'], [/egress|exit|occupant load|travel distance/, 'NFPA 101'],
    [/gfci|afci|breaker|conductor|ground|panel|receptacle|wiring|ampacity|voltage/, 'NEC or SBC 401'],
    [/duct|ventilation|exhaust|hvac|air handl|damper|refrigerant/, 'IMC or SBC 501'], [/gas|lpg|propane|fuel/, 'IFGC'],
    [/insulation|efficiency|energy|u-factor|seer/, 'IECC'], [/septic|private sewage|leach/, 'SBC 702'],
    [/drain|vent|trap|fixture|water heater|pipe|slope|cleanout|sewer|plumb|water supply|backflow/, 'IPC or SBC 701']
  ];
  for (const [rx, c] of rules) if (rx.test(t)) return c;
  return '';
}

function stripUnknownNumbers(text, cands) {
  const known = cands.map(c => c.doc.n + ' ' + c.doc.text).join(' ');
  return String(text || '').replace(/\b[A-Z]?\d{1,4}(?:\.\d+){1,7}\b/g, m => (known.includes(m) ? m : '[?]'));
}

async function ask(q) {
  q = q.trim();
  if (!q) return;
  const st = $('#askStatus'), out = $('#results'), ans = $('#answer'), empty = $('#empty');
  ans.innerHTML = ''; out.innerHTML = ''; empty.hidden = true; $('#kbox').innerHTML = '';
  S.last = null;
  if (S.localReady) await S.localReady;
  if (!S.codes.length) {
    $('#go').disabled = true;
    try { await knowledge(q); } finally { $('#go').disabled = false; }
    return;
  }
  $('#go').disabled = true;
  st.hidden = false;
  if (!S.search) { setStatus('Loading your codes…'); await rebuildSearch(); }
  const fCode = $('#fCode').value, fDisc = $('#fDisc').value;
  const filter = d => {
    if (fCode && d.codeId !== fCode) return false;
    if (fDisc) { const m = metaOf(d.codeId); if (!disciplinesOf(m).includes(fDisc)) return false; }
    return true;
  };
  let terms = [{ t: q, w: 1 }], likely = [];
  try {
    if (S.sample) {
      setStatus('Reading your question…');
      try {
        const ex = await withTimeout(S.sample.json(
          `Turn this MEP building-code question into search words, worded the way code books word them.\nQuestion: ${JSON.stringify(q)}\nReply with JSON only: {"terms": [8 to 12 short words or phrases that would appear in the code text, including synonyms and units], "codes": [the codes from this list most likely to cover it: ${SUPPORTED}]}`,
          { modelTier: 'quick' }), 30000);
        if (ex && Array.isArray(ex.terms)) terms = terms.concat(ex.terms.slice(0, 14).map(t => ({ t: String(t), w: 0.6 })));
        if (ex && Array.isArray(ex.codes)) likely = ex.codes.map(String).slice(0, 4);
      } catch (e) { if (e && (e.code === 'auth' || e.code === 'network')) toast(aiError(e)); }
    }
    setStatus('Searching your codes…');
    let hits = MEP.search(S.search, terms, filter, 40);
    if (likely.length) {
      for (const h of hits) { const m = metaOf(h.doc.codeId); if (likely.some(l => l.toUpperCase() === (m.code || '').toUpperCase() || l.toUpperCase() === (m.name || '').toUpperCase())) h.score *= 1.3; }
      hits.sort((a, b) => b.score - a.score);
    }
    hits = hits.slice(0, 18);
    let A = null;
    if (hits.length && S.sample) {
      setStatus('Checking which section answers it…');
      const cands = hits.map((h, i) => {
        const m = metaOf(h.doc.codeId);
        return `[C${i + 1}] ${codeLabel(m)} · ${h.doc.n} · page ${h.doc.sec.p}\n${h.doc.text.slice(0, 1500)}`;
      }).join('\n\n');
      const uploaded = S.codes.map(m => codeLabel(m) + ' (' + disciplinesOf(m).join('/') + ')').join(', ');
      try {
        A = await withTimeout(S.sample.json(
`You help an MEP engineer in Saudi Arabia find the code section that answers a question.
Rules:
- Cite ONLY candidates below, by id (C1, C2, ...). Never write a section number, table number or code wording that is not in the candidates.
- If no candidate actually answers the question, set "covered" to false.
- Write the summary in your own plain words. Do not copy sentences from the code text. Keep numbers and units exactly as the candidate text gives them.

Question: ${JSON.stringify(q)}
Codes the engineer uploaded: ${uploaded}
Codes the app supports: ${SUPPORTED}

CANDIDATES (text extracted from the engineer's own PDFs):
${cands}

Reply with JSON only:
{"covered": true or false,
 "best": [1 to 3 candidate ids, best first],
 "summary": "2 to 4 plain sentences on what the best section requires",
 "numbers": [{"label": "short label", "value": "number with unit"}],
 "related": [other candidate ids worth checking: exceptions, tables, referenced sections],
 "check": "one sentence on exceptions or conditions to check, or empty",
 "suggest": {"code": "if covered is false, the code from the supported list that probably covers it, else empty", "why": "one sentence, no section numbers"}}`,
          { modelTier: 'default' }), 90000);
      } catch (e) {
        A = null;
        if (e && e.code !== 'auth' && e.code !== 'network') toast(aiError(e));
      }
    }
    st.hidden = true;
    const covered = renderAnswer(q, hits, A, likely);
    if (!covered) await knowledge(q);
    else if (S.sample) {
      $('#kbox').innerHTML = '<button id="alsoK" class="small">Also get Claude\'s general answer</button>';
      $('#alsoK').onclick = () => knowledge(q);
    }
  } finally {
    $('#go').disabled = false;
  }
}


function setStatus(t) {
  const st = $('#askStatus');
  st.hidden = false;
  st.innerHTML = '<span class="spin" aria-hidden="true"></span><span></span>';
  st.lastChild.textContent = t;
}
function edPrefs() { try { return localStorage.getItem('mep.editions') || ''; } catch (e) { return ''; } }
const norm = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^NFPA70$/, 'NEC');
function catFor(code) { const n = norm(code); return CATALOG.find(c => norm(c.id) === n) || null; }
function uploadedFor(code) { const n = norm(code); return S.codes.filter(m => norm(m.code) === n || norm(m.name) === n); }
function parseJsonText(t) {
  const a = String(t || '').indexOf('{'), b = String(t || '').lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { return null; }
}
const cleanSec = x => String(x || '').replace(/^(section|sec\.?|§)\s*/i, '').trim().slice(0, 40);

async function knowledge(q) {
  const box = $('#kbox');
  if (!S.sample && getSettings().key) {
    box.innerHTML = `<div class="card warn"><b>Claude can't be reached right now.</b><p class="muted" style="margin:6px 0 0">Check your internet connection and try again. Verified search of your own code PDFs still works offline.</p></div>`;
    return;
  }
  if (!S.sample) {
    box.innerHTML = `<div class="card warn"><b>Add your Claude API key to get Claude's answers.</b><p class="muted" style="margin:6px 0 0">Go to <a href="#settings">Settings</a> and paste your key. Verified search of your own code PDFs under <a href="#codes">My codes</a> works without a key.</p></div>`;
    return;
  }
  setStatus('Asking Claude and checking sources…');
  let web = false;
  try { const lim = S.sample.limits ? await S.sample.limits() : null; web = !!(lim && lim.webSearch); } catch (e) { web = false; }
  const prompt = `You answer building-code questions for an MEP engineer in Saudi Arabia. Accuracy matters more than anything: a wrong section number could mislead a design.
Question: ${JSON.stringify(q)}
Editions the engineer works to: ${edPrefs() || 'Saudi Building Code 2018 for SBC; otherwise say which edition you mean'}.
Codes in scope: ${SUPPORTED}.
Rules:
- Give the code, edition and section (or table) number that answers it. If the Saudi Building Code has its own equivalent (for example SBC 701 for IPC), give that too, as a second answer.
- ${web ? 'Search the web to confirm the section number and edition from reliable sources (code publishers, government sites, well-known code references). ' : ''}If you are not sure of a section number, say so with confidence "low" and leave "section" empty rather than guessing.
- Never quote code text word for word. Summarize in your own plain words. Give numbers with units.
Reply with JSON only, no other text:
{"answers":[{"code":"e.g. IPC","edition":"e.g. 2021","section":"e.g. 704.1 or Table 704.1","title":"section title","summary":"2 to 4 plain sentences on what it requires","numbers":[{"label":"short label","value":"number with unit"}],"related":[{"section":"","title":"","why":"exception, table or linked rule"}],"confidence":"high|medium|low","check":"one sentence on exceptions, amendments or edition differences to check"}],
 "note":"one sentence if the answer depends on something the question doesn't say, else empty"}`;
  let r = null, data = null;
  try {
    r = await withTimeout(S.sample(prompt, { modelTier: 'complex', webSearch: web }), 180000);
    data = parseJsonText(r.text);
  } catch (e) {
    $('#askStatus').hidden = true;
    box.innerHTML = `<div class="card warn"><b>Claude couldn't answer.</b><p class="muted" style="margin:6px 0 0">${esc(aiError(e))}</p></div>`;
    return;
  }
  $('#askStatus').hidden = true;
  const answers = (data && Array.isArray(data.answers) ? data.answers : []).slice(0, 3).map(a => ({
    code: String(a.code || '').slice(0, 30), edition: String(a.edition || '').slice(0, 20), section: cleanSec(a.section),
    title: String(a.title || '').slice(0, 160), summary: String(a.summary || ''), check: String(a.check || ''),
    confidence: /^(high|medium|low)$/i.test(a.confidence) ? a.confidence.toLowerCase() : 'low',
    numbers: (Array.isArray(a.numbers) ? a.numbers : []).slice(0, 8).map(n => ({ label: String(n.label || ''), value: String(n.value || '') })),
    related: (Array.isArray(a.related) ? a.related : []).slice(0, 5).map(x => ({ section: cleanSec(x.section), title: String(x.title || ''), why: String(x.why || '') })).filter(x => x.section)
  })).filter(a => a.code && a.summary);
  const sources = (r.sources || []).filter(x => safeUrl(x.url)).slice(0, 5);
  if (!answers.length) {
    box.innerHTML = `<div class="card warn"><b>Claude couldn't give a dependable answer to this.</b><p class="muted" style="margin:6px 0 0">Try naming the code or adding detail, or upload the code under <a href="#codes">My codes</a>.</p></div>`;
    return;
  }
  S.kAnswers = answers.map(a => Object.assign(a, { q }));
  box.innerHTML = answers.map((a, i) => kCardHtml(a, i)).join('') +
    (data && data.note ? `<p class="small muted">${esc(data.note)}</p>` : '') +
    (sources.length ? `<div class="card"><h3 style="font-size:16px">Sources Claude checked</h3><ul class="plain small">${sources.map(x => `<li><a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.title || x.url)}</a></li>`).join('')}</ul></div>` : '');
  box.querySelectorAll('[data-kcopy]').forEach(b => b.onclick = () => { const a = S.kAnswers[+b.dataset.kcopy]; copyText(kRef(a) + (a.title ? ' (' + a.title + ')' : '') + ' [unverified]'); });
  box.querySelectorAll('[data-ksave]').forEach(b => b.onclick = () => saveKDialog(S.kAnswers[+b.dataset.ksave]));
  box.querySelectorAll('[data-kopen]').forEach(b => b.onclick = () => { const d = S.byKey && S.byKey.get(b.dataset.kopen); if (d) openResult(d, null, 'ask'); });
}
function kRef(a) {
  const sec = a.section ? (/^table/i.test(a.section) ? a.section : 'Section ' + a.section) : 'section not certain';
  return a.code + (a.edition ? ' ' + a.edition : '') + ', ' + sec;
}
function kCardHtml(a, i) {
  const c = catFor(a.code);
  const viewer = safeUrl(c && c.v);
  const ups = uploadedFor(a.code);
  let match = null;
  for (const m of ups) { const d = findSection(m.id, a.section) || findSection(m.id, 'Table ' + a.section); if (d) { match = { m, d }; break; } }
  const conf = { high: 'Claude is confident in this section number.', medium: 'Claude is fairly sure. Confirm the section number.', low: 'Claude isn\'t sure of the section number. Confirm it before use.' }[a.confidence];
  return `<div class="card kcard">
    <span class="badge wa">Check before use · Claude's answer</span>
    <div class="kref">${esc(kRef(a))}</div>
    ${a.title ? `<h3>${esc(a.title)}</h3>` : ''}
    <p style="margin:0">${esc(a.summary)}</p>
    ${a.numbers.length ? `<div class="nums">${a.numbers.map(n => `<div class="num"><b>${esc(n.label)}</b>${esc(n.value)}</div>`).join('')}</div>` : ''}
    ${a.confidence !== 'high' ? `<div class="lowc">${esc(conf)}</div>` : `<p class="small muted" style="margin:10px 0 0">${esc(conf)}</p>`}
    ${a.check ? `<p class="small" style="margin:10px 0 0"><b>Check:</b> ${esc(a.check)}</p>` : ''}
    ${a.related.length ? `<p class="small" style="margin:10px 0 2px"><b>Also look at:</b></p><ul class="plain small">${a.related.map(x => `<li><b>${esc(x.section)}</b> ${esc(x.title)}${x.why ? ' · ' + esc(x.why) : ''}</li>`).join('')}</ul>` : ''}
    ${match ? `<p class="small" style="margin:10px 0 0"><span class="badge ok">Found in your ${esc(codeLabel(match.m))} PDF</span></p>`
      : ups.length ? `<p class="small muted" style="margin:10px 0 0">Not found in your uploaded ${esc(codeLabel(ups[0]))}, so double-check the number and edition.</p>`
      : `<p class="small muted" style="margin:10px 0 0">Upload ${esc(a.code)} under <a href="#codes">My codes</a> to see the exact wording and page.</p>`}
    <div class="row" style="margin-top:12px">
      ${match ? `<button class="pri" data-kopen="${esc(match.d.key)}">Open exact wording</button>` : ''}
      ${viewer ? `<a href="${esc(viewer)}" target="_blank" rel="noopener" style="display:inline-flex;align-items:center;min-height:44px;font-weight:600">Confirm in the free viewer</a>` : ''}
      <button data-kcopy="${i}">Copy reference</button><button data-ksave="${i}">Save to project</button>
    </div></div>`;
}
async function saveKDialog(a) {
  const projects = [...new Set(S.saved.map(x => x.project))];
  const r = await dialog(`<h3>Save ${esc(kRef(a))}</h3><p class="small muted">Saved as unverified: it came from Claude's knowledge, not your PDF.</p>
    <label for="svProj">Project</label>
    <input type="text" id="svProj" list="svList" placeholder="e.g. Riyadh villa" value="${esc(projects[0] || '')}">
    <datalist id="svList">${projects.map(p => `<option value="${esc(p)}">`).join('')}</datalist>
    <label for="svNote">Note (optional)</label><input type="text" id="svNote">`, [['Cancel', ''], ['Save', 'ok', 'pri']]);
  if (r !== 'ok') return;
  const project = ($('#svProj').value || 'General').trim();
  await putSaved({ id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), project, note: $('#svNote').value.trim(), unverified: true,
    codeId: '', code: a.code + (a.edition ? ' ' + a.edition : ''), k: '', n: a.section || '(section not certain)', title: a.title, page: null, quote: '',
    summary: a.summary, numbers: a.numbers, confidence: a.confidence, q: a.q, at: Date.now() });
  toast('Saved to ' + project + ' as unverified.');
}
function renderLibCard() {
  const c = $('#libCard'); if (!c) return;
  const n = S.codes.length;
  c.innerHTML = n
    ? `<h3>Your library</h3><p class="small" style="margin:0 0 8px">${n} code${n > 1 ? 's' : ''} ready for verified answers:</p><ul class="plain small">${S.codes.map(m => `<li>${esc(codeLabel(m))}</li>`).join('')}</ul><a href="#codes" class="small">Manage codes</a>`
    : `<h3>Your library is empty</h3><p class="small" style="margin:0 0 10px">${S.sample ? 'You can ask right away and get Claude\'s answer.' : 'Add your Claude API key in <a href="#settings">Settings</a> to ask right away.'} Add the code PDFs you own to get verified answers with the exact wording and page.</p><a href="#codes" class="btnlink">Add code PDFs</a>`;
}

function pickIds(A, key, hits) {
  const arr = Array.isArray(A && A[key]) ? A[key] : [];
  const out = [];
  for (const id of arr) {
    const i = parseInt(String(id).replace(/\D/g, ''), 10) - 1;
    if (i >= 0 && i < hits.length && !out.includes(i)) out.push(i);
  }
  return out;
}

function renderAnswer(q, hits, A, likely) {
  const ans = $('#answer'), out = $('#results'), empty = $('#empty');
  const best = pickIds(A, 'best', hits);
  const related = pickIds(A, 'related', hits).filter(i => !best.includes(i));
  const covered = A ? A.covered !== false && best.length > 0 : hits.length > 0;
  S.last = { q, hits, A, best, related };
  if (A && covered) {
    hits[best[0]].ai = {
      summary: stripUnknownNumbers(A.summary, hits),
      numbers: (Array.isArray(A.numbers) ? A.numbers : []).slice(0, 8).map(n => ({ label: String(n.label || ''), value: stripUnknownNumbers(n.value, hits) })),
      check: stripUnknownNumbers(A.check, hits), related: related.map(i => hits[i].doc.key), q
    };
  }
  if (!covered) {
    const sg = A && A.suggest && A.suggest.code ? String(A.suggest.code) : (likely[0] || localSuggest(q));
    const why0 = A && A.suggest && A.suggest.why ? String(A.suggest.why) : '';
    const why = /\d+\.\d+/.test(why0) ? '' : why0;
    empty.hidden = false;
    empty.innerHTML = `<b>None of your uploaded codes answers this${S.sample ? ', so Claude\'s general answer is below' : ''}.</b><p class="muted" style="margin:6px 0 0">${sg ? `It is probably covered by <b>${esc(sg)}</b>. ${esc(why)} Upload that code under <a href="#codes">My codes</a> to get a verified answer.` : 'Try other words, or upload the code that covers it.'}</p>`;
  }
  if (A && covered) {
    const h = hits[best[0]], m = metaOf(h.doc.codeId);
    ans.innerHTML = `<div class="card answer"><span class="badge ok">Verified from your ${esc(codeLabel(m))} PDF</span><h3>${esc(secRef(m, h.doc))}</h3>
      <p style="margin:0">${esc(h.ai.summary)}</p>
      ${h.ai.numbers.length ? `<div class="nums">${h.ai.numbers.map(n => `<div class="num"><b>${esc(n.label)}</b>${esc(n.value)}</div>`).join('')}</div>` : ''}
      <div class="row" style="margin-top:12px"><button class="pri" data-open="${best[0]}">Open section</button><span class="small muted">Wording and page come from your PDF. The summary is Claude's.</span></div></div>`;
  } else if (hits.length) {
    ans.innerHTML = `<p class="small muted">Keyword matches only. ${S.sample ? 'Claude could not pick the best match this time.' : 'Add your Claude API key in <a href="#settings">Settings</a> for the best match and a summary.'}</p>`;
  }
  const order = covered ? best.concat(hits.map((_, i) => i).filter(i => !best.includes(i))) : hits.map((_, i) => i);
  const list = order.slice(0, covered ? 12 : 6);
  out.innerHTML = list.length ? `<h3 style="margin:16px 0 4px;font-size:18px">${covered ? 'Sections in your PDFs' : 'Closest matches in your PDFs'}</h3>` + list.map(i => {
    const d = hits[i].doc, m = metaOf(d.codeId);
    const tag = best[0] === i ? 'Best match' : (best.includes(i) ? 'Also answers' : (related.includes(i) ? 'Related' : ''));
    return `<button class="card res" data-open="${i}"><span class="ref">${esc(secRef(m, d))}</span>${tag ? `<span class="tag">${tag}</span>` : ''}<span class="ttl">${esc(d.title)}</span><span class="snip">${esc(d.text.slice(0, 220))}</span></button>`;
  }).join('') : '';
  return covered;
}

// ---------- result screen ----------
function findSection(codeId, n) {
  if (!S.byKey) return null;
  return S.byKey.get(codeId + '|' + n) || null;
}
function exceptionText(x) {
  const i = x.search(/\bExceptions?\b\s*[:.]?/);
  return i >= 0 ? x.slice(i) : '';
}

async function openResult(doc, ai, backTo) {
  const m = metaOf(doc.codeId);
  const s = doc.sec;
  S.cur = { doc, ai, backTo: backTo || 'ask' };
  const v = $('#v-result');
  const ix = await getIndex(m);
  // related: subsections, referenced sections, Claude's picks
  const rel = [];
  const add = (d, why) => { if (d && d.key !== doc.key && !rel.some(r => r.d.key === d.key)) rel.push({ d, why }); };
  const missing = [];
  for (const n of MEP.references(s.x, ix ? ix.style : 'both')) {
    if (n === s.n) continue;
    const d = findSection(m.id, n);
    if (d) add(d, 'Referenced in this section'); else missing.push(n);
  }
  if (S.search) for (const d of S.search.docs) if (d.codeId === m.id && d.n.startsWith(s.n + '.') && d.n.split('.').length === s.n.split('.').length + 1) add(d, 'Subsection');
  if (ai && ai.related) for (const k of ai.related) add(S.byKey.get(k), 'Suggested to check');
  const tableN = 'Table ' + s.n;
  add(findSection(m.id, tableN), 'Table for this section');
  const exc = exceptionText(s.x);
  const viewer = safeUrl(m.viewer) || safeUrl(cat(m.code)?.v);
  const quote = esc(s.x).replace(/\b(Exceptions?)\b/g, '<mark>$1</mark>');
  const pages = []; for (let p = s.p; p <= (s.pe || s.p); p++) pages.push(p);
  v.innerHTML = `
  <div class="row" style="margin-bottom:8px"><button id="back">← Back</button></div>
  <div class="sec">
    <span class="badge ok">Verified from your PDF</span>
    <div class="code" style="margin-top:8px">${esc(codeLabel(m))}${m.demo ? ' · demo, made-up text' : ''}</div>
    <h2>${esc(/^Table /.test(s.n) ? s.n : 'Section ' + s.n)}</h2>
    <div style="font-size:19px;font-weight:600">${esc(s.t)}</div>
    <div class="muted small">Page ${s.p}${s.pe && s.pe !== s.p ? '–' + s.pe : ''} of ${esc(m.fileName || 'your PDF')}</div>

    <div class="item"><h3>Exact wording</h3>
      <blockquote id="quote" class="${s.x.length > 900 ? 'clip' : ''}">${quote}</blockquote>
      ${s.x.length > 900 ? '<button id="more" style="margin-top:6px">Show all of it</button>' : ''}
      <p class="small muted" style="margin:6px 0 0">Text taken from your PDF. Compare it with the page picture below before you rely on it.</p></div>

    <div class="item"><h3>Page ${pages.length > 1 ? '<span id="pgLabel"></span>' : s.p}, section highlighted</h3>
      ${pages.length > 1 ? `<div class="row" style="margin-bottom:6px">${pages.map(p => `<button data-pg="${p}">Page ${p}</button>`).join('')}</div>` : ''}
      <div class="pagebox" id="pagebox"><canvas id="pg" aria-label="Picture of the PDF page with the section highlighted"></canvas></div>
      <p class="small muted" id="pgMsg" style="margin:6px 0 0">Tap the picture to zoom.</p></div>

    <div class="item"><h3>What it means</h3><div id="sum">${ai ? sumHtml(ai) : (S.sample ? '<button id="doSum">Summarize this section</button>' : '<p class="muted">Add your Claude API key in <a href="#settings">Settings</a> to get a plain-language summary.</p>')}</div></div>

    <div class="item"><h3>Related sections and exceptions</h3>
      ${exc ? `<div class="card warn" style="margin-top:0"><b>This section has an exception.</b><p style="margin:4px 0 0">${esc(exc.slice(0, 600))}${exc.length > 600 ? '…' : ''}</p></div>` : ''}
      ${rel.length ? rel.map(r => `<button class="card rel" data-rel="${esc(r.d.key)}"><b>${esc(r.d.n)}</b> ${esc(r.d.title)}<br><span class="small muted">${esc(r.why)}</span></button>`).join('') : (exc ? '' : '<p class="muted">No related sections found in your upload.</p>')}
      ${missing.length ? `<p class="small muted">Also mentioned, but not found in your upload: ${missing.map(esc).join(', ')}.</p>` : ''}
    </div>

    <div class="item"><h3>Official free viewer</h3>
      ${viewer ? `<p style="margin:0"><a href="${esc(viewer)}" target="_blank" rel="noopener">Open the free viewer for ${esc(m.name)}</a> <span class="muted small">and look for ${esc(s.n)} there.</span></p>` : '<p class="muted" style="margin:0">No free viewer link for this code. Add one under My codes.</p>'}
    </div>
  </div>
  <div class="actions"><button id="copyRef">Copy reference</button><button class="pri" id="saveRef">Save to project</button></div>`;
  showView('result');
  window.scrollTo(0, 0);
  $('#back').onclick = () => { location.hash = '#' + S.cur.backTo; showView(S.cur.backTo); };
  if ($('#more')) $('#more').onclick = e => { $('#quote').classList.remove('clip'); e.target.remove(); };
  $('#copyRef').onclick = () => copyText(`${secRef(m, s)} (${s.t}), page ${s.p}`);
  $('#saveRef').onclick = () => saveDialog(doc);
  if ($('#doSum')) $('#doSum').onclick = () => summarizeOne(doc);
  v.querySelectorAll('[data-rel]').forEach(b => b.onclick = () => { const d = S.byKey.get(b.dataset.rel); if (d) openResult(d, null, S.cur.backTo); });
  v.querySelectorAll('[data-pg]').forEach(b => b.onclick = () => drawPage(m, s, +b.dataset.pg));
  $('#pagebox').onclick = () => $('#pagebox').classList.toggle('zoom');
  drawPage(m, s, s.p);
}

function sumHtml(ai) {
  return `<p style="margin:0">${esc(ai.summary)}</p>
    ${ai.numbers && ai.numbers.length ? `<div class="nums">${ai.numbers.map(n => `<div class="num"><b>${esc(n.label)}</b>${esc(n.value)}</div>`).join('')}</div>` : ''}
    ${ai.check ? `<p class="small" style="margin:10px 0 0"><b>Check:</b> ${esc(ai.check)}</p>` : ''}
    <p class="small muted" style="margin:8px 0 0">Written by Claude in its own words.</p>`;
}

async function summarizeOne(doc) {
  const box = $('#sum');
  box.innerHTML = '<p class="muted">Summarizing…</p>';
  const m = metaOf(doc.codeId);
  try {
    const A = await withTimeout(S.sample.json(
`Explain this code section to an MEP engineer in your own plain words. Do not copy sentences from it. Keep numbers and units exactly as written. Do not mention any section number that is not in the text.
${codeLabel(m)} · ${doc.n}
${doc.text.slice(0, 5000)}
Reply with JSON only: {"summary": "2 to 4 plain sentences", "numbers": [{"label": "short label", "value": "number with unit"}], "check": "one sentence on exceptions or conditions, or empty"}`,
      { modelTier: 'default' }), 90000);
    const fake = [{ doc }];
    doc.ai = { summary: stripUnknownNumbers(A.summary, fake), numbers: (A.numbers || []).slice(0, 8).map(n => ({ label: String(n.label || ''), value: stripUnknownNumbers(n.value, fake) })), check: stripUnknownNumbers(A.check, fake), related: [] };
    if (S.cur && S.cur.doc === doc) S.cur.ai = doc.ai;
    box.innerHTML = sumHtml(doc.ai);
  } catch (e) {
    box.innerHTML = '<p class="muted"></p><button id="doSum">Try again</button>';
    box.firstChild.textContent = aiError(e);
    $('#doSum').onclick = () => summarizeOne(doc);
  }
}

async function renderPageTo(canvas, m, s, pageNo, cssW) {
  const pdf = await getPdf(m);
  const page = await pdf.getPage(pageNo);
  const v1 = page.getViewport({ scale: 1 });
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const scale = Math.max(cssW / v1.width, 0.5) * dpr;
  const vp = page.getViewport({ scale });
  canvas.width = Math.floor(vp.width); canvas.height = Math.floor(vp.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  for (const g of s.segs || []) {
    if (g.p !== pageNo) continue;
    const r = vp.convertToViewportRectangle([g.x0 - 4, g.yB - 2, g.x1 + 4, g.yT + 2]);
    const x = Math.min(r[0], r[2]), y = Math.min(r[1], r[3]), w = Math.abs(r[2] - r[0]), h = Math.abs(r[3] - r[1]);
    ctx.fillStyle = 'rgba(214,18,126,0.13)'; ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(214,18,126,0.9)'; ctx.lineWidth = 2 * dpr; ctx.strokeRect(x, y, w, h);
  }
  return { y: s.segs?.find(g => g.p === pageNo), vp };
}

async function drawPage(m, s, pageNo) {
  const c = $('#pg'), msg = $('#pgMsg');
  if (!c) return;
  if ($('#pgLabel')) $('#pgLabel').textContent = pageNo;
  msg.textContent = 'Drawing page ' + pageNo + '…';
  try {
    const box = $('#pagebox');
    const r = await renderPageTo(c, m, s, pageNo, box.clientWidth || 600);
    msg.textContent = 'Tap the picture to zoom.';
    if (r.y) {
      const rr = r.vp.convertToViewportRectangle([r.y.x0, r.y.yB, r.y.x1, r.y.yT]);
      const top = Math.min(rr[1], rr[3]) / c.height * c.clientHeight;
      box.scrollTop = Math.max(0, top - 40);
    }
  } catch (e) {
    msg.textContent = e && e.message === 'nopdf'
      ? 'The PDF is not on this device and no account copy was found. Upload it again on this device to see the page.'
      : 'Could not draw this page.';
  }
}

async function saveDialog(doc) {
  const m = metaOf(doc.codeId);
  const projects = [...new Set(S.saved.map(x => x.project))];
  const r = await dialog(`<h3>Save ${esc(secRef(m, doc))}</h3>
    <label for="svProj">Project</label>
    <input type="text" id="svProj" list="svList" placeholder="e.g. Riyadh villa" value="${esc(projects[0] || '')}">
    <datalist id="svList">${projects.map(p => `<option value="${esc(p)}">`).join('')}</datalist>
    <label for="svNote">Note (optional)</label><input type="text" id="svNote" placeholder="e.g. main building drain">`, [['Cancel', ''], ['Save', 'ok', 'pri']]);
  if (r !== 'ok') return;
  const project = ($('#svProj').value || 'General').trim();
  const ai = (S.cur && S.cur.doc === doc && S.cur.ai) || doc.ai || null;
  const item = { id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), project, note: $('#svNote').value.trim(),
    codeId: m.id, code: codeLabel(m), k: doc.sec.k, n: doc.n, title: doc.title, page: doc.sec.p,
    quote: doc.text.slice(0, 6000), summary: ai ? ai.summary : '', numbers: ai ? ai.numbers : [], q: (ai && ai.q) || (S.last && S.last.q) || '', at: Date.now() };
  await putSaved(item);
  toast('Saved to ' + project + '.');
}

// ---------- saved screen ----------
function renderSaved() {
  const box = $('#savedList');
  if (!S.saved.length) { box.innerHTML = '<p class="muted">Nothing saved yet. Open a section and tap "Save to project".</p>'; return; }
  const groups = {};
  for (const it of S.saved) (groups[it.project] = groups[it.project] || []).push(it);
  box.innerHTML = Object.keys(groups).sort().map(p => `<div class="proj"><h3><span>${esc(p)}</span>
      <button data-exp="${esc(p)}"${S.downloads ? '' : ' disabled title="Downloads are not available here"'}>Export to PDF</button></h3>
      ${groups[p].map(it => `<div class="card">${it.unverified ? '<span class="badge wa">Check before use</span>' : '<span class="badge ok">Verified</span>'}<div class="ref" style="font-weight:800;color:var(--brown);margin-top:6px">${esc(it.code)}, ${esc(/^Table /.test(it.n) || it.unverified ? it.n : 'Section ' + it.n)}</div>
        <div style="font-weight:600">${esc(it.title)}</div>
        ${it.note ? `<div class="small">${esc(it.note)}</div>` : ''}
        ${it.summary ? `<p class="small muted" style="margin:6px 0 0">${esc(it.summary)}</p>` : ''}
        <div class="row" style="margin-top:8px">${it.unverified ? '' : `<button data-op="${esc(it.id)}">Open</button>`}<button data-cp="${esc(it.id)}">Copy reference</button><button data-del="${esc(it.id)}">Remove</button></div></div>`).join('')}</div>`).join('');
  box.querySelectorAll('[data-op]').forEach(b => b.onclick = () => {
    const it = S.saved.find(x => x.id === b.dataset.op);
    const d = it && S.byKey && S.byKey.get(it.codeId + '|' + it.k);
    if (d) openResult(d, it.summary ? { summary: it.summary, numbers: it.numbers || [], check: '', related: [], q: it.q } : null, 'saved');
    else toast('That code is no longer uploaded on this device.');
  });
  box.querySelectorAll('[data-cp]').forEach(b => b.onclick = () => { const it = S.saved.find(x => x.id === b.dataset.cp); copyText(it.unverified ? `${it.code}, ${it.n} (${it.title}) [unverified]` : `${it.code}, ${/^Table /.test(it.n) ? it.n : 'Section ' + it.n} (${it.title}), page ${it.page}`); });
  box.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => { await delSaved(b.dataset.del); renderSaved(); });
  box.querySelectorAll('[data-exp]').forEach(b => b.onclick = () => exportProject(b.dataset.exp, b));
}

async function exportProject(project, btn) {
  if (!window.jspdf) { toast('The PDF maker did not load. Check your connection and reload.'); return; }
  btn.disabled = true; const old = btn.textContent; btn.textContent = 'Making PDF…';
  try {
    const items = S.saved.filter(x => x.project === project);
    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF({ unit: 'pt', format: 'a4' });
    const W = pdf.internal.pageSize.getWidth(), H = pdf.internal.pageSize.getHeight(), M = 48;
    let y = M;
    const need = h => { if (y + h > H - M) { pdf.addPage(); y = M; } };
    const text = (t, size, style, color) => {
      pdf.setFont('helvetica', style || 'normal'); pdf.setFontSize(size); pdf.setTextColor(...(color || [19, 36, 46]));
      for (const ln of pdf.splitTextToSize(String(t || ''), W - 2 * M)) { need(size * 1.35); pdf.text(ln, M, y + size); y += size * 1.35; }
    };
    text('Code references: ' + project, 20, 'bold');
    text('Exported from MEP Code Finder on ' + new Date().toLocaleDateString() + '. Verified items quote the user\'s own code PDFs; summaries are written by Claude; unverified items must be confirmed in the official code.', 9, 'normal', [90, 100, 110]);
    y += 10;
    for (const it of items) {
      need(80);
      pdf.setDrawColor(200); pdf.line(M, y, W - M, y); y += 10;
      text(`${it.code}, ${/^Table /.test(it.n) || it.unverified ? it.n : 'Section ' + it.n}: ${it.title}`, 13, 'bold', [168, 85, 27]);
      if (it.unverified) text('UNVERIFIED: from Claude\'s general knowledge (confidence ' + (it.confidence || 'unknown') + '). Confirm in the official code before use.', 9, 'bold', [138, 74, 0]);
      text(`${it.page ? 'Page ' + it.page : ''}${it.note ? ' · ' + it.note : ''}${it.q ? ' · Question: ' + it.q : ''}`, 9, 'normal', [90, 100, 110]);
      if (it.summary) { text('Summary', 10, 'bold'); text(it.summary, 10); }
      if (it.numbers && it.numbers.length) text(it.numbers.map(n => n.label + ': ' + n.value).join('   '), 10);
      if (it.quote) { text('Exact wording (from the user\'s PDF)', 10, 'bold'); text(it.quote, 9); }
      const m = metaOf(it.codeId), d = S.byKey && S.byKey.get(it.codeId + '|' + it.k);
      if (m && d) {
        try {
          const c = document.createElement('canvas');
          await renderPageTo(c, m, d.sec, it.page, 520);
          const w = W - 2 * M, h = w * c.height / c.width, hh = Math.min(h, H - 2 * M);
          need(hh + 10);
          pdf.addImage(c.toDataURL('image/jpeg', 0.8), 'JPEG', M, y, hh === h ? w : w * hh / h, hh);
          y += hh + 12;
        } catch (e) { text('(Page picture not available on this device.)', 9, 'italic', [120, 120, 120]); }
      }
      y += 8;
    }
    const blob = pdf.output('blob');
    await S.downloads.save({ filename: 'MEP references - ' + project.replace(/[\\/:*?"<>|]+/g, ' ') + '.pdf', data: blob });
    toast('PDF ready.');
  } catch (e) {
    if (e && e.code === 'declined') toast('Export cancelled.');
    else toast('Could not make the PDF.');
  } finally { btn.disabled = false; btn.textContent = old; }
}

// ---------- codes screen ----------
function renderLib() {
  renderLibCard();
  const ul = $('#lib');
  $('#libEmpty').hidden = S.codes.length > 0;
  $('#demoBtn').hidden = S.codes.some(c => c.demo);
  ul.innerHTML = S.codes.map(m => `<li><div class="grow"><b>${esc(codeLabel(m))}</b>${m.demo ? ' <span class="small muted">demo</span>' : ''}<br>
    <span class="small muted">${esc(m.fileName || '')} · ${m.pages} pages · ${m.sections} sections · ${esc(disciplinesOf(m).join(', '))}${m.deviceOnly ? ' · PDF kept on this device only' : ''}</span></div>
    <button data-rm="${esc(m.id)}">Delete</button></li>`).join('');
  ul.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => removeCode(b.dataset.rm));
}
function fillCodeFilter() {
  const sel = $('#fCode'), keep = sel.value;
  sel.innerHTML = '<option value="">All my codes</option>' + S.codes.map(m => `<option value="${esc(m.id)}">${esc(codeLabel(m))}</option>`).join('');
  sel.value = S.codes.some(m => m.id === keep) ? keep : '';
  sel.hidden = !S.codes.length;
}
function setupUpload() {
  const sel = $('#upCode');
  sel.innerHTML = CATALOG.map(c => `<option value="${esc(c.id)}">${esc(c.id === 'OTHER' ? 'Other…' : c.id + ' · ' + c.full)}</option>`).join('');
  const sync = () => {
    const c = cat(sel.value);
    $('#otherBox').hidden = c.id !== 'OTHER';
    $('#upStyle').value = c.style;
    $('#upView').value = c.v;
  };
  sel.onchange = sync; sync();
  $('#upForm').onsubmit = async e => {
    e.preventDefault();
    const f = $('#upFile').files[0];
    if (!f) { $('#upMsg').textContent = 'Choose a PDF first.'; return; }
    const c = cat(sel.value);
    const name = c.id === 'OTHER' ? ($('#upName').value.trim() || f.name.replace(/\.pdf$/i, '')) : c.id;
    const disc = c.id === 'OTHER' ? [$('#upDisc').value] : c.d;
    $('#upGo').disabled = true;
    try {
      const buf = await f.arrayBuffer();
      await addCode({ buf, fileName: f.name, code: c.id, name, edition: $('#upEd').value.trim(), disc, style: $('#upStyle').value, viewer: safeUrl($('#upView').value.trim()) });
      $('#upForm').reset(); sync();
    } catch (err) {
      $('#upProg').hidden = true;
      $('#upMsg').textContent = (err && /password/i.test(err.name || err.message || '')) ? 'This PDF is password protected. Remove the password and try again.' : 'Could not read this PDF.';
    } finally { $('#upGo').disabled = false; }
  };
  $('#demoBtn').onclick = async () => {
    $('#demoBtn').disabled = true;
    try {
      for (const [file, name, disc, style] of [['demo-plumbing.pdf', 'DEMO Plumbing', ['Plumbing'], 'icc'], ['demo-fire.pdf', 'DEMO Sprinkler', ['Fire'], 'nfpa']]) {
        const buf = await (await fetch(file)).arrayBuffer();
        const m = await addCode({ buf, fileName: file, code: 'OTHER', name, edition: 'sample', disc, style, viewer: '' });
        m.demo = true; await putCodeMeta(m);
      }
      renderLib();
      toast('Demo codes added. Try "minimum slope for a 4 inch drain pipe".');
    } catch (e) { toast('Could not add the demo codes.'); }
    finally { $('#demoBtn').disabled = false; }
  };
}

// ---------- views ----------
function showView(v) {
  S.view = v;
  for (const k of ['ask', 'result', 'codes', 'saved', 'settings']) $('#v-' + k).hidden = k !== v;
  document.querySelectorAll('nav a').forEach(a => a.toggleAttribute('aria-current', a.dataset.v === v || (v === 'result' && a.dataset.v === (S.cur && S.cur.backTo))));
  document.querySelectorAll('nav a[aria-current]').forEach(a => a.setAttribute('aria-current', 'page'));
  if (v === 'saved') renderSaved();
  if (v === 'codes') renderLib();
}
function route() {
  const h = location.hash.replace('#', '');
  showView(['codes', 'saved', 'settings'].includes(h) ? h : 'ask');
}

// ---------- start ----------
if (window.pdfjsLib) pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
try { $('#edPref').value = localStorage.getItem('mep.editions') || ''; } catch (e) { /* no storage */ }
$('#edPref').addEventListener('change', () => { try { localStorage.setItem('mep.editions', $('#edPref').value.trim()); } catch (e) { /* no storage */ } });
renderLibCard();
$('#examples').innerHTML = EXAMPLES.map(e => `<button type="button" data-ex="${esc(e)}">${esc(e)}</button>`).join('');
$('#examples').onclick = e => { const b = e.target.closest('[data-ex]'); if (b) { $('#q').value = b.dataset.ex; ask(b.dataset.ex); } };
$('#askForm').onsubmit = e => { e.preventDefault(); ask($('#q').value); };
$('#q').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask($('#q').value); } });
$('#answer').onclick = e => { const b = e.target.closest('[data-open]'); if (b) { const h = S.last.hits[+b.dataset.open]; openResult(h.doc, h.ai || h.doc.ai, 'ask'); } };
$('#results').onclick = e => { const b = e.target.closest('[data-open]'); if (b) { const h = S.last.hits[+b.dataset.open]; openResult(h.doc, h.ai || h.doc.ai, 'ask'); } };
addEventListener('hashchange', route);
setupUpload();
route();

async function refresh() {
  await loadCodes();
  await rebuildSearch();
  await loadSaved();
  fillCodeFilter(); renderLib();
  if (S.view === 'saved') renderSaved();
}
// ---------- standalone: settings, own API key, downloads, offline ----------
function getSettings() {
  const g = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  return { key: g('mep.key') || '', model: g('mep.model') || 'claude-opus-5-6', web: g('mep.web') !== '0' };
}
function setSetting(k, v) { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { toast('This browser would not save settings.'); } }
function applyAI() {
  const st = getSettings();
  if (window.MEPAI && $('#model') && !$('#model').options.length) $('#model').innerHTML = MEPAI.MODELS.map(m => `<option value="${esc(m.id)}">${esc(m.label)}</option>`).join('');
  S.sample = st.key && window.MEPAI ? MEPAI.makeSample({ key: st.key, model: st.model, web: st.web }) : null;
  renderLibCard();
  renderSettings();
}
function aiError(e) {
  const c = e && e.code;
  if (c === 'auth') return 'Your API key was refused. Check it in Settings.';
  if (c === 'permission') return 'Your API key is not allowed to use this model. Try another model in Settings.';
  if (c === 'rate_limited') return 'Your Anthropic account hit a rate limit. Try again in a minute.';
  if (c === 'network') return 'Could not reach Anthropic. Check your internet connection.';
  if (c === 'refusal') return 'Claude declined to answer this question.';
  if (c === 'bad_request') return 'Anthropic refused the request: ' + String(e.message || '').slice(0, 200);
  return 'Claude could not answer just now. Please try again.';
}
function renderSettings() {
  const box = $('#keyState'); if (!box) return;
  const st = getSettings();
  box.textContent = st.key ? 'A key is saved on this device (ending ' + st.key.slice(-4) + ').' : 'No key saved yet.';
  $('#keyDel').hidden = !st.key; $('#keyTest').hidden = !st.key;
  $('#model').value = st.model; $('#web').checked = st.web;
}
function setupSettings() {
  $('#keyForm').onsubmit = e => {
    e.preventDefault();
    const k = $('#key').value.trim();
    if (!k) { toast('Paste your key first.'); return; }
    setSetting('mep.key', k); $('#key').value = '';
    applyAI(); toast('Key saved on this device.');
  };
  $('#keyDel').onclick = async () => {
    const ok = await dialog('<h3>Remove your API key?</h3><p>Claude answers and summaries stop until you add a key again. Your codes and saved references stay.</p>', [['Cancel', ''], ['Remove', 'yes', 'pri']]);
    if (ok === 'yes') { setSetting('mep.key', null); applyAI(); toast('Key removed from this device.'); }
  };
  $('#keyTest').onclick = async () => {
    if (!window.MEPAI) { toast('Claude could not load. Check your internet connection.'); return; }
    const st = getSettings(); const b = $('#keyTest'); b.disabled = true; b.textContent = 'Testing…';
    try { await MEPAI.testKey({ key: st.key, model: st.model, web: false }); toast('Your key works with ' + st.model + '.'); }
    catch (e) { toast(aiError(e)); }
    finally { b.disabled = false; b.textContent = 'Test key'; }
  };
  $('#model').onchange = () => { setSetting('mep.model', $('#model').value); applyAI(); };
  $('#web').onchange = () => { setSetting('mep.web', $('#web').checked ? '1' : '0'); applyAI(); };
}
S.downloads = {
  save: async ({ filename, data }) => {
    const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data]));
    const a = document.createElement('a'); a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    return { status: 'saved' };
  }
};
let installEvt = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; document.querySelectorAll('.installBtn').forEach(b => b.hidden = false); });
document.querySelectorAll('.installBtn').forEach(b => b.onclick = async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice.catch(() => null); installEvt = null; document.querySelectorAll('.installBtn').forEach(x => x.hidden = true); });
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
setupSettings();
addEventListener('mepai-ready', () => applyAI());
S.ready = (async () => {
  await (S.localReady = refresh());
  applyAI();
  $('#storeNote').textContent = 'Your code PDFs, their index and your saved references stay on this device. Only your questions, and the matching section text, go to Anthropic when Claude is used with your key.';
})();
window.__mep = S;
}
