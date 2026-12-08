// Firmware model for the Dierya DK61SE (Sinowealth SH68F90x family, firmware as dumped by sinowisp).
// Pure logic: no DOM, no HID. Everything here is unit-tested in test/test.mjs.

export const FW_SIZE = 28672;
export const KEYMAP_BASE = 0x6a00;      // 126 entries x 4 bytes: [type, modifiers, key1, key2], index = col*6+row
export const KEYMAP_N = 126;
export const FREE_START = 0x6400;       // unused (zero) flash we may place relocated Fn code in
export const FREE_END = 0x6a00;
export const FN_DEFAULT = 0x07b2;       // "no special Fn behaviour" continuation
export const SIG = [0x90, 0x0f, 0x3d, 0xe0, 0x12, 0x3a, 0x8c]; // MOV DPTR,#0f3d; MOVX A,@DPTR; LCALL switch_helper
const HELPER_AT = 0x3a8c;
const HELPER = [0xd0, 0x83, 0xd0, 0x82, 0xf8, 0xe4, 0x93, 0x70];
const XR = 0xf42;                       // XRAM f42..f45 = type, mod, key1, key2 of the key being processed

const u16 = (b, a) => (b[a] << 8) | b[a + 1];
const eq = (img, at, pat) => pat.every((v, i) => img[at + i] === v);

/* ---------- matrix <-> physical layout ---------- */
// base index = col*6+row ; Fn switch value = row*21+col
export const baseIdx = (c, r) => c * 6 + r;
export const fnVal = (c, r) => r * 21 + c;
// [matrix row, [ [col, width(u), default legend], ... ]]
export const LAYOUT = [
  [1, [[0, 1, 'Esc'], ...'1234567890'.split('').map((k, i) => [i + 1, 1, k]), [11, 1, '-'], [12, 1, '='], [13, 2, 'Bksp']]],
  [2, [[0, 1.5, 'Tab'], ...'QWERTYUIOP'.split('').map((k, i) => [i + 1, 1, k]), [11, 1, '['], [12, 1, ']'], [13, 1.5, '\\']]],
  [3, [[0, 1.75, 'Caps'], ...'ASDFGHJKL'.split('').map((k, i) => [i + 1, 1, k]), [10, 1, ';'], [11, 1, "'"], [13, 2.25, 'Enter']]],
  [4, [[0, 2.25, 'L Shift'], ...'ZXCVBNM'.split('').map((k, i) => [i + 1, 1, k]), [8, 1, ','], [9, 1, '.'], [10, 1, '/'], [12, 2.75, 'R Shift']]],
  [5, [[0, 1.25, 'L Ctrl'], [1, 1.25, 'L Win'], [2, 1.25, 'L Alt'], [5, 6.25, 'Space'], [8, 1.25, 'R Alt'], [9, 1.25, 'Menu'], [10, 1.25, 'R Ctrl'], [12, 1.25, 'Fn']]],
];
export const FN_KEY = { c: 12, r: 5 };   // the Fn key itself is handled in matrix scanning; not remappable

/* ---------- HID names ---------- */
const KB = {};
'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach((k, i) => KB[0x04 + i] = k);
'1234567890'.split('').forEach((k, i) => KB[0x1e + i] = k);
Object.assign(KB, { 0x28: 'Enter', 0x29: 'Esc', 0x2a: 'Backspace', 0x2b: 'Tab', 0x2c: 'Space', 0x2d: '-', 0x2e: '=', 0x2f: '[', 0x30: ']', 0x31: '\\',
  0x32: 'Non-US #', 0x33: ';', 0x34: "'", 0x35: '`', 0x36: ',', 0x37: '.', 0x38: '/', 0x39: 'Caps Lock' });
for (let i = 1; i <= 12; i++) KB[0x39 + i] = 'F' + i;
Object.assign(KB, { 0x46: 'PrtSc', 0x47: 'Scroll Lock', 0x48: 'Pause', 0x49: 'Insert', 0x4a: 'Home', 0x4b: 'Page Up', 0x4c: 'Delete', 0x4d: 'End', 0x4e: 'Page Down',
  0x4f: 'Right', 0x50: 'Left', 0x51: 'Down', 0x52: 'Up', 0x53: 'Num Lock', 0x54: 'KP /', 0x55: 'KP *', 0x56: 'KP -', 0x57: 'KP +', 0x58: 'KP Enter',
  0x59: 'KP 1', 0x5a: 'KP 2', 0x5b: 'KP 3', 0x5c: 'KP 4', 0x5d: 'KP 5', 0x5e: 'KP 6', 0x5f: 'KP 7', 0x60: 'KP 8', 0x61: 'KP 9', 0x62: 'KP 0', 0x63: 'KP .',
  0x64: 'Non-US \\', 0x65: 'Menu', 0x87: 'Intl 1 (ABNT /)', 0x88: 'Intl 2', 0x89: 'Intl 3 (Yen)', 0x8a: 'Intl 4', 0x8b: 'Intl 5', 0x8c: 'Intl 6' });
