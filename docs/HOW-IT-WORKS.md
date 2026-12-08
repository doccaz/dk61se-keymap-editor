# How it works

Findings from reverse-engineering the stock firmware of the Dierya DK61SE (PCB `DK61SE-BYK901 REV:2.0`, MCU marked
`BYK909`, a Sinowealth 8051-family part; USB `258a:013b`). Everything here was derived from a firmware dump read with
[sinowisp](https://github.com/karstx/sinowisp) and disassembled in Ghidra (language `8051:BE:16:default`). Addresses
are code-space addresses in the 28 KiB application image (`28672` bytes); the bootloader occupies the 4 KiB after it.
Other firmware versions will differ, which is why the editor refuses images it doesn't recognise.

## Memory map (application image)

| Address | What |
|---|---|
| `0x0000` | reset vector (`LJMP`) |
| `0x0124` | `MOV DPTR,#0f3d; MOVX A,@DPTR; LCALL 3a8c` — the **Fn switch**, followed by its inline case table |
| `0x012B` | case table: 3-byte entries `[target_hi, target_lo, value]`, then `00 00`, then the default target (`0x07B2`) |
| `0x07B2` | common continuation after a case ran (reports the key described by the XRAM scratch, see below) |
| `0x3A8C` | the Keil C51 `switch` helper (pops the return address, scans the inline table, jumps) |
| `0x6400–0x69FF` | unused flash (zeros): the editor puts relocated Fn code here |
| `0x6A00–0x6BF7` | **base keymap**: 126 entries × 4 bytes |
| `0x6D7A…` | saved settings (marker `0xAA`, then lighting/mode bytes the firmware rewrites itself) |

## The matrix

The firmware scans a 21 × 6 matrix (the full-size 104-key layout); the 61-key board uses columns 0–13 and rows 1–5
(row 0 is the F-key row that doesn't exist physically). A key's **base index** is `col*6 + row`; its **Fn value** is
`row*21 + col`. The Fn key itself is at column 12, row 5 and is handled in the scan loop (it sets a flag), so it is
not remappable.

## Base layer

126 × `[type, modifiers, key1, key2]` at `0x6A00 + 4*index`:

- `type 0` — keyboard: `modifiers` is the HID modifier bitmask (L/R Ctrl, Shift, Alt, Win), `key1`/`key2` are HID
  usages (interchangeable slots);
- `type 1` — consumer control: `(key1 << 8) | key2` is the 16-bit usage (e.g. `0x00E9` Volume Up);
- `type 2` — other / special (left alone by the editor).

## Fn layer

When Fn is held, the per-key handler runs the switch above on the key's Fn value. Each case is a small block that
writes the four fields to XRAM `0xF42..0xF45` (`type, modifiers, key1, key2`) and jumps to `0x07B2`, e.g. stock
"Fn + `/` = Up" is `clear f44; clear f43; clear f42; f45 = 0x52; LJMP 07b2`. Keys without a case behave like the base key.
Some stock cases contain real logic (lighting, Win-lock, Mac/Win mode…); the editor decodes only the straight-line
blocks and keeps the rest untouched unless you replace them.

## What the editor changes

- **Base layer edits** overwrite the 4-byte entry.
- **Fn edits** write a canonical block (≤ 21 bytes) into the unused flash and re-point the table entry at it; "Same as
  normal press" re-points it at `0x07B2`.
- **Keys with no stock case** get a second-level switch placed in the free area and chained from the original default
  target (the table has no room to grow in place). The trampoline reloads the Fn value from XRAM and calls the same helper.
- On a re-edit, the editor rebuilds its own relocated structures from scratch (only if it can account for every
  non-zero byte in the free area; otherwise it appends after unknown data).

The test-suite runs the *actual bytes* — the real helper plus the generated blocks — in a small independent 8051
emulator and compares the result with the decoder for every key.

## Flashing (ISP) protocol

Same protocol as sinowisp. Feature report 5 carries 6-byte commands `[5, cmd, addr_lo, addr_hi, 0, 0]`; report 6
carries 2 KiB pages (`[6, 0x72|0x77, data…]`).

| cmd | meaning |
|---|---|
| `0x75` | (normal mode) re-enumerate as the bootloader `0603:1020` |
| `0x55` | enable firmware (writes `LJMP` at `size-5`) |
| `0x52` / `0x57` | set read / write address |
| `0x45` | erase (needs ~2 s) |
| `0x5A` | reboot into the application |

Quirk: the bootloader keeps the reset vector; bytes 1–2 of the image are stored at `size-4` and presented there
again on read, so images are exchanged in the "dump" form and `size-5…size-3` read as zero.

### Why a local helper instead of WebHID

In bootloader mode the HID interface has no interrupt endpoint, so Linux logs `usbhid: couldn't find an input
interrupt endpoint` and never creates a `/dev/hidraw` node. WebHID only sees hidraw nodes and WebUSB blocks HID-class
interfaces, so a browser can't reach the bootloader on Linux. `bridge.py` runs sinowisp (raw USB) instead. `web/isp.js`
contains the same protocol over WebHID for platforms where the OS binds the bootloader; it is untested on hardware.

### The vendor feature reports (application mode, interface 1)

The application's HID descriptor exposes vendor feature reports 5, 9, 10, 11 and 12. Findings (reports 9 and 10 were
confirmed on hardware, the rest from the disassembly):

| Report | Size | Direction | What it does |
|---|---|---|---|
| 5 | 5 | set | command byte; `0x75` makes the application jump to the bootloader. |
| 9 | 504 | get / set | **live keymap override in RAM**: 126 × `[type, modifiers, key1, key2]`, same layout and index (`col*6+row`) as the flash table. A write takes effect immediately and is *volatile*: the flash is untouched and the table is zeroed again by a reboot. Verified: writing a copy of the keymap with `Z` changed to `X` made `Z` type `x`. |
| 10 | 41 | get / set | lighting/mode settings (effect and parameters); mirrors the saved-settings page at `0x6D7A`. |
| 11 | 126 | set | one byte per key, probably per-key lighting. Not decoded. |
| 12 | 1920 | set | not decoded (macros / animations?). |

The editor's **Live preview** uses report 9: it sends the working keymap (504 bytes), reads it back to verify, and restores
the stored table when switched off. The permanent keymap (flash `0x6A00`) can only be changed through the ISP bootloader; report 9 gives a no-flash,
non-persistent way to try a layout. Behaviour tested on hardware: a normal press follows the RAM table; `Fn + key` runs the key's Fn case if it has one
(the case writes its own fields, so it *ignores* the RAM table), and falls through to the base entry, hence the RAM
table, if it has none; an all-zero entry **disables** the key (there is no fall-back to flash for individual entries).
So the editor sends complete tables, and Fn-layer edits can only be tried by flashing. Still open: whether the vendor
tool re-sends its table on every start.

## Reproducing the analysis

```
sinowisp read -d dierya-dk68se stock.hex             # profile with the same VID:PID and flash layout
tools/ghidra/DumpAll.java  → disassemble from the vectors and export a listing / decompilation
tools/ghidra/FixInline.java → re-disassemble after the Keil helper's inline data
```
