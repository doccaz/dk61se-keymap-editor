import { keymapHex, PRESETS, presetEdits, FW_SIZE, LAYOUT, FN_KEY, baseIdx, fnVal, parse, applyEdits, describe, same, MODS, kbCodes, kbName, CONSUMER, parseIhex, toIhex, diffRegions, regionName, KEYMAP_BASE, FREE_START, FREE_END } from './core.js';
import { Isp, WebHidTransport, enterIsp, hasFeature, NORMAL, ISP_IDS } from './isp.js';

const $ = (id) => document.getElementById(id);
const logEl = $('log');
const log = (m, cls = '') => { const s = document.createElement('span'); s.textContent = m + '\n'; if (cls) s.className = cls; logEl.append(s); logEl.scrollTop = logEl.scrollHeight; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hex = (b) => Array.from(b, (v) => v.toString(16).padStart(2, '0')).join('');
async function sha(b) { return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', b))).slice(0, 16); }

/* ------------------------------------------------------------------ state */
const S = { orig: null, origImg: null, origName: '', edits: { base: new Map(), fn: new Map() }, sel: null, backedUp: false, busy: false, fromDevice: false };
const isNormalDev = (d) => d.vendorId === NORMAL.vendorId && d.productId === NORMAL.productId && hasFeature(d, 5);
const isIspDev = (d) => ISP_IDS.some((i) => i.vendorId === d.vendorId && i.productId === d.productId) && hasFeature(d, 6);

const TOKEN = (location.hash.match(/t=([\w-]+)/) || [])[1] || '';
const bridge = { on: false };
const api = (path, opt = {}) => fetch(path, { ...opt, headers: { 'X-Token': TOKEN, ...(opt.headers || {}) } });
async function detectBridge() {
  try {
    const r = await api('/api/status'); if (!r.ok) throw new Error(r.status);
    const j = await r.json(); if (!j.sinowisp) throw new Error('sinowisp not found');
    bridge.on = true; $('ckLive').disabled = false;
    $('support').innerHTML = '<div class="banner ok">Connected to the local flasher helper (<code>' + j.sinowisp + '</code>). Read/flash run through it — no browser USB permissions needed.</div>';
  } catch (e) {
    if (!('hid' in navigator)) {
      $('support').innerHTML = '<div class="banner bad"><b>No flasher available.</b> Start <code>./serve.sh</code> and open the URL it prints (with the <code>#t=…</code> token). Offline editing of .hex files still works.</div>'; $('btnRead').disabled = true;
    } else {
      $('support').innerHTML = '<div class="banner warn"><b>Helper not detected.</b> On Linux the keyboard\'s bootloader cannot be opened from the browser (no hidraw node) — run <code>./serve.sh</code> and use the URL it prints. WebHID mode (Windows/macOS) is untested.</div>';
    }
  }
}
detectBridge();

async function bridgeJob(path, body) {
  const r = await api(path, { method: 'POST', body: body ? JSON.stringify(body) : undefined, headers: { 'Content-Type': 'application/json' } });
  const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status);
  let from = 0;
  for (;;) {
    await sleep(400);
    const st = await (await api('/api/job/' + j.job + '?from=' + from)).json();
    for (const l of st.lines) log('  ' + l);
    from = st.next;
    if (st.done) { if (st.code !== 0) throw new Error('flasher exited with code ' + st.code); return st.result; }
  }
}

/* ------------------------------------------------------------------ device flow */
let ispWaiter = null;
$('btnConnectIsp').onclick = async () => {
  try {
    const sel = await navigator.hid.requestDevice({ filters: ISP_IDS });
    const d = sel.find(isIspDev);
    if (!d) return log('That device does not expose the bootloader reports. Pick the "0603:1020" entry.', 'bad');
    $('btnConnectIsp').classList.add('hidden');
    ispWaiter?.(d);
  } catch (e) { log('Chooser: ' + e.message, 'bad'); }
};
const findIsp = async () => (await navigator.hid.getDevices()).find(isIspDev);

async function ensureBootloader() {
  let d = await findIsp(); if (d) { log('Bootloader already active.'); return d; }
  let n = (await navigator.hid.getDevices()).find(isNormalDev);
  if (!n) {
    log('Choose the keyboard in the browser dialog (any DIERYA DK61SE / bootloader entry).');
    const sel = await navigator.hid.requestDevice({ filters: [NORMAL, ...ISP_IDS] });
    d = sel.find(isIspDev); if (d) return d;
    n = sel.find(isNormalDev);
    if (!n) throw new Error('No usable interface selected. Try again and pick the entry that works (the vendor interface); on Linux check the udev rule.');
  }
  const tr = await new WebHidTransport(n).open();
  log('Switching the keyboard into its bootloader… (it will vanish for a moment)');
  await enterIsp(tr); await tr.close();
  for (let i = 0; i < 24; i++) { await sleep(500); d = await findIsp(); if (d) { log('Bootloader found.'); return d; } }
  log('Bootloader is up but needs your permission: click "Connect bootloader…" and select the 0603:1020 device.', 'ok');
  $('btnConnectIsp').classList.remove('hidden');
  return await new Promise((res) => { ispWaiter = res; });
}

function busy(on) { S.busy = on; for (const b of ['btnRead', 'btnFlash', 'btnPresetStock', 'btnPresetArrows', 'btnResetAll']) $(b).disabled = on; if (!on) updateFlashState(); }
const progress = (what, i, n) => { const p = $('prog'); p.classList.remove('hidden'); p.max = n; p.value = i; };

async function withIsp(fn) {
  const d = await ensureBootloader();
  const tr = await new WebHidTransport(d).open();
  try { return await fn(new Isp(tr, { log, progress })); }
  finally { await tr.close(); $('prog').classList.add('hidden'); }
}

$('btnRead').onclick = async () => {
  if (S.busy) return; liveReset('Preview off (reading the firmware reboots the keyboard).'); busy(true);
  try {
    let fw;
    if (bridge.on) { log('Reading firmware via the helper (the keyboard will vanish for a moment)…'); fw = parseIhex(await bridgeJob('/api/read')); }
    else fw = await withIsp((isp) => isp.readCycle());
    await load(fw, 'keyboard', true);
    log('Read OK. The keyboard has rebooted into normal mode.', 'ok');
  } catch (e) { log('Read failed: ' + e.message, 'bad'); } finally { busy(false); }
};

$('btnFlash').onclick = async () => {
  if (S.busy) return;
  const img = workingImage(); if (!img) return;
  if (!confirm('Flash the edited firmware to the keyboard now?')) return;
  liveReset(); busy(true);
  try {
    log('--- FLASHING ---', 'ok');
    if (bridge.on) {
      log('Writing via the helper (erase → write → read-back verify → enable → reboot)…');
      await bridgeJob('/api/write', { hex: toIhex(img) });
      log('Flasher reports success. Reading the keyboard back once more to confirm…');
      const back = parseIhex(await bridgeJob('/api/read'));
      const bad = []; for (let i = 0; i < FW_SIZE; i++) if (back[i] !== img[i] && !(i >= 0x6d7a && i < 0x6d82)) bad.push(i);   // 0x6d7a.. = settings the firmware rewrites itself
      if (bad.length) throw new Error(`Post-flash read differs from the image at ${bad.length} byte(s), first 0x${bad[0].toString(16)}`);
    } else await withIsp((isp) => isp.writeCycle(img));
    log('Flash complete and verified. The keyboard has rebooted — test your keys. To undo, load the backup and flash it.', 'ok');
    liveReset('Preview off (the keyboard rebooted after flashing).');
    S.origImg = img; S.orig = parse(img); S.edits = { base: new Map(), fn: new Map() }; render(); renderFw('keyboard (just flashed)');
  } catch (e) { log('FLASH FAILED: ' + e.message, 'bad'); log('The keyboard may be sitting in its bootloader. Use "Connect bootloader…" / flash your backup again.', 'bad'); }
  finally { busy(false); }
};

/* ------------------------------------------------------------------ firmware loading / export */
async function load(img, name, fromDevice) {
  if (live.on) { try { await livePush(new Map()); } catch (e) { /* replug resets it */ } liveReset('Preview off (new firmware loaded).'); }
  S.orig = parse(img); S.origImg = img; S.origName = name; S.edits = { base: new Map(), fn: new Map() }; S.sel = null; S.fromDevice = fromDevice; S.backedUp = false;
  $('ckBackup').checked = false; $('panel').classList.add('hidden');
  await renderFw(name);
  $('editor').classList.remove('hidden'); $('flashSec').classList.remove('hidden');
  render();
}
async function renderFw(name) {
  $('fwInfo').innerHTML = `Loaded from <b>${name}</b> · ${FW_SIZE} bytes · sha256 <code>${await sha(S.origImg)}…</code> · ${S.orig.t1.entries.length} Fn cases${S.orig.tramp ? ' (+ relocated switch)' : ''}`;
  $('btnBackup').disabled = false;
}
const download = (name, text) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); };
const stamp = () => new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
$('btnBackup').onclick = () => { download(`dk61se-backup-${stamp()}.hex`, toIhex(S.origImg)); S.backedUp = true; $('ckBackup').checked = true; log('Backup downloaded (the firmware as originally loaded here).', 'ok'); updateFlashState(); };
$('btnExport').onclick = () => { const img = workingImage(); if (img) download(`dk61se-edited-${stamp()}.hex`, toIhex(img)); };
$('file').onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try {
    let img;
    if (/\.(hex|ihx)$/i.test(f.name)) img = parseIhex(await f.text());
    else { const b = new Uint8Array(await f.arrayBuffer()); if (b.length !== FW_SIZE && b.length !== FW_SIZE + 4096) throw new Error(`Expected ${FW_SIZE} bytes (or a ${FW_SIZE + 4096}-byte full dump), got ${b.length}`); img = b.slice(0, FW_SIZE); }
    await load(img, f.name, false); log('Loaded ' + f.name + '. A file is not proof it matches what is on the keyboard — prefer "Read from keyboard" for a backup.', 'ok');
    S.backedUp = true; $('ckBackup').checked = false;
  } catch (err) { log('Cannot use that file: ' + err.message, 'bad'); }
};

