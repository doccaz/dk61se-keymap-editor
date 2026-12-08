# Contributing

Bug reports, other-board findings and pull requests are welcome.

## Run the tests
```
node test/test.mjs          # synthetic firmware image, no vendor data needed
DK61_STOCK=/path/to/your-backup.hex node test/test.mjs     # same suite against a real dump
DK61_KNOWN=/path/to/a-firmware-that-works.bin DK61_STOCK=... node test/test.mjs   # + equivalence checks
```
The suite includes a tiny independent 8051 emulator that executes the *actual bytes* of the Fn dispatch path, a fuzz
run over random edits and a fake bootloader that follows the sinowisp protocol. New logic should come with a test,
and it is worth proving the test by breaking the code once and watching it fail.

## Ground rules
- **Do not commit firmware dumps** (they are the vendor's code; `.gitignore` excludes `*.hex` / `*.bin`). Describe
  structures and addresses instead, as `docs/HOW-IT-WORKS.md` does.
- Anything that talks to hardware must keep the "read back and verify before enabling" behaviour.
- Other Sinowealth boards: please open an issue with the USB IDs, the PCB markings and (if you're comfortable) the
  addresses you found — the layout is board/firmware specific and `parse()` deliberately refuses unknown images.
- Licence: Apache-2.0; by contributing you agree your contribution is under it.
