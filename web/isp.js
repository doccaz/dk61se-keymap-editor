// Sinowealth ISP protocol (same as sinowisp, https://github.com/karstx/sinowisp), over an abstract transport:
//   transport.send(reportId, Uint8Array dataWithoutId)      -> feature report out
//   transport.recv(reportId)                                -> Uint8Array dataWithoutId (feature report in)
import { FW_SIZE } from './core.js';

export const PAGE = 2048;
export const NORMAL = { vendorId: 0x258a, productId: 0x013b };
export const ISP_IDS = [{ vendorId: 0x0603, productId: 0x1020 }, { vendorId: 0x0603, productId: 0x1021 }];
const R_CMD = 5, R_XFER = 6;
const CMD = { enableFw: 0x55, initRead: 0x52, initWrite: 0x57, erase: 0x45, reboot: 0x5a, enterIsp: 0x75 };
const XFER_READ = 0x72, XFER_WRITE = 0x77;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Isp {
  constructor(tr, { settle = 2000, log = () => {}, progress = () => {} } = {}) { this.tr = tr; this.settle = settle; this.log = log; this.progress = progress; }
  cmd(c, addr = 0) { return this.tr.send(R_CMD, Uint8Array.of(c, addr & 255, addr >> 8, 0, 0)); }
  async readPage() {
    const d = await this.tr.recv(R_XFER);
    if (d.length < PAGE + 1 || d[0] !== XFER_READ) throw new Error('Bad read-page response');
    return d.slice(1, 1 + PAGE);
  }
  async writePage(page) {
    if (page.length !== PAGE) throw new Error('page size');
    const d = new Uint8Array(PAGE + 1); d[0] = XFER_WRITE; d.set(page, 1);
    await this.tr.send(R_XFER, d);
  }
  async readAll(start = 0, length = FW_SIZE) {
    await this.cmd(CMD.initRead, start);
    const out = new Uint8Array(length);
    for (let i = 0; i < length / PAGE; i++) { out.set(await this.readPage(), i * PAGE); this.progress('read', i + 1, length / PAGE); }
    return out;
  }
  async reboot() {
    this.log('Rebooting keyboard…');
    try { await this.cmd(CMD.reboot); } catch (e) { /* the device drops off the bus; expected */ }
    await sleep(this.settle);
  }
  /** Read the firmware (like sinowisp read). Leaves the keyboard rebooted into normal mode. */
  async readCycle() {
    this.log('Enabling firmware…'); await this.cmd(CMD.enableFw);
    this.log('Reading flash…');
    const fw = await this.readAll();
    await this.reboot();
    return fw;
  }
  /** Erase, write, verify, enable, reboot (like sinowisp write). `image` is the ISP-form dump (as read). */
  async writeCycle(image) {
    if (image.length !== FW_SIZE) throw new Error('image size');
    const fw = Uint8Array.from(image);
    fw.copyWithin(FW_SIZE - 4, 1, 3);                 // reset vector is stored at <size-4> by the bootloader
    this.log('Erasing…'); await this.cmd(CMD.erase); await sleep(this.settle);
    this.log('Writing…'); await this.cmd(CMD.initWrite, 0);
    for (let i = 0; i < FW_SIZE / PAGE; i++) { await this.writePage(fw.subarray(i * PAGE, (i + 1) * PAGE)); this.progress('write', i + 1, FW_SIZE / PAGE); }
    fw.fill(0, FW_SIZE - 4, FW_SIZE - 2);
    this.log('Reading back…');
    const back = await this.readAll();
    this.log('Verifying…');
    for (let i = 0; i < FW_SIZE; i++) if (back[i] !== fw[i]) throw new Error('VERIFY FAILED at 0x' + i.toString(16) + ' — do NOT reboot; retry the write');
    this.log('Verified OK. Enabling firmware…'); await this.cmd(CMD.enableFw);
    await this.reboot();
  }
}

/* ---------- WebHID transport ---------- */
export class WebHidTransport {
  constructor(dev) { this.dev = dev; }
  async open() { if (!this.dev.opened) await this.dev.open(); return this; }
  async send(id, data) { await this.dev.sendFeatureReport(id, data); }
  async recv(id) { const v = await this.dev.receiveFeatureReport(id); return new Uint8Array(v.buffer, v.byteOffset, v.byteLength).slice(); }
  async close() { try { await this.dev.close(); } catch (e) { /* ignore */ } }
}
export const hasFeature = (dev, id) => dev.collections.some((c) => (c.featureReports || []).some((r) => r.reportId === id));
export async function enterIsp(tr) {
  try { await tr.send(R_CMD, Uint8Array.of(CMD.enterIsp, 0, 0, 0, 0)); } catch (e) { /* device re-enumerates; expected */ }
}