for (let i = 13; i <= 24; i++) KB[0x68 + i - 13] = 'F' + i;
export const MODS = [[0x01, 'L Ctrl'], [0x02, 'L Shift'], [0x04, 'L Alt'], [0x08, 'L Win'], [0x10, 'R Ctrl'], [0x20, 'R Shift'], [0x40, 'R Alt'], [0x80, 'R Win']];
export const kbName = (c) => KB[c] || ('0x' + c.toString(16).padStart(2, '0'));
export const kbCodes = () => Object.keys(KB).map(Number).sort((a, b) => a - b);
export const CONSUMER = {
  0xe2: 'Mute', 0xe9: 'Volume Up', 0xea: 'Volume Down', 0xcd: 'Play/Pause', 0xb5: 'Next Track', 0xb6: 'Previous Track', 0xb7: 'Stop', 0xb8: 'Eject',
  0x6f: 'Brightness Up', 0x70: 'Brightness Down', 0x183: 'Media Player', 0x18a: 'Mail', 0x192: 'Calculator', 0x194: 'My Computer',
  0x221: 'Search', 0x223: 'Browser Home', 0x224: 'Browser Back', 0x225: 'Browser Forward', 0x226: 'Browser Stop', 0x227: 'Browser Refresh', 0x22a: 'Bookmarks',
};
export function describe(cfg) {
  if (!cfg) return '—';
  const mods = MODS.filter(([m]) => cfg.mod & m).map(([, n]) => n);
  if (cfg.type === 0) {
    const keys = [cfg.k1, cfg.k2].filter(Boolean).map(kbName);
    return [...mods, ...keys].join('+') || '(none)';
  }
  if (cfg.type === 1) { const u = (cfg.k1 << 8) | cfg.k2; return CONSUMER[u] || ('Consumer 0x' + u.toString(16)); }
  return `special type ${cfg.type}`;
}
export const same = (a, b) => !!a && !!b && a.type === b.type && a.mod === b.mod && a.k1 === b.k1 && a.k2 === b.k2;
/** Same behaviour on the wire: for keyboard entries key1/key2 are interchangeable slots. */
export const equivalent = (a, b) => {
  if (!a || !b || a.type !== b.type) return false;
  if (a.type !== 0) return same(a, b);
  const k = (c) => [c.k1, c.k2].filter(Boolean).sort().join(',');
  return a.mod === b.mod && k(a) === k(b);
};

/* ---------- 8051 mini interpreter for the straight-line Fn blocks ---------- */
export function runBlock(img, addr, init) {
  let pc = addr, A = 0, dptr = 0;
  const w = {};
  for (let steps = 0; steps < 80; steps++) {
    const op = img[pc];
    switch (op) {
      case 0x00: pc += 1; break;                       // NOP
      case 0xe4: A = 0; pc += 1; break;                // CLR A
      case 0x04: A = (A + 1) & 255; pc += 1; break;    // INC A
      case 0x74: A = img[pc + 1]; pc += 2; break;      // MOV A,#imm
      case 0x90: dptr = u16(img, pc + 1); pc += 3; break; // MOV DPTR,#imm16
      case 0xa3: dptr = (dptr + 1) & 0xffff; pc += 1; break; // INC DPTR
      case 0xf0:                                       // MOVX @DPTR,A
        if (dptr < XR || dptr > XR + 3) return { ok: false, why: 'writes outside f42..f45' };
        w[dptr] = A; pc += 1; break;
      case 0x02: {                                     // LJMP
        if (u16(img, pc + 1) !== FN_DEFAULT) return { ok: false, why: 'jumps elsewhere' };
        const regs = [0, 1, 2, 3].map((i) => w[XR + i]);
        return { ok: true, len: pc + 3 - addr, regs, full: regs.every((v) => v !== undefined) };
      }
      default: return { ok: false, why: 'opcode 0x' + op.toString(16) };
    }
  }
  return { ok: false, why: 'too long' };
}

