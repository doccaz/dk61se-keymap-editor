import fs from 'node:fs';
import assert from 'node:assert/strict';
import { parse, simulateFn, applyEdits, diffRegions, describe, FW_SIZE, KEYMAP_BASE, FREE_START, FREE_END, baseIdx, fnVal, LAYOUT, runBlock, encodeBlock, parseIhex, toIhex, FN_DEFAULT, presetEdits, PRESETS, equivalent, keymapHex } from '../web/core.js';
import { makeSynthImage } from './synth.mjs';
import { Isp, WebHidTransport } from '../web/isp.js';
import { FakeBoot } from './fake.mjs';
import { runFn } from './emu8051.mjs';

// Default: a synthetic image with the real firmware's structure. DK61_STOCK=<dump> runs everything on a real dump,
// DK61_KNOWN=<dump> additionally checks equivalence with a firmware that is known to work on hardware.
const loadDump = (p) => { const b = fs.readFileSync(p); return /\.(hex|ihx)$/i.test(p) ? parseIhex(b.toString('utf8')) : new Uint8Array(b).slice(0, FW_SIZE); };
const REAL = !!process.env.DK61_STOCK;
const stock = REAL ? loadDump(process.env.DK61_STOCK) : makeSynthImage();
const known = process.env.DK61_KNOWN ? loadDump(process.env.DK61_KNOWN) : null;
console.log(REAL ? 'using real dump ' + process.env.DK61_STOCK : 'using the synthetic image (set DK61_STOCK to test a real dump)');
let n = 0, skipped = 0; const t = (name, fn) => Promise.resolve().then(fn).then(() => { n++; console.log('ok  ', name); }, (e) => { console.log('FAIL', name, '\n', e); process.exitCode = 1; });

const keys = LAYOUT.flatMap(([r, row]) => row.map(([c, w, label]) => ({ c, r, label, idx: baseIdx(c, r), val: fnVal(c, r) }))).filter((k) => !(k.c === 12 && k.r === 5));
const norm = (c) => c && (c.type === 0 ? { type: 0, mod: c.mod, keys: [c.k1, c.k2].filter(Boolean).sort() } : c);   // key1/key2 are interchangeable slots
const cfg = (k1, mod = 0, type = 0, k2 = 0) => ({ type, mod, k1, k2 });

await t('layout has 60 remappable keys + Fn = 61 physical keys', () => { assert.equal(keys.length, 60); });
await t('parse stock: 126 keys, Fn cases, clean free area', () => {
  const m = parse(stock);
  assert.equal(m.keymap.length, 126); assert.ok(m.t1.entries.length >= 10); if (REAL) assert.equal(m.t1.entries.length, 50); assert.equal(m.tramp, null); assert.ok(m.freeClean);
  assert.equal(m.t1.defTarget, FN_DEFAULT);
});
await t('stock Fn layer decodes to the known arrow cases', () => {
  const m = parse(stock);
  assert.equal(describe(m.fn.get(fnVal(10, 4)).cfg), 'Up'); assert.equal(describe(m.fn.get(fnVal(8, 5)).cfg), 'Left');
  assert.equal(describe(m.fn.get(fnVal(9, 5)).cfg), 'Down'); assert.equal(describe(m.fn.get(fnVal(10, 5)).cfg), 'Right');
  const complex = [...m.fn.values()].filter((f) => f.complex).length;
  console.log('     decoded cases:', [...m.fn.values()].filter((f) => f.cfg).length, 'complex:', complex);
});
await t('stock base layer: physical keys carry their legends', () => {
  const m = parse(stock);
  const exp = { Esc: 'Esc', Tab: 'Tab', Space: 'Space', Enter: 'Enter', Bksp: 'Backspace' };
  for (const k of keys) {
    const d = describe(m.keymap[k.idx]);
    if (/^[A-Z0-9]$/.test(k.label)) assert.equal(d, k.label, `key ${k.label}`);
  }
  assert.equal(describe(m.keymap[baseIdx(0, 1)]), 'Esc');
});
if (known) await t('known-good firmware parses: base arrows, Fn originals', () => {
  const m = parse(known);
  assert.equal(describe(m.keymap[baseIdx(10, 4)]), 'Up'); assert.equal(describe(m.keymap[baseIdx(8, 5)]), 'Left');
  assert.equal(describe(m.fn.get(fnVal(10, 4)).cfg), '/'); assert.equal(describe(m.fn.get(fnVal(8, 5)).cfg), 'R Alt');
}); else skipped++;

