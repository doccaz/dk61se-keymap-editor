// A synthetic firmware image with the same *structure* as the real DK61SE firmware (reset vector, Keil switch helper,
// Fn switch table + case blocks, 126-entry keymap), so the test-suite runs without any vendor firmware in the repo.
// Set DK61_STOCK=/path/to/your/own/dump.bin|.hex to run the same tests against a real dump.
import { FW_SIZE, KEYMAP_BASE, LAYOUT, baseIdx, fnVal } from '../web/core.js';

// Keil C51 "switch" runtime helper (?C?CCASE-style), as found at 0x3a8c in the real firmware.
const HELPER = [0xd0, 0x83, 0xd0, 0x82, 0xf8, 0xe4, 0x93, 0x70, 0x12, 0x74, 0x01, 0x93, 0x70, 0x0d, 0xa3, 0xa3, 0x93, 0xf8, 0x74, 0x01, 0x93, 0xf5, 0x82, 0x88, 0x83, 0xe4, 0x73, 0x74, 0x02, 0x93, 0x68, 0x60, 0xef, 0xa3, 0xa3, 0xa3, 0x80, 0xdf];
const HID = { Esc: 0x29, Bksp: 0x2a, Tab: 0x2b, Space: 0x2c, '-': 0x2d, '=': 0x2e, '[': 0x2f, ']': 0x30, '\\': 0x31, ';': 0x33, "'": 0x34, ',': 0x36, '.': 0x37, '/': 0x38, Caps: 0x39, Enter: 0x28, Menu: 0x65 };
const MOD = { 'L Ctrl': 0x01, 'L Shift': 0x02, 'L Alt': 0x04, 'L Win': 0x08, 'R Ctrl': 0x10, 'R Shift': 0x20, 'R Alt': 0x40 };
const hid = (l) => HID[l] ?? (/^[A-Z]$/.test(l) ? 0x04 + l.charCodeAt(0) - 65 : /^[1-9]$/.test(l) ? 0x1d + +l : l === '0' ? 0x27 : 0);

// stock-style case block: clear f44,f43,f42, set f45 = key, jump to the common continuation 0x07b2
const stockBlock = (k) => [0xe4, 0x90, 0x0f, 0x44, 0xf0, 0x90, 0x0f, 0x43, 0xf0, 0x90, 0x0f, 0x42, 0xf0, 0x90, 0x0f, 0x45, 0x74, k, 0xf0, 0x02, 0x07, 0xb2];
const consumerBlock = (u) => [0x90, 0x0f, 0x42, 0x74, 0x01, 0xf0, 0xe4, 0xa3, 0xf0, 0xa3, 0x74, u >> 8, 0xf0, 0xa3, 0x74, u & 255, 0xf0, 0x02, 0x07, 0xb2];
const complexBlock = [0xd2, 0x3a, 0x02, 0x07, 0xb2];          // SETB bit; LJMP: logic the editor must not pretend to understand

export function makeSynthImage() {
  const img = new Uint8Array(FW_SIZE);
  img.set([0x02, 0x4a, 0x9b], 0);
  img.set(HELPER, 0x3a8c);
  img[0x7b2] = 0x30;
  // base layer
  const put = (idx, mod, k1) => img.set([0, mod, k1, 0], KEYMAP_BASE + 4 * idx);
  for (const [r, row] of LAYOUT) for (const [c, , label] of row) if (!(c === 12 && r === 5)) put(baseIdx(c, r), MOD[label] ?? 0, hid(label));
  for (let c = 1; c <= 13; c++) put(baseIdx(c, 0), 0, c === 1 ? 0x29 : 0x39 + (c - 1));   // F-row positions of the full-size matrix
  // Fn layer
  const cases = new Map();
  cases.set(fnVal(10, 4), stockBlock(0x52)); cases.set(fnVal(8, 5), stockBlock(0x50)); cases.set(fnVal(9, 5), stockBlock(0x51)); cases.set(fnVal(10, 5), stockBlock(0x4f));
  for (let c = 1; c <= 10; c++) cases.set(fnVal(c, 1), stockBlock(0x39 + c));                  // Fn+1..0 = F1..F10
  cases.set(fnVal(5, 3), consumerBlock(0x00e9));                                               // Fn+G = Volume Up
  cases.set(fnVal(1, 5), complexBlock);                                                        // Fn+Win = "lock" logic
  const SIG = [0x90, 0x0f, 0x3d, 0xe0, 0x12, 0x3a, 0x8c];
  img.set(SIG, 0x124);
  let p = 0x12b, code = 0x400;
  for (const [val, bytes] of [...cases].sort((a, b) => a[0] - b[0])) {
    img.set([code >> 8, code & 255, val], p); p += 3;
    img.set(bytes, code); code += bytes.length;
  }
  img.set([0, 0, 0x07, 0xb2], p);
  return img;
}