/* ------------------------------------------------------------------ edit model helpers */
const Z = { type: 0, mod: 0, k1: 0, k2: 0 };
const baseCfg = (k) => S.edits.base.get(k.idx) ?? S.orig.keymap[k.idx];
// Fn: {kind:'same'} | {kind:'cfg',cfg} | {kind:'complex', info}
function fnState(k) {
  if (S.edits.fn.has(k.val)) { const v = S.edits.fn.get(k.val); return v === null ? { kind: 'same' } : { kind: 'cfg', cfg: v }; }
  const f = S.orig.fn.get(k.val);
  if (!f || f.none) return { kind: 'same' };
  if (f.cfg) return { kind: 'cfg', cfg: f.cfg };
  return { kind: 'complex', why: f.why };
}
const allKeys = LAYOUT.flatMap(([r, row]) => row.map(([c, w, label]) => ({ c, r, w, label, idx: baseIdx(c, r), val: fnVal(c, r), isFn: c === FN_KEY.c && r === FN_KEY.r })));
function workingImage() {
  try { return applyEdits(S.orig, S.edits); } catch (e) { log('Cannot build image: ' + e.message, 'bad'); return null; }
}
const short = (cfg) => describe(cfg).replace('Backspace', 'Bksp').replace('Page ', 'Pg').replace('Caps Lock', 'Caps').replace('Scroll Lock', 'ScrLk').replace('Delete', 'Del').replace('Insert', 'Ins');

