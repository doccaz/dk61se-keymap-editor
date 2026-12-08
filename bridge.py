#!/usr/bin/env python3
"""Local helper for the DK61SE web editor: serves the page and runs `sinowisp` for flash read/write.

Why: in bootloader mode the keyboard has no interrupt endpoint, so Linux never creates a hidraw node and
browsers (WebHID/WebUSB) cannot talk to it. sinowisp uses raw USB instead.

Security: binds 127.0.0.1 only; every /api call needs the random token printed at start-up (passed in the URL
fragment), a localhost Host header and no foreign Origin. One job at a time. Only writes images that pass checks here.
"""
import argparse, fcntl, glob, json, os, re, secrets, shutil, subprocess, sys, tempfile, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

HERE = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(HERE, 'web')
FW_SIZE = 28672
DEVICE = 'dierya-dk68se'          # sinowisp profile with the same VID:PID and flash layout (verified by read-back on this board)
TOKEN = secrets.token_urlsafe(16)
LOCK = threading.Lock()
JOBS = {}


def find_sinowisp():
    for c in (os.environ.get('DK61_SINOWISP'), shutil.which('sinowisp'), os.path.expanduser('~/.cargo/bin/sinowisp')):
        if c and os.path.isfile(c) and os.access(c, os.X_OK):
            return os.path.abspath(c)
    return None


def parse_ihex(text):
    data = bytearray(FW_SIZE)
    n = 0
    for line in text.splitlines():
        line = line.strip()
        if not line.startswith(':'):
            continue
        b = bytes.fromhex(line[1:])
        if sum(b) & 255:
            raise ValueError('Intel HEX checksum error')
        if b[3] == 0:
            a = (b[1] << 8) | b[2]
            if a + b[0] > FW_SIZE:
                raise ValueError('HEX data beyond firmware area')
            data[a:a + b[0]] = b[4:4 + b[0]]
            n += b[0]
    if n != FW_SIZE:
        raise ValueError(f'HEX must cover exactly {FW_SIZE} bytes, got {n}')
    return bytes(data)


def to_ihex(data):
    out = []
    for a in range(0, len(data), 16):
        d = data[a:a + 16]
        b = bytes([len(d), a >> 8, a & 255, 0]) + d
        out.append(':' + b.hex().upper() + '%02X' % ((-sum(b)) & 255))
    out.append(':00000001FF')
    return '\n'.join(out) + '\n'


def sanity(fw):
    if fw[0] != 0x02:
        raise ValueError('reset vector is not an LJMP')
    if fw[0x3a8c:0x3a94] != bytes([0xd0, 0x83, 0xd0, 0x82, 0xf8, 0xe4, 0x93, 0x70]):
        raise ValueError('switch helper missing: not the expected firmware')


LIVE_LEN = 504   # vendor feature report 9: live (RAM, volatile) keymap override, 126 x [type, mod, key1, key2]


def _hid_node():
    """hidraw node of interface 1 of the keyboard in normal mode (the one with the vendor feature reports)."""
    for h in sorted(glob.glob('/sys/class/hidraw/hidraw*')):
        try:
            u = open(h + '/device/uevent').read().upper()
        except OSError:
            continue
        if '258A:0000013B' in u and 'INPUT1' in u:
            return '/dev/' + os.path.basename(h)
    return None


def hid_get(rid, n):
    node = _hid_node()
    if not node:
        raise OSError('keyboard not found in normal mode (is it in the bootloader or unplugged?)')
    fd = os.open(node, os.O_RDWR)
    try:
        buf = bytearray(n + 1)
        buf[0] = rid
        r = fcntl.ioctl(fd, 0xC0004807 | ((n + 1) << 16), buf, True)   # HIDIOCGFEATURE
        return bytes(buf[1:r])
    finally:
        os.close(fd)


def hid_set(rid, data):
    node = _hid_node()
    if not node:
        raise OSError('keyboard not found in normal mode (is it in the bootloader or unplugged?)')
    fd = os.open(node, os.O_RDWR)
    try:
        b = bytes([rid]) + bytes(data)
        fcntl.ioctl(fd, 0xC0004806 | (len(b) << 16), b, True)         # HIDIOCSFEATURE
    finally:
        os.close(fd)


def live_set(table_hex):
    """Write the live keymap table, read it back and compare. Returns True when the keyboard reports the same bytes."""
    if not isinstance(table_hex, str) or not re.fullmatch(r'[0-9a-fA-F]{%d}' % (LIVE_LEN * 2), table_hex):
        raise ValueError('table must be %d bytes of hex' % LIVE_LEN)
    t = bytes.fromhex(table_hex)
    if any(t[i] > 2 for i in range(0, LIVE_LEN, 4)):
        raise ValueError('entry type must be 0, 1 or 2')
    hid_set(9, t)
    time.sleep(0.15)
    return hid_get(9, LIVE_LEN) == t


def run_job(job, args, after=None, tmp=None):
    try:
        p = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, bufsize=0)
        buf = b''
        while True:
            ch = p.stdout.read(1)
            if not ch:
                break
            if ch in (b'\n', b'\r'):
                s = buf.decode('utf8', 'replace').strip()
                if s:
                    job['lines'].append(s)
                buf = b''
            else:
                buf += ch
        if buf.strip():
            job['lines'].append(buf.decode('utf8', 'replace').strip())
        job['code'] = p.wait()
        if job['code'] == 0 and after:
            job['result'] = after()
    except Exception as e:  # noqa
        job['lines'].append('helper error: ' + str(e))
        job['code'] = -1
    finally:
        job['done'] = True
        if tmp:
            shutil.rmtree(tmp, ignore_errors=True)
        LOCK.release()