/* ---------- parsing ---------- */
function readTable(img, at) {
  const entries = [];
  let p = at;
  while (!(img[p] === 0 && img[p + 1] === 0)) {
    entries.push({ val: img[p + 2], target: u16(img, p), at: p });
    p += 3;
    if (entries.length > 150 || p > FW_SIZE - 4) throw new Error('switch table runs away');
  }
  return { entries, defAt: p + 2, defTarget: u16(img, p + 2), end: p + 4 };
}

export function parse(img) {
  if (img.length !== FW_SIZE) throw new Error(`Expected ${FW_SIZE} bytes, got ${img.length}`);
  if (img[0] !== 0x02) throw new Error('Reset vector is not an LJMP: not a firmware image');
  if (!eq(img, HELPER_AT, HELPER)) throw new Error('Switch helper not found at 0x3a8c: this is a different firmware version');
  if (img[FN_DEFAULT] !== 0x30) throw new Error('Unexpected code at 0x07b2: this is a different firmware version');
  const sigs = [];
  for (let i = 0; i < 0x1000; i++) if (eq(img, i, SIG)) sigs.push(i);
  if (sigs.length !== 1) throw new Error('Fn switch signature not found exactly once (found ' + sigs.length + ')');
  const t1 = readTable(img, sigs[0] + SIG.length);
  if (t1.entries.length < 10) throw new Error('Fn switch table too small');
  let tramp = null, defaultForeign = false;
  if (t1.defTarget !== FN_DEFAULT) {
    if (eq(img, t1.defTarget, SIG)) {
      const t2 = readTable(img, t1.defTarget + SIG.length);
      tramp = { at: t1.defTarget, ...t2 };
      if (t2.defTarget !== FN_DEFAULT) defaultForeign = true;
    } else defaultForeign = true;
  }
  const keymap = [];
  for (let i = 0; i < KEYMAP_N; i++) {
    const a = KEYMAP_BASE + 4 * i;
    keymap.push({ type: img[a], mod: img[a + 1], k1: img[a + 2], k2: img[a + 3] });
  }
  if (keymap.filter((k) => k.k1 || k.mod).length < 60 || keymap.some((k) => k.type > 2)) throw new Error('Keymap table at 0x6a00 does not look right');
  // Fn layer
  const fn = new Map();
  const add = (e, src) => {
    if (fn.has(e.val)) return;
    let cfg = null, complex = false, why = '', len = 0;
    if (e.target === FN_DEFAULT) { fn.set(e.val, { val: e.val, src, target: e.target, none: true, cfg: null, complex: false, entry: e }); return; }
    const r = runBlock(img, e.target);
    if (r.ok && r.full) { cfg = { type: r.regs[0], mod: r.regs[1], k1: r.regs[2], k2: r.regs[3] }; len = r.len; }
    else { complex = true; why = r.ok ? 'partial block' : r.why; }
    fn.set(e.val, { val: e.val, src, target: e.target, none: false, cfg, complex, why, len, entry: e });
  };
  t1.entries.forEach((e) => add(e, 'table'));
  if (tramp) tramp.entries.forEach((e) => add(e, 'tramp'));
  // free-area bookkeeping
  const owned = [];
  if (tramp && !defaultForeign) owned.push([tramp.at, tramp.end]);
  for (const f of fn.values()) if (f.target >= FREE_START && f.target < FREE_END && f.cfg) owned.push([f.target, f.target + f.len]);
  let lastNz = -1;
  for (let i = FREE_START; i < FREE_END; i++) if (img[i]) lastNz = i;
  let clean = !defaultForeign;
  for (let i = FREE_START; i < FREE_END && clean; i++) if (img[i] && !owned.some(([a, b]) => i >= a && i < b)) clean = false;
  return { img, keymap, fn, t1, tramp, defaultForeign, owned, freeClean: clean, freeLastUsed: lastNz < 0 ? FREE_START : lastNz + 1 };
}

/** Run the stock logic for one physical key (base index) with Fn held; returns cfg, or null if the block is not simulable. */
export function simulateFn(img, idx) {
  const m = parse(img);
  const c = Math.floor(idx / 6), r = idx % 6;
  const base = m.keymap[idx];
  const f = m.fn.get(fnVal(c, r));
  if (!f || f.none) return { ...base };
  if (!f.cfg) return null;
  return { ...f.cfg };
}

