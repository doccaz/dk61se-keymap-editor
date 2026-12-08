# Changelog

## [Unreleased]

First public version.

- Browser editor for the base layer and the Fn layer of the Dierya DK61SE (Sinowealth 8051 firmware).
- Two presets: stock (arrows on Fn) and arrows on the base layer.
- Read / flash through a localhost helper that drives [sinowisp](https://github.com/karstx/sinowisp)
  (browsers cannot reach the bootloader on Linux).
- Live preview: normal-layer edits are applied to the keyboard's volatile RAM keymap override (vendor feature report 9),
  verified by read-back, with no flashing; the helper gained `GET/POST /api/live`.
- Firmware is validated before use; every flash is read back and verified.
- Test-suite with a synthetic firmware image, an independent 8051 emulator and a fake bootloader.