class H(BaseHTTPRequestHandler):
    server_version = 'dk61bridge'

    def log_message(self, *a):
        pass

    def _send(self, code, body, ctype='application/json'):
        b = body if isinstance(body, bytes) else body.encode()
        self.send_response(code)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(b)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(b)

    def _host_ok(self):
        host = (self.headers.get('Host') or '').lower()
        if host not in (f'localhost:{self.server.server_port}', f'127.0.0.1:{self.server.server_port}'):
            return False
        o = self.headers.get('Origin')
        return o is None or o in (f'http://localhost:{self.server.server_port}', f'http://127.0.0.1:{self.server.server_port}')

    def _api_ok(self):
        return self._host_ok() and secrets.compare_digest(self.headers.get('X-Token') or '', TOKEN)

    def do_GET(self):
        path = urlparse(self.path).path
        if path.startswith('/api/'):
            if not self._api_ok():
                return self._send(403, '{"error":"forbidden"}')
            if path == '/api/live':
                if not LOCK.acquire(blocking=False):
                    return self._send(409, '{"error":"another job is running"}')
                try:
                    return self._send(200, json.dumps({'table': hid_get(9, LIVE_LEN).hex()}))
                except Exception as e:  # noqa
                    return self._send(503, json.dumps({'error': str(e)}))
                finally:
                    LOCK.release()
            if path == '/api/status':
                return self._send(200, json.dumps({'ok': True, 'sinowisp': find_sinowisp(), 'device': DEVICE}))
            m = re.fullmatch(r'/api/job/(\w+)', path)
            if m and m.group(1) in JOBS:
                j = JOBS[m.group(1)]
                frm = int(re.search(r'from=(\d+)', self.path).group(1)) if 'from=' in self.path else 0
                return self._send(200, json.dumps({'lines': j['lines'][frm:], 'next': len(j['lines']), 'done': j['done'], 'code': j['code'], 'result': j['result'] if j['done'] else None}))
            return self._send(404, '{"error":"no such job"}')
        if not self._host_ok():
            return self._send(403, 'forbidden', 'text/plain')
        rel = 'index.html' if path == '/' else path.lstrip('/')
        f = os.path.normpath(os.path.join(WEB, rel))
        allowed = ('index.html', 'app.js', 'core.js', 'isp.js')
        if os.path.dirname(f) != WEB or os.path.basename(f) not in allowed or not os.path.isfile(f):
            return self._send(404, 'not found', 'text/plain')
        ctype = 'text/html' if f.endswith('.html') else 'text/javascript'
        return self._send(200, open(f, 'rb').read(), ctype + '; charset=utf-8')

    def do_POST(self):
        path = urlparse(self.path).path
        if not path.startswith('/api/') or not self._api_ok():
            return self._send(403, '{"error":"forbidden"}')
        if path == '/api/live':
            if not LOCK.acquire(blocking=False):
                return self._send(409, '{"error":"another job is running"}')
            try:
                n = int(self.headers.get('Content-Length') or 0)
                if n <= 0 or n > 4096:
                    raise ValueError('bad body size')
                ok = live_set(json.loads(self.rfile.read(n))['table'])
                return self._send(200, json.dumps({'verified': ok}))
            except ValueError as e:
                return self._send(400, json.dumps({'error': str(e)}))
            except Exception as e:  # noqa
                return self._send(503, json.dumps({'error': str(e)}))
            finally:
                LOCK.release()
        sw = find_sinowisp()
        if not sw:
            return self._send(500, '{"error":"sinowisp binary not found (set DK61_SINOWISP)"}')
        if not LOCK.acquire(blocking=False):
            return self._send(409, '{"error":"another job is running"}')
        started = False
        tmp = None
        try:
            tmp = tempfile.mkdtemp(prefix='dk61-')
            job = {'lines': [], 'done': False, 'code': None, 'result': None}
            if path == '/api/read':
                out = os.path.join(tmp, 'read.hex')
                args = [sw, 'read', '-d', DEVICE, '--format', 'ihex', out]
                after = lambda: open(out).read()  # noqa
            elif path == '/api/write':
                n = int(self.headers.get('Content-Length') or 0)
                if n <= 0 or n > 200000:
                    raise ValueError('bad body size')
                text = json.loads(self.rfile.read(n))['hex']
                fw = parse_ihex(text)
                sanity(fw)
                inp = os.path.join(tmp, 'write.hex')
                open(inp, 'w').write(to_ihex(fw))
                args = [sw, 'write', '-d', DEVICE, '--format', 'ihex', inp]
                after = None
            else:
                raise ValueError('unknown endpoint')
            jid = secrets.token_hex(6)
            JOBS[jid] = job
            started = True
            threading.Thread(target=run_job, args=(job, args, after, tmp), daemon=True).start()
            return self._send(200, json.dumps({'job': jid}))
        except Exception as e:  # noqa
            return self._send(400, json.dumps({'error': str(e)}))
        finally:
            if not started:
                if tmp:
                    shutil.rmtree(tmp, ignore_errors=True)
                LOCK.release()


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--port', type=int, default=8765)
    a = ap.parse_args()
    srv = ThreadingHTTPServer(('127.0.0.1', a.port), H)
    sw = find_sinowisp()
    print('sinowisp:', sw or 'NOT FOUND (cargo install sinowisp, or set DK61_SINOWISP=/path/to/sinowisp)', flush=True)
    print(f'\nOpen:  http://localhost:{a.port}/#t={TOKEN}\n', flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
