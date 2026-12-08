# Security

This tool can rewrite a keyboard's firmware, so the interesting risks are (a) another web page talking to the local
helper and (b) writing a bad image.

**The helper (`bridge.py`)** binds to `127.0.0.1` only. Every `/api/*` call needs the random per-run token printed at
start-up (carried in the URL fragment, never sent to any server other than the helper), a `localhost` / `127.0.0.1`
`Host` header (DNS-rebinding guard) and either no `Origin` or the helper's own origin. Only one job runs at a time,
and images are re-validated server-side (size, checksums, reset vector, expected firmware signature) before
`sinowisp write` is started. Static files are served from an allow-list.

**Writing** is always followed by a read-back comparison; a failed verify aborts before the firmware is enabled.
Still: you flash at your own risk. Keep the backup the tool offers.

Please report vulnerabilities privately through GitHub's *Report a vulnerability* button on the repository's Security
tab. Please don't open a public issue for them.