/* ---------- block encoding & apply ---------- */
export function encodeBlock(cfg) {
  const out = [0x90, 0x0f, 0x42];
  [cfg.type, cfg.mod, cfg.k1, cfg.k2].forEach((v, i) => {
    out.push(...(v === 0 ? [0xe4] : [0x74, v]), 0xf0);
    if (i < 3) out.push(0xa3);
  });
  out.push(0x02, FN_DEFAULT >> 8, FN_DEFAULT & 255);
  return out;
}
const key = (c) => `${c.type},${c.mod},${c.k1},${c.k2}`;

/**
 * edits.base: Map(baseIdx -> cfg) ; edits.fn: Map(fnVal -> cfg | null)   (null = no special Fn behaviour)
 * Returns a new image. Only touches: keymap entries, Fn switch table targets/default pointer, and the free area.
 */
export function applyEdits(m, edits) {
  const img = Uint8Array.from(m.img);
  for (const [idx, cfg] of edits.base || []) {
    if (idx < 0 || idx >= KEYMAP_N) throw new Error('bad key index');
    const a = KEYMAP_BASE + 4 * idx;
    img[a] = cfg.type; img[a + 1] = cfg.mod; img[a + 2] = cfg.k1; img[a + 3] = cfg.k2;
  }
  const fnEdits = edits.fn || new Map();
  if (fnEdits.size === 0) return img;
  if (m.defaultForeign) throw new Error('Fn table has a foreign default target; refusing to edit the Fn layer');
  // desired state per value
  const D = new Map();                       // val -> {kind:'orig', target} | {kind:'cfg', cfg} | {kind:'none'}
  const inTable1 = new Set(m.t1.entries.map((e) => e.val));
  for (const f of m.fn.values()) {
    const relocated = f.target >= FREE_START && f.target < FREE_END;
    if (f.none) D.set(f.val, { kind: 'none' });
    else if (f.src === 'tramp' || relocated) {
      if (m.freeClean && f.cfg) D.set(f.val, { kind: 'cfg', cfg: f.cfg });
      else D.set(f.val, { kind: 'orig', target: f.target });
    } else D.set(f.val, { kind: 'orig', target: f.target });
  }
  for (const [val, cfg] of fnEdits) {
    if (val < 0 || val > 125) throw new Error('bad Fn value');
    if (cfg === null) D.set(val, { kind: 'none' });
    else D.set(val, { kind: 'cfg', cfg });
  }
  // clear our old relocated structures and allocate fresh
  let cursor;
  if (m.freeClean) { for (const [a, b] of m.owned) img.fill(0, a, b); cursor = FREE_START; }
  else cursor = m.freeLastUsed;
  const blocks = new Map();                  // cfg key -> address
  const blockFor = (cfg) => {
    const k = key(cfg);
    if (!blocks.has(k)) {
      const bytes = encodeBlock(cfg);
      if (cursor + bytes.length > FREE_END) throw new Error('Out of free flash for Fn code');
      img.set(bytes, cursor); blocks.set(k, cursor); cursor += bytes.length;
    }
    return blocks.get(k);
  };
  const trampEntries = [];
  const set16 = (a, v) => { img[a] = v >> 8; img[a + 1] = v & 255; };
  for (const e of m.t1.entries) {
    const d = D.get(e.val);
    if (d.kind === 'orig') set16(e.at, d.target);
    else if (d.kind === 'none') set16(e.at, FN_DEFAULT);
    else set16(e.at, blockFor(d.cfg));
  }
  for (const [val, d] of D) {
    if (inTable1.has(val) || d.kind === 'none') continue;
    if (d.kind === 'orig') throw new Error('Cannot keep foreign Fn block for value ' + val);
    trampEntries.push([val, blockFor(d.cfg)]);
  }
  if (trampEntries.length) {
    const len = SIG.length + 3 * trampEntries.length + 4;
    if (cursor + len > FREE_END) throw new Error('Out of free flash for the Fn switch');
    const at = cursor;
    let p = at;
    img.set(SIG, p); p += SIG.length;
    for (const [val, tgt] of trampEntries) { set16(p, tgt); img[p + 2] = val; p += 3; }
    img[p] = 0; img[p + 1] = 0; set16(p + 2, FN_DEFAULT);
    cursor += len;
    set16(m.t1.defAt, at);
  } else set16(m.t1.defAt, FN_DEFAULT);
  return img;
}