const preset = (id = 'arrows', img = stock) => { const m = parse(img); const pe = presetEdits(m, id); return { m, edits: { base: pe.base, fn: pe.fn } }; };
await t('"arrows" preset: arrows on the base layer, originals on Fn, every other key untouched', () => {
  const { m, edits } = preset('arrows'); const out = applyEdits(m, edits); const p = parse(out);
  const want = { [baseIdx(10, 4)]: [0x52, '/'], [baseIdx(8, 5)]: [0x50, 'R Alt'], [baseIdx(9, 5)]: [0x51, 'Menu'], [baseIdx(10, 5)]: [0x4f, 'R Ctrl'] };
  for (let i = 0; i < 126; i++) {
    if (want[i]) { assert.equal(p.keymap[i].k1, want[i][0]); assert.equal(describe(simulateFn(out, i)), want[i][1]); }
    else { assert.deepEqual(p.keymap[i], m.keymap[i]); assert.deepEqual(norm(simulateFn(out, i)), norm(simulateFn(stock, i)), 'key ' + i); }
  }
});
if (known) await t('"arrows" preset is behaviourally identical to the hardware-verified firmware (every key, base + Fn)', () => {
  const { m, edits } = preset('arrows'); const out = applyEdits(m, edits);
  for (let i = 0; i < 126; i++) { assert.deepEqual(parse(out).keymap[i], parse(known).keymap[i], 'base ' + i); assert.deepEqual(norm(simulateFn(out, i)), norm(simulateFn(known, i)), 'fn ' + i); }
}); else skipped++;
await t('presets are inverses: stock -> arrows -> stock restores the original behaviour of every key', () => {
  const a = applyEdits(...Object.values(preset('arrows')));
  const { m, edits } = preset('stock', a); const b = applyEdits(m, edits);
  for (let i = 0; i < 126; i++) { assert.ok(equivalent(parse(b).keymap[i], parse(stock).keymap[i]), 'base ' + i); assert.deepEqual(norm(simulateFn(b, i)), norm(simulateFn(stock, i)), 'fn ' + i); }
  assert.ok(parse(b).freeClean);
});
await t('applying the preset that is already active changes nothing', () => {
  const { edits } = preset('stock'); assert.equal(edits.base.size, 0); assert.equal(edits.fn.size, 0);
  const a = applyEdits(...Object.values(preset('arrows'))); const again = presetEdits(parse(a), 'arrows'); assert.equal(again.base.size, 0); assert.equal(again.fn.size, 0);
});
await t('preset ids are validated', () => { assert.throws(() => presetEdits(parse(stock), 'nope')); assert.ok(PRESETS.stock && PRESETS.arrows); });
await t('preset only touches keymap, Fn table pointers and the free area', () => {
  const { m, edits } = preset(); const out = applyEdits(m, edits); const tA = m.t1.entries[0].at, tB = m.t1.defAt + 2;
  for (const [a, b] of diffRegions(stock, out)) {
    for (let i = a; i < b; i++) {
      const ok = (i >= KEYMAP_BASE && i < KEYMAP_BASE + 504) || (i >= FREE_START && i < FREE_END) || (i >= tA && i < tB);
      assert.ok(ok, 'unexpected change at 0x' + i.toString(16));
    }
  }
  assert.equal(out.length, FW_SIZE);
});
await t('Fn edit is idempotent and re-editing reuses free space (clean rebuild)', () => {
  const { m, edits } = preset(); const o1 = applyEdits(m, edits);
  const m2 = parse(o1); assert.ok(m2.freeClean);
  const o2 = applyEdits(m2, { base: new Map(), fn: new Map([[fnVal(10, 4), cfg(0x38)]]) });
  assert.deepEqual(o1, o2);
  const o3 = applyEdits(parse(o2), { base: new Map(), fn: new Map([[fnVal(10, 4), cfg(0x2a)]]) });
  assert.equal(describe(parse(o3).fn.get(fnVal(10, 4)).cfg), 'Backspace');
  for (const [v, w] of [[8, 5], [9, 5], [10, 5]]) assert.deepEqual(parse(o3).fn.get(fnVal(v, w)).cfg, parse(o1).fn.get(fnVal(v, w)).cfg);
});
await t('adding Fn mappings for keys without a case uses the second-level switch', () => {
  const m = parse(stock);
  const v = fnVal(0, 3), v2 = fnVal(13, 3);   // Caps, Enter: no Fn case in stock
  assert.ok(!m.fn.has(v) && !m.fn.has(v2));
  const out = applyEdits(m, { base: new Map(), fn: new Map([[v, cfg(0x2a)], [v2, cfg(0x4c)]]) });
  const p = parse(out); assert.ok(p.tramp); assert.equal(describe(p.fn.get(v).cfg), 'Backspace');
  assert.equal(simulateFn(out, baseIdx(0, 3)).k1, 0x2a); assert.equal(simulateFn(out, baseIdx(13, 3)).k1, 0x4c);
  // everything else unchanged semantically
  for (let i = 0; i < 126; i++) { if (i === baseIdx(0, 3) || i === baseIdx(13, 3)) continue; assert.deepEqual(simulateFn(out, i), simulateFn(stock, i), 'key ' + i); }
  // and back
  const back = applyEdits(parse(out), { base: new Map(), fn: new Map([[v, null], [v2, null]]) });
  assert.equal(parse(back).tramp, null);
  assert.ok(back.slice(FREE_START, FREE_END).every((b) => b === 0), 'stale relocated code left behind');
  assert.deepEqual(back, stock, 'removing all edits restores the stock image exactly');
  for (let i = 0; i < 126; i++) assert.deepEqual(simulateFn(back, i), simulateFn(stock, i), 'key ' + i);
});
await t('removing a stock Fn case makes Fn+key behave as the base key', () => {
  const m = parse(stock); const out = applyEdits(m, { base: new Map(), fn: new Map([[fnVal(10, 4), null]]) });
  assert.deepEqual(simulateFn(out, baseIdx(10, 4)), m.keymap[baseIdx(10, 4)]);
});
await t('encodeBlock round-trips through the interpreter for random configs', () => {
  for (let i = 0; i < 500; i++) {
    const c = { type: i % 3, mod: (i * 37) & 255, k1: (i * 91) & 255, k2: i % 5 ? 0 : (i * 13) & 255 };
    const img = new Uint8Array(FW_SIZE); img.set(encodeBlock(c), 0x6400);
    const r = runBlock(img, 0x6400);
    assert.ok(r.ok && r.full); assert.deepEqual(r.regs, [c.type, c.mod, c.k1, c.k2]);
    assert.ok(encodeBlock(c).length <= 21);
  }
});
await t('refuses foreign images / wrong sizes', () => {
  assert.throws(() => parse(new Uint8Array(100)));
  const bad = Uint8Array.from(stock); bad[0x3a8c] = 0; assert.throws(() => parse(bad), /different firmware/);
  const bad2 = Uint8Array.from(stock); bad2[0x6500] = 0x77; // foreign data in free area -> not clean, edits append after it
  const m = parse(bad2); assert.ok(!m.freeClean);
  const out = applyEdits(m, { base: new Map(), fn: new Map([[fnVal(10, 4), cfg(0x38)]]) });
  assert.equal(out[0x6500], 0x77); assert.equal(describe(parse(out).fn.get(fnVal(10, 4)).cfg), '/');
});
await t('intel hex round trip (and byte-identical to sinowisp output when a real hex is given)', () => {
  assert.deepEqual(parseIhex(toIhex(stock)), stock);
  if (process.env.DK61_STOCK && /\.hex$/i.test(process.env.DK61_STOCK)) assert.equal(toIhex(stock), fs.readFileSync(process.env.DK61_STOCK, 'utf8'));
  assert.throws(() => parseIhex(toIhex(stock).replace(/^:10000000../m, ':10000000FF')), /checksum/);
});