/* ------------------------------------------------------------------ rendering */
/* ------------------------------------------------------------------ live preview (RAM override via vendor report 9) */
const live = { on: false, timer: null, busy: false, dirty: false };
const setLive = (t, cls = 'dim') => { const e = $('liveStatus'); e.textContent = t; e.className = cls; };
async function livePush(overrides) {
  const r = await api('/api/live', { method: 'POST', body: JSON.stringify({ table: keymapHex(S.orig.keymap, overrides) }), headers: { 'Content-Type': 'application/json' } });
  const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status);
  if (!j.verified) throw new Error('the keyboard did not read back the same table');
}
function liveSchedule() { if (live.on) { clearTimeout(live.timer); live.timer = setTimeout(liveSync, 250); } }
async function liveSync() {
  if (live.busy) { live.dirty = true; return; }
  live.busy = true;
  try { await livePush(S.edits.base); setLive(`Live preview ON: ${S.edits.base.size} normal-layer edit(s) active on the keyboard (not saved; Fn-layer edits need a flash).`, 'ok'); }
  catch (e) { setLive('Preview failed: ' + e.message, 'bad'); }
  finally { live.busy = false; if (live.dirty) { live.dirty = false; liveSync(); } }
}
$('ckLive').onchange = async () => {
  if ($('ckLive').checked) { live.on = true; await liveSync(); }
  else {
    live.on = false; clearTimeout(live.timer);
    try { await livePush(new Map()); setLive('Preview off: the keyboard is back to its stored layout.'); } catch (e) { setLive('Could not restore: ' + e.message + ' (unplug and replug the keyboard to reset it)', 'bad'); }
  }
};
function liveReset(msg) { live.on = false; clearTimeout(live.timer); $('ckLive').checked = false; if (msg) setLive(msg); }

