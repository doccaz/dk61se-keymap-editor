<p align="center">
  <img src="docs/images/banner.svg" alt="DK61SE Keymap Editor: arrows on the base layer, Fn layer fully editable, flash from your browser" width="100%">
</p>

<p align="center">
  <a href="https://github.com/doccaz/dk61se-keymap-editor/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/doccaz/dk61se-keymap-editor/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="licence: Apache-2.0" src="https://img.shields.io/badge/licence-Apache--2.0-blue"></a>
  <img alt="status: early" src="https://img.shields.io/badge/status-early-orange">
  <img alt="tested on Linux" src="https://img.shields.io/badge/tested%20on-Linux-informational?logo=linux&logoColor=white">
  <img alt="no dependencies" src="https://img.shields.io/badge/runtime%20deps-none-brightgreen">
</p>

<p align="center">
  <b>Remap the Dierya DK61SE without QMK and without the Windows-only driver.</b><br>
  Put the arrow keys on the base layer (or anywhere), edit the Fn layer, and flash from a web page.
</p>

<p align="center">
  <img src="docs/images/editor.png" alt="The editor: a 61-key layout with the normal and Fn function of every key, and the two layer editors for the selected key" width="80%">
</p>

## Why

The DK61SE is a cheap, nice 60% keyboard with one annoying habit: the **arrow keys only exist on the Fn layer**
(`Fn + / ← ↓ →`), and the only remapper is a Windows driver. The MCU is a Sinowealth 8051-family part that QMK doesn't
support, so the realistic way to change the layout is to patch the firmware. This project documents that firmware and
wraps the patching in an editor that can't easily hurt you: it validates the image, shows exactly which bytes change,
makes you take a backup and verifies every flash by reading it back.

<p align="center">
  <img src="docs/images/keyboard.jpg" alt="The Dierya DK61SE: a white 61-key keyboard with the Fn-layer functions printed on the front of the keys" width="85%"><br>
  <sub>The DK61SE. The arrows are printed on the front of <code>/</code>, <code>R Alt</code>, <code>Menu</code> and <code>R Ctrl</code>: they only work with <b>Fn</b>.</sub>
</p>

## What it does

- 🎹 **Edit the base layer**: any key → any keyboard key, modifier combination or media key (volume, play/pause, mail, calculator…).
- 🔀 **Edit the Fn layer**: change what `Fn + key` does, give Fn mappings to keys that have none, or turn them off.
  Stock keys with special logic (lighting, Win-lock, Mac/Win mode) are kept unless you replace them.
- ⚡ **Two presets**: *Stock* (arrows on Fn) and **Arrows on the base layer** (`/ → ↑`, `R Alt → ←`, `Menu → ↓`,
  `R Ctrl → →`, the original keys move to `Fn + key`). Switch back and forth any time.