/* ---------- byte-level control flow, independent of core.js's decoder ---------- */
const emuAll = (img) => {
  const m = parse(img); const sig = m.t1.entries[0].at - 7; const res = [];
  for (const k of keys) { const base = m.keymap[k.idx]; res.push([k, runFn(img, sig, k.val, [base.type, base.mod, base.k1, base.k2])]); }
  return res;
};
const emuEq = (img, label) => {
  let compared = 0;
  for (const [k, r] of emuAll(img)) {
    const sim = simulateFn(img, k.idx);
    if (sim === null) { assert.ok(!r.done || true); continue; }          // stock "complex" blocks (LED/mode logic) are not emulated
    assert.ok(r.done, `${label}: emulator did not finish for ${k.label}: ${r.why}`);
    assert.deepEqual(norm({ type: r.regs[0], mod: r.regs[1], k1: r.regs[2], k2: r.regs[3] }), norm(sim), `${label}: ${k.label}`); compared++;
  }
  return compared;
};
await t('emulating the actual bytes (helper + blocks) agrees with the decoder: stock', () => { console.log('     keys compared:', emuEq(stock, 'stock')); });
if (known) await t('emulating the bytes agrees: hardware-verified firmware', () => { emuEq(known, 'known'); }); else skipped++;
await t('emulating the actual bytes agrees: preset, in-place retargeted blocks', () => { const { m, edits } = preset(); emuEq(applyEdits(m, edits), 'preset'); });
await t('emulating the actual bytes agrees: second-level switch (trampoline) incl. fallthrough to default', () => {
  const m = parse(stock);
  const out = applyEdits(m, { base: new Map(), fn: new Map([[fnVal(0, 3), cfg(0x2a)], [fnVal(13, 3), cfg(0x4c, 0x02)], [fnVal(1, 1), cfg(0x35)]]) });
  assert.ok(parse(out).tramp);
  const n1 = emuEq(out, 'tramp'); assert.ok(n1 > 40, 'compared ' + n1);
  const byKey = Object.fromEntries(emuAll(out).map(([k, r]) => [k.label + k.idx, r]));
  assert.deepEqual(byKey['Caps' + baseIdx(0, 3)].regs, [0, 0, 0x2a, 0]);
  assert.deepEqual(byKey['Enter' + baseIdx(13, 3)].regs, [0, 0x02, 0x4c, 0]);
});
await t('random edit fuzz: every result parses, stays in bounds, and emulates to the intended mapping', () => {
  let seed = 12345; const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  for (let round = 0; round < 60; round++) {
    const fnE = new Map(), want = new Map();
    for (let i = 0; i < 1 + rnd(12); i++) { const k = keys[rnd(keys.length)]; const none = rnd(5) === 0; const c = cfg(4 + rnd(100), rnd(4) ? 0 : 1 << rnd(8)); fnE.set(k.val, none ? null : c); want.set(k.idx, none ? 'none' : c); }
    const baseE = new Map(); for (let i = 0; i < rnd(6); i++) baseE.set(keys[rnd(keys.length)].idx, cfg(4 + rnd(100)));
    const m = parse(stock); let out;
    try { out = applyEdits(m, { base: baseE, fn: fnE }); } catch (e) { assert.fail('apply threw ' + e.message); }
    const p = parse(out); assert.ok(p.freeClean);
    for (const [i, bc] of baseE) assert.deepEqual(p.keymap[i], bc);
    for (const [i, w] of want) {
      const k = keys.find((x) => x.idx === i); const base = p.keymap[i];
      const r = runFn(out, parse(out).t1.entries[0].at - 7, k.val, [base.type, base.mod, base.k1, base.k2]);
      assert.ok(r.done, r.why);
      const expect = w === 'none' ? base : w;
      assert.deepEqual(norm({ type: r.regs[0], mod: r.regs[1], k1: r.regs[2], k2: r.regs[3] }), norm(expect), 'round ' + round + ' key ' + k.label);
    }
    // untouched keys keep stock behaviour
    for (const k of keys) if (!want.has(k.idx) && !baseE.has(k.idx)) { const a = simulateFn(out, k.idx), b = simulateFn(stock, k.idx); assert.deepEqual(a, b, 'key ' + k.label); }
    for (let a = 0; a < FW_SIZE; a++) if (out[a] !== stock[a]) { const ok = (a >= KEYMAP_BASE && a < KEYMAP_BASE + 504) || (a >= FREE_START && a < FREE_END) || (a >= m.t1.entries[0].at && a < m.t1.defAt + 2); assert.ok(ok, 'stray write 0x' + a.toString(16)); }
  }
});