function renderKeys() {
  const kb = $('kb'); kb.innerHTML = '';
  for (const [r, row] of LAYOUT) {
    const rowEl = document.createElement('div'); rowEl.className = 'krow';
    for (const [c, w] of row) {
      const k = allKeys.find((x) => x.c === c && x.r === r);
      const el = document.createElement('div'); el.className = 'key'; el.style.width = (w * 56 - 5) + 'px';
      const b = document.createElement('div'); b.className = 'b'; const f = document.createElement('div'); f.className = 'f';
      if (k.isFn) { el.classList.add('fnkey'); b.textContent = 'Fn'; f.textContent = '(fixed)'; }
      else {
        const bc = baseCfg(k), fs = fnState(k);
        b.textContent = short(bc);
        f.textContent = fs.kind === 'same' ? '' : fs.kind === 'cfg' ? 'Fn: ' + short(fs.cfg) : 'Fn: special';
        if (fs.kind === 'complex') el.classList.add('complex');
        if (S.edits.base.has(k.idx) || S.edits.fn.has(k.val)) el.classList.add('mod');
        if (S.sel === k) el.classList.add('sel');
        el.onclick = () => { S.sel = k; renderKeys(); renderPanel(); };
      }
      el.append(b, f); rowEl.append(el);
    }
    kb.append(rowEl);
  }
  $('editCount').textContent = (S.edits.base.size + S.edits.fn.size) ? `${S.edits.base.size} base + ${S.edits.fn.size} Fn edits pending` : 'no edits yet';
  renderSummary(); updateFlashState(); liveSchedule();
}
function render() { renderKeys(); if (S.sel) renderPanel(); }