- 👀 **Live preview, no flashing**: tick *Live preview* and the keyboard types your normal-layer edits immediately (through
  the firmware's own RAM keymap override, vendor report 9). Nothing is written to flash; unticking it or unplugging the
  keyboard undoes it. Fn-layer edits can't be previewed. Try a layout for a day, then flash it.
- 🔍 **Review before flashing**: every change listed, plus the exact byte counts per region; everything else stays
  byte-for-byte identical.
- 🛟 **Safe flashing**: reads the firmware first, offers a backup, refuses unknown firmware, verifies the write by reading
  it back, and only then enables and reboots. A failed verify leaves the keyboard in its bootloader so you can reflash the backup.
- 🧪 **Tested without hardware**: an independent 8051 emulator runs the actual bytes of the Fn dispatch path for every key,
  plus fuzzing and a fake bootloader (see [Tests](#tests)).

## Quick start (Linux)

1. Install [sinowisp](https://github.com/karstx/sinowisp) (the flasher that does the USB work):
   `cargo install sinowisp`
2. Let your user open the keyboard (and its bootloader) without root, then replug it:
   ```
   sudo cp udev/70-dk61se.rules /etc/udev/rules.d/
   sudo udevadm control --reload && sudo udevadm trigger
   ```
3. Start the editor and open the URL it prints (it contains a one-time token):
   ```
   ./serve.sh
   ```
4. **Read from keyboard** → pick a preset or click keys (tick **Live preview** to try normal-layer changes right away) →
   **Download backup** → tick the confirmation → **Flash**.

No keyboard at hand? Open a `.hex` dump in the page (or just click around) to explore offline.

> The keyboard disappears for a few seconds while it is in its bootloader (that's normal). If anything ever goes wrong
> it stays in the bootloader, and **Read / Flash** work from there.

## How it works (short version)

The firmware keeps the base keymap as 126 four-byte entries and implements the Fn layer as a C `switch` whose cases
fill in the same four fields. The editor edits those entries, re-points or adds `switch` cases (new code goes into
unused flash), and flashes through the Sinowealth ISP bootloader. Details, addresses and the protocol are in
[docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md).

**Why a local helper and not "just WebHID"?** In bootloader mode the keyboard's USB interface has no interrupt endpoint,
so Linux never creates a `/dev/hidraw` node for it and browsers cannot open it (WebUSB refuses HID-class interfaces
too). `serve.sh` therefore starts a small localhost-only helper (`bridge.py`, Python standard library, token-protected)
that runs sinowisp, and the page talks to the helper.

## Supported hardware

| | |
|---|---|
| Keyboard | Dierya **DK61SE**, PCB `DK61SE-BYK901 REV:2.0` (2024/03/29), USB `258a:013b` |
| MCU | marked `BYK909` (Sinowealth 8051 family) |
| Tested on | Linux (openSUSE Tumbleweed), Chrome, sinowisp 2.x, one keyboard |

<table align="center">
  <tr>
    <td align="center"><img src="docs/images/label.jpg" alt="The label on the underside: DIERYA DK61SE mechanical keyboard" width="320"><br><sub>Label on the underside</sub></td>
    <td align="center"><img src="docs/images/chip.jpg" alt="Close-up of the MCU, marked BYK909, next to the VDD and GND pads" width="320"><br><sub>The MCU, marked <code>BYK909</code></sub></td>
  </tr>
  <tr>
    <td colspan="2" align="center"><img src="docs/images/pcb.jpg" alt="The PCB, silkscreen DK61SE-BYK901 REV:2.0 2024/03/29, with the MCU at U1 and a six-pin header at J1" width="660"><br><sub>PCB <code>DK61SE-BYK901 REV:2.0</code> (2024/03/29): MCU at U1, six-pin header at J1</sub></td>
  </tr>
</table>

Other Dierya/Sinowealth boards use different firmware layouts; the editor refuses anything it doesn't recognise.
If you have another one, an issue with the USB IDs, PCB markings and a look at `docs/HOW-IT-WORKS.md` is the way to start.

## Tests

```
node test/test.mjs
```
Runs on a synthetic firmware image with the same structure as the real one (no vendor data in the repo). Set
`DK61_STOCK=<your own dump>` to run the same suite on a real dump. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Status and limits

- Early. The firmware layout was reverse-engineered from a single board/firmware version.
- Reading through the page was verified end-to-end on real hardware. Writing uses the same `sinowisp write` that was used
  to flash the author's keyboard from the command line; the final "write from the page" click is covered by tests against
  a fake bootloader but has had little hardware mileage. Keep the backup.
- The `web/isp.js` WebHID transport is only used when no helper is found and is untested on hardware.
- The manufacturer's own remap channel (HID feature reports 9–12) is not decoded; see the notes.

## Disclaimer

Unofficial, unaffiliated with Dierya or Sinowealth. Flashing firmware can brick a device; you do it at your own risk.
The repository contains no vendor firmware: you read your own keyboard's.

## Credits

[sinowisp](https://github.com/karstx/sinowisp) by Karolis Stasaitis (the ISP tool and protocol work this builds on, and
@gashtaan's discovery of how the bootloader enables the firmware), Ghidra for the 8051 analysis.

## Licence

[Apache-2.0](LICENSE). REUSE-compliant.