export function diffRegions(a, b) {
  const out = [];
  let s = -1;
  for (let i = 0; i <= a.length; i++) {
    const d = i < a.length && a[i] !== b[i];
    if (d && s < 0) s = i;
    if (!d && s >= 0) { out.push([s, i]); s = -1; }
  }
  return out;
}
export function regionName(addr) {
  if (addr >= KEYMAP_BASE && addr < KEYMAP_BASE + 4 * KEYMAP_N) return 'keymap';
  if (addr >= FREE_START && addr < FREE_END) return 'relocated Fn code';
  if (addr < 0x1000) return 'Fn switch table';
  return 'other';
}

/* ---------- Intel HEX ---------- */
export function parseIhex(text) {
  const out = new Uint8Array(FW_SIZE).fill(0xff);
  let high = 0, any = false;
  for (const line of text.split(/\r?\n/)) {
    const l = line.trim();
    if (!l.startsWith(':')) continue;
    const b = []; for (let i = 1; i + 1 < l.length; i += 2) b.push(parseInt(l.substr(i, 2), 16));
    if (b.reduce((s, v) => s + v, 0) & 255) throw new Error('Intel HEX checksum error');
    const n = b[0], a = (b[1] << 8) | b[2], t = b[3];
    if (t === 0) { for (let i = 0; i < n; i++) { const p = (high << 16) + a + i; if (p < FW_SIZE) out[p] = b[4 + i]; else if (b[4 + i] !== 0xff && b[4 + i] !== 0) throw new Error('HEX data beyond firmware area'); } any = true; }
    else if (t === 4) high = (b[4] << 8) | b[5];
  }
  if (!any) throw new Error('No data records in HEX file');
  return out;
}
export function toIhex(img) {
  const lines = [];
  for (let a = 0; a < img.length; a += 16) {
    const d = Array.from(img.slice(a, a + 16));
    const b = [d.length, a >> 8, a & 255, 0, ...d];
    lines.push(':' + b.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase() + ((-b.reduce((s, v) => s + v, 0)) & 255).toString(16).padStart(2, '0').toUpperCase());
  }
  lines.push(':00000001FF');
  return lines.join('\n') + '\n';
}

/* ---------- presets ---------- */
const kc = (k1, mod = 0) => ({ type: 0, mod, k1, k2: 0 });
// the four keys that carry the arrows on the stock Fn layer: [col, row, stock base, stock Fn]
const ARROW_KEYS = [[10, 4, kc(0x38), kc(0x52)], [8, 5, kc(0, 0x40), kc(0x50)], [9, 5, kc(0x65), kc(0x51)], [10, 5, kc(0, 0x10), kc(0x4f)]];
export const PRESETS = {
  stock: { name: 'Stock: arrows on Fn', blurb: '/ · R Alt · Menu · R Ctrl as printed; Fn + them = ↑ ← ↓ →' },
  arrows: { name: 'Arrows on the base layer', blurb: '/ → ↑, R Alt → ←, Menu → ↓, R Ctrl → →; the original keys move to Fn + key' },
};
/** Edits (relative to model) that make the four arrow keys behave as the preset says; no-ops are left out. */
export function presetEdits(model, id) {
  if (!PRESETS[id]) throw new Error('unknown preset ' + id);
  const base = new Map(), fn = new Map();
  for (const [c, r, stockBase, stockFn] of ARROW_KEYS) {
    const wantBase = id === 'stock' ? stockBase : stockFn, wantFn = id === 'stock' ? stockFn : stockBase;
    const idx = baseIdx(c, r), val = fnVal(c, r);
    if (!equivalent(model.keymap[idx], wantBase)) base.set(idx, { ...wantBase });
    const f = model.fn.get(val);
    if (!(f && f.cfg && equivalent(f.cfg, wantFn))) fn.set(val, { ...wantFn });
  }
  return { base, fn, keys: ARROW_KEYS.map(([c, r]) => ({ idx: baseIdx(c, r), val: fnVal(c, r) })) };
}

/** Hex of the 126-entry base keymap, as sent to the keyboard's live-override report (504 bytes). */
export function keymapHex(keymap, overrides = new Map()) {
  return keymap.map((c, i) => { const e = overrides.get(i) || c; return [e.type, e.mod, e.k1, e.k2].map((v) => v.toString(16).padStart(2, '0')).join(''); }).join('');
}