function cfgEditor(host, title, cfg, opts, onChange) {
  // modes: same | keep | none | key | consumer
  host.innerHTML = ''; const h = document.createElement('h3'); h.textContent = title; host.append(h);
  let mode = opts.mode;
  const body = document.createElement('div');
  const sel = document.createElement('select');
  const modes = [...(opts.allowSame ? [['same', 'Same as normal press']] : []), ...(opts.allowKeep ? [['keep', 'Keep stock special behaviour']] : []), ['key', 'Keyboard key'], ['consumer', 'Media / consumer key'], ['none', 'Nothing']];
  for (const [v, t] of modes) { const o = document.createElement('option'); o.value = v; o.textContent = t; sel.append(o); }
  sel.value = mode; host.append(sel, body);
  const emit = (c) => onChange(mode, c);
  const draw = () => {
    body.innerHTML = '';
    const cur = cfg ?? { ...Z };
    if (mode === 'key') {
      const ksel = document.createElement('select');
      ksel.append(new Option('(no key — modifiers only)', 0));
      for (const c of kbCodes()) ksel.append(new Option(`${kbName(c)}  (0x${c.toString(16)})`, c));
      ksel.value = cur.type === 0 ? cur.k1 : 0;
      const k2 = document.createElement('select'); k2.append(new Option('(none)', 0)); for (const c of kbCodes()) k2.append(new Option(kbName(c), c)); k2.value = cur.type === 0 ? cur.k2 : 0;
      const mods = document.createElement('div');
      const state = { type: 0, mod: cur.type === 0 ? cur.mod : 0, k1: +ksel.value, k2: +k2.value };
      const push = () => { state.k1 = +ksel.value; state.k2 = +k2.value; emit({ ...state }); };
      const f1 = document.createElement('div'); f1.className = 'fld'; f1.innerHTML = '<span>Key</span>'; f1.append(ksel);
      const f2 = document.createElement('div'); f2.className = 'fld'; f2.innerHTML = '<span>Modifiers</span>';
      for (const [bit, name] of MODS) { const l = document.createElement('label'); l.className = 'm'; const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = !!(state.mod & bit); cb.onchange = () => { state.mod = cb.checked ? state.mod | bit : state.mod & ~bit; push(); }; l.append(cb, name); mods.append(l); }
      f2.append(mods);
      const f3 = document.createElement('details'); f3.innerHTML = '<summary>second key</summary>'; const f3d = document.createElement('div'); f3d.className = 'fld'; f3d.append(k2); f3.append(f3d);
      if (state.k2) f3.open = true;
      ksel.onchange = push; k2.onchange = push; body.append(f1, f2, f3);
    } else if (mode === 'consumer') {
      const u = cur.type === 1 ? (cur.k1 << 8) | cur.k2 : 0xe9;
      const csel = document.createElement('select'); for (const [c, n] of Object.entries(CONSUMER)) csel.append(new Option(`${n} (0x${(+c).toString(16)})`, c)); csel.append(new Option('Custom…', 'x'));
      const inp = document.createElement('input'); inp.type = 'text'; inp.size = 7; inp.placeholder = '0x0192';
      csel.value = CONSUMER[u] ? String(u) : 'x'; inp.value = '0x' + u.toString(16); inp.classList.toggle('hidden', csel.value !== 'x');
      const push = () => { const v = csel.value === 'x' ? parseInt(inp.value.replace(/^0x/i, ''), 16) : +csel.value; if (!(v >= 0 && v <= 0xffff)) return; emit({ type: 1, mod: 0, k1: v >> 8, k2: v & 255 }); };
      csel.onchange = () => { inp.classList.toggle('hidden', csel.value !== 'x'); push(); }; inp.oninput = push;
      const f = document.createElement('div'); f.className = 'fld'; f.innerHTML = '<span>Usage</span>'; f.append(csel, inp); body.append(f);
      push();
    } else if (mode === 'none') { emit({ ...Z }); body.innerHTML = '<div class="dim">Sends nothing.</div>'; }
    else if (mode === 'same') { emit(null); body.innerHTML = '<div class="dim">Fn + this key behaves like the key by itself.</div>'; }
    else if (mode === 'keep') { body.innerHTML = `<div class="dim">This key has built-in logic with Fn (${opts.why || 'lighting / mode'}). Left untouched. Choose another mode to replace it.</div>`; }
  };
  sel.onchange = () => { mode = sel.value; draw(); };
  draw();
}

