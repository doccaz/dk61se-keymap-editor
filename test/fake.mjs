// A fake keyboard/bootloader modelled on sinowisp's FakeBootloader and on real dumps:
//  - erase clears firmware area, bootloader keeps reset vector (02 f0 00)
//  - page 0 write skips the first 3 bytes
//  - reads present bytes at <size-4> as bytes 1..2 and zero there (matches the real dump: head 02 4a 9b, tail 00)
import { FW_SIZE } from '../web/core.js';
import { PAGE } from '../web/isp.js';
export class FakeBoot {
  constructor(initialDump) {
    this.flash = new Uint8Array(FW_SIZE + 4096).fill(0xff);
    this.flash.set(initialDump, 0);
    // convert dump -> physical flash layout
    this.flash[FW_SIZE - 4] = initialDump[1]; this.flash[FW_SIZE - 3] = initialDump[2];
    this.flash.set([0x02, 0xf0, 0x00], 0); this.flash[FW_SIZE - 5] = 0x02;
    this.log = []; this.rptr = 0; this.wptr = 0; this.erased = false; this.reboots = 0; this.fwEnabled = true;
  }
  async send(id, d) {
    this.log.push([id, ...d.slice(0, 5)]);
    if (id === 5) {
      const [c, lo, hi] = d; const addr = lo | (hi << 8);
      if (c === 0x45) { this.flash.fill(0xff, 0, FW_SIZE); this.flash.set([0x02, 0xf0, 0x00], 0); this.erased = true; this.fwEnabled = false; }
      else if (c === 0x57) this.wptr = addr;
      else if (c === 0x52) this.rptr = addr;
      else if (c === 0x55) { this.flash[FW_SIZE - 5] = 0x02; this.fwEnabled = true; }
      else if (c === 0x5a) { this.reboots++; throw new Error('disconnected'); }
      else throw new Error('unknown cmd ' + c);
    } else if (id === 6) {
      if (d[0] !== 0x77 || d.length !== PAGE + 1) throw new Error('bad xfer');
      const page = d.slice(1);
      const base = this.wptr; this.wptr += PAGE;
      for (let i = 0; i < PAGE; i++) { if (base === 0 && i < 3) continue; this.flash[base + i] = page[i]; }
    } else throw new Error('unknown report ' + id);
  }
  async recv(id) {
    if (id !== 6) throw new Error('unknown report');
    const out = new Uint8Array(PAGE + 1); out[0] = 0x72;
    const base = this.rptr; this.rptr += PAGE;
    for (let i = 0; i < PAGE; i++) {
      let v = this.flash[base + i], a = base + i;
      if (a === 1 || a === 2) v = this.flash[FW_SIZE - 4 + (a - 1)];
      if (a >= FW_SIZE - 5 && a <= FW_SIZE - 3) v = 0;
      out[1 + i] = v;
    }
    return out;
  }
}
