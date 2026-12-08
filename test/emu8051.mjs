// Tiny independent 8051 emulator: only the opcodes used by the Fn dispatch path (sig code, Keil switch helper at 0x3a8c, Fn blocks).
// Used to check the *real byte-level control flow* of edited images, independent of core.js's table decoding.
export function runFn(img, startAt, val, initRegs) {
  const xram = new Map([[0xf3d, val]]);
  [0xf42, 0xf43, 0xf44, 0xf45].forEach((a, i) => xram.set(a, initRegs[i]));
  let pc = startAt, A = 0, DPL = 0, DPH = 0, R0 = 0, SP = 0x80;
  const iram = new Uint8Array(256);
  const code = (a) => img[a & 0xffff] ?? 0;
  for (let steps = 0; steps < 20000; steps++) {
    if (pc === 0x07b2) return { done: true, regs: [0xf42, 0xf43, 0xf44, 0xf45].map((a) => xram.get(a)) };
    const op = code(pc), dptr = () => (DPH << 8) | DPL;
    const rel = (o) => { const r = code(pc + o); return (r > 127 ? r - 256 : r); };
    switch (op) {
      case 0x00: pc += 1; break;
      case 0x90: DPH = code(pc + 1); DPL = code(pc + 2); pc += 3; break;
      case 0xe0: A = xram.get(dptr()) ?? 0; pc += 1; break;
      case 0xf0: xram.set(dptr(), A); pc += 1; break;
      case 0xe4: A = 0; pc += 1; break;
      case 0x04: A = (A + 1) & 255; pc += 1; break;
      case 0x74: A = code(pc + 1); pc += 2; break;
      case 0xa3: { const d = (dptr() + 1) & 0xffff; DPH = d >> 8; DPL = d & 255; pc += 1; break; }
      case 0x12: { const ret = pc + 3; iram[++SP] = ret & 255; iram[++SP] = ret >> 8; pc = (code(pc + 1) << 8) | code(pc + 2); break; }
      case 0xd0: { const d = code(pc + 1); const v = iram[SP--]; if (d === 0x83) DPH = v; else if (d === 0x82) DPL = v; else return { done: false, why: 'pop ' + d }; pc += 2; break; }
      case 0xf8: R0 = A; pc += 1; break;
      case 0x93: A = code(dptr() + A); pc += 1; break;
      case 0x70: pc += 2 + (A !== 0 ? rel(1) : 0); break;
      case 0x60: pc += 2 + (A === 0 ? rel(1) : 0); break;
      case 0x68: A ^= R0; pc += 1; break;
      case 0x80: pc += 2 + rel(1); break;
      case 0xf5: { const d = code(pc + 1); if (d === 0x82) DPL = A; else return { done: false, why: 'mov direct ' + d }; pc += 2; break; }
      case 0x88: { const d = code(pc + 1); if (d === 0x83) DPH = R0; else return { done: false, why: 'mov direct,R0 ' + d }; pc += 2; break; }
      case 0x73: pc = dptr() + A; break;
      case 0x02: pc = (code(pc + 1) << 8) | code(pc + 2); break;
      default: return { done: false, why: 'opcode 0x' + op.toString(16) + ' at 0x' + pc.toString(16) };
    }
  }
  return { done: false, why: 'step limit' };
}