await t('live-preview table: keymapHex is exactly the 504-byte flash keymap, with overrides applied', () => {
  const m = parse(stock);
  assert.equal(keymapHex(m.keymap), Buffer.from(stock.slice(KEYMAP_BASE, KEYMAP_BASE + 504)).toString('hex'));
  const hex = keymapHex(m.keymap, new Map([[baseIdx(1, 4), cfg(0x1b)]]));
  assert.equal(hex.length, 1008);
  const out = Buffer.from(hex, 'hex'); const i = baseIdx(1, 4) * 4;
  assert.deepEqual([...out.slice(i, i + 4)], [0, 0, 0x1b, 0]);
  const same = Buffer.from(keymapHex(m.keymap), 'hex'); out.fill(0, i, i + 4); same.fill(0, i, i + 4); assert.deepEqual(out, same);
});

/* ---------- ISP protocol against the fake bootloader ---------- */
const mk = (dump) => { const fake = new FakeBoot(dump); const isp = new Isp(fake, { settle: 0 }); return { fake, isp }; };
await t('read cycle returns exactly the dump, command sequence matches sinowisp', async () => {
  const { fake, isp } = mk(stock);
  const fw = await isp.readCycle();
  assert.deepEqual(fw, stock);
  assert.deepEqual(fake.log.filter((l) => l[0] === 5).map((l) => [l[1], l[2], l[3]]), [[0x55, 0, 0], [0x52, 0, 0], [0x5a, 0, 0]]);
  assert.equal(fake.reboots, 1);
});
await t('write cycle: erase, write, readback-verify, enable, reboot; flash ends up correct', async () => {
  const { m, edits } = preset(); const out = applyEdits(m, edits);
  const { fake, isp } = mk(stock);
  await isp.writeCycle(out);
  assert.deepEqual(fake.log.filter((l) => l[0] === 5).map((l) => l[1]), [0x45, 0x57, 0x52, 0x55, 0x5a]);
  assert.deepEqual(fake.flash.slice(3, FW_SIZE - 5), out.slice(3, FW_SIZE - 5));
  assert.deepEqual([...fake.flash.slice(0, 3)], [0x02, 0xf0, 0x00]);            // bootloader keeps reset vector
  assert.deepEqual([...fake.flash.slice(FW_SIZE - 5, FW_SIZE - 2)], [0x02, out[1], out[2]]); // firmware enabled via relocated vector
  const again = await new Isp(fake, { settle: 0 }).readCycle();
  assert.deepEqual(again, out);
});
await t('write cycle detects a corrupted read-back and does NOT enable/reboot', async () => {
  const { fake, isp } = mk(stock);
  const orig = fake.recv.bind(fake); let calls = 0;
  fake.recv = async (id) => { const r = await orig(id); if (++calls === 5) r[100] ^= 0xff; return r; };
  await assert.rejects(isp.writeCycle(Uint8Array.from(stock)), /VERIFY FAILED/);
  assert.ok(!fake.log.some((l) => l[0] === 5 && (l[1] === 0x55 || l[1] === 0x5a)), 'must not enable or reboot');
});
console.log(`\n${n} tests passed, ${skipped} skipped${process.exitCode ? ' (WITH FAILURES)' : ''}`);