function renderPanel() {
  const k = S.sel; if (!k) return; $('panel').classList.remove('hidden');
  const bc = baseCfg(k); const fs = fnState(k);
  const setBase = (mode, c) => { if (same(c, S.orig.keymap[k.idx])) S.edits.base.delete(k.idx); else S.edits.base.set(k.idx, c); refresh(); };
  const setFn = (mode, c) => {
    if (mode === 'keep') S.edits.fn.delete(k.val);
    else {
      const o = S.orig.fn.get(k.val); const origCfg = o && !o.none ? o.cfg : null;
      if ((c === null && (!o || o.none)) || (c && same(c, origCfg))) S.edits.fn.delete(k.val); else S.edits.fn.set(k.val, c);
    }
    refresh();
  };
  const refresh = () => renderKeys();
  const baseMode = bc.type === 1 ? 'consumer' : (bc.k1 || bc.mod) ? 'key' : 'none';
  cfgEditor($('edBase'), `Normal press — key at matrix (${k.c},${k.r}), default “${k.label}”`, bc, { mode: baseMode }, setBase);
  const fnMode = fs.kind === 'same' ? 'same' : fs.kind === 'complex' ? 'keep' : (fs.cfg.type === 1 ? 'consumer' : (fs.cfg.k1 || fs.cfg.k2 || fs.cfg.mod) ? 'key' : 'none');
  cfgEditor($('edFn'), 'With Fn held', fs.kind === 'cfg' ? fs.cfg : null, { mode: fnMode, allowSame: true, allowKeep: fs.kind === 'complex', why: fs.why }, setFn);
  const swap = document.createElement('button'); swap.textContent = 'Swap the two layers for this key'; swap.className = 'row'; swap.style.marginTop = '10px';
  swap.disabled = fs.kind === 'complex';
  swap.onclick = () => {
    const nb = fs.kind === 'cfg' ? fs.cfg : bc, nf = bc;
    S.edits.base.set(k.idx, { ...nb }); S.edits.fn.set(k.val, { ...nf });
    if (same(nb, S.orig.keymap[k.idx])) S.edits.base.delete(k.idx);
    const o = S.orig.fn.get(k.val); if (o && !o.none && same(nf, o.cfg)) S.edits.fn.delete(k.val);
    renderKeys(); renderPanel();
  };
  $('edFn').append(swap);
}
function renderSummary() {
  const rows = [];
  for (const k of allKeys) {
    if (k.isFn) continue;
    const b = S.edits.base.get(k.idx), f = S.edits.fn.has(k.val) ? S.edits.fn.get(k.val) : undefined;
    if (b) rows.push(`<tr><td>${k.label}</td><td>normal</td><td>${describe(S.orig.keymap[k.idx])}</td><td>→ <b>${describe(b)}</b></td></tr>`);
    if (f !== undefined) { const o = S.orig.fn.get(k.val); rows.push(`<tr><td>${k.label}</td><td>with Fn</td><td>${!o || o.none ? '(same as normal)' : o.cfg ? describe(o.cfg) : 'special'}</td><td>→ <b>${f === null ? '(same as normal)' : describe(f)}</b></td></tr>`); }
  }
  let bytes = '';
  const img = S.orig && (S.edits.base.size + S.edits.fn.size) ? (() => { try { return applyEdits(S.orig, S.edits); } catch (e) { bytes = `<div class="bad">${e.message}</div>`; return null; } })() : null;
  if (img) {
    const reg = {}; for (const [a, b] of diffRegions(S.origImg, img)) reg[regionName(a)] = (reg[regionName(a)] || 0) + (b - a);
    bytes = `<div class="dim" style="margin-top:8px">Bytes that will change: ${Object.entries(reg).map(([k, v]) => `${v} in ${k}`).join(', ')}. Everything else stays byte-for-byte identical.</div>`;
  }
  $('summary').innerHTML = rows.length ? `<table><tr><th>Key</th><th>Layer</th><th>Was</th><th>Becomes</th></tr>${rows.join('')}</table>${bytes}` : '<div class="dim">No changes yet.</div>' + bytes;
}
function updateFlashState() {
  const changed = S.orig && (S.edits.base.size + S.edits.fn.size) > 0;
  $('btnFlash').disabled = S.busy || !(changed && $('ckBackup').checked && S.fromDevice);
  $('btnFlash').title = !S.fromDevice ? 'Read the firmware from the keyboard first (a file is not enough to guarantee what is on the device)' : '';
}
$('ckBackup').onchange = updateFlashState;
$('btnResetAll').onclick = () => { S.edits = { base: new Map(), fn: new Map() }; render(); };
function applyPreset(id) {
  const pe = presetEdits(S.orig, id);
  for (const k of pe.keys) { S.edits.base.delete(k.idx); S.edits.fn.delete(k.val); }      // the preset owns these four keys
  for (const [i, c] of pe.base) S.edits.base.set(i, c);
  for (const [v, c] of pe.fn) S.edits.fn.set(v, c);
  render();
  log(`Preset "${PRESETS[id].name}": ${PRESETS[id].blurb}.`, 'ok');
}
$('btnPresetStock').onclick = () => applyPreset('stock');
$('btnPresetArrows').onclick = () => applyPreset('arrows');
log('Ready. Read the firmware from the keyboard to begin (or open a .hex file to explore offline).');
