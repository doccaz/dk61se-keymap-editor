#!/bin/sh
# Serves the editor on localhost and runs the flasher helper (needs sinowisp on PATH / ~/.cargo/bin, or DK61_SINOWISP=...).
exec python3 "$(dirname "$0")/bridge.py" "$@"
