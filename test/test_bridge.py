"""Tests for the helper's live-preview endpoints and its access control, with the HID calls replaced by a fake keyboard."""
import http.client, json, os, sys, threading, unittest
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
import bridge


class Fake:
    def __init__(self):
        self.table = bytes(504); self.present = True; self.corrupt = False; self.sets = 0

    def get(self, rid, n):
        if not self.present:
            raise OSError('keyboard not found')
        assert rid == 9 and n == 504
        return self.table

    def set(self, rid, data):
        if not self.present:
            raise OSError('keyboard not found')
        assert rid == 9 and len(data) == 504
        self.sets += 1
        self.table = bytes(data) if not self.corrupt else bytes(504)


class LiveTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fake = Fake()
        bridge.hid_get, bridge.hid_set = cls.fake.get, cls.fake.set
        cls.srv = bridge.ThreadingHTTPServer(('127.0.0.1', 0), bridge.H)
        cls.port = cls.srv.server_port
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def setUp(self):
        self.fake.table = bytes(504); self.fake.present = True; self.fake.corrupt = False; self.fake.sets = 0

    def call(self, method, path, body=None, token=None, headers=None):
        c = http.client.HTTPConnection('127.0.0.1', self.port)
        h = {'X-Token': bridge.TOKEN if token is None else token, **(headers or {})}
        c.request(method, path, body=json.dumps(body) if body is not None else None, headers=h)
        r = c.getresponse(); data = r.read()
        return r.status, (json.loads(data) if data and r.getheader('Content-Type', '').startswith('application/json') else data)

    def table(self, k1=0x1b):
        t = bytearray(504); t[10 * 4 + 2] = k1
        return t.hex()

    def test_requires_token_host_and_origin(self):
        self.assertEqual(self.call('GET', '/api/live', token='nope')[0], 403)
        self.assertEqual(self.call('POST', '/api/live', {'table': self.table()}, token='')[0], 403)
        self.assertEqual(self.call('POST', '/api/live', {'table': self.table()}, headers={'Origin': 'http://evil.example'})[0], 403)
        self.assertEqual(self.call('GET', '/api/live', headers={'Host': 'evil.example'})[0], 403)
        self.assertEqual(self.fake.sets, 0)

    def test_roundtrip_and_get(self):
        s, j = self.call('POST', '/api/live', {'table': self.table()})
        self.assertEqual((s, j), (200, {'verified': True}))
        self.assertEqual(self.fake.table[42], 0x1b)
        s, j = self.call('GET', '/api/live')
        self.assertEqual((s, j['table']), (200, self.table()))

    def test_validation(self):
        for bad in ('', 'zz' * 504, '00' * 503, '00' * 505, 12, None):
            self.assertEqual(self.call('POST', '/api/live', {'table': bad})[0], 400, repr(bad)[:20])
        t = bytearray(504); t[8] = 3                           # entry type 3 does not exist
        self.assertEqual(self.call('POST', '/api/live', {'table': t.hex()})[0], 400)
        self.assertEqual(self.call('POST', '/api/live', {'nope': 1})[0], 503)    # missing key -> error, nothing written
        self.assertEqual(self.fake.sets, 0)

    def test_reports_failed_verification(self):
        self.fake.corrupt = True
        self.assertEqual(self.call('POST', '/api/live', {'table': self.table()}), (200, {'verified': False}))

    def test_keyboard_missing(self):
        self.fake.present = False
        self.assertEqual(self.call('POST', '/api/live', {'table': self.table()})[0], 503)
        self.assertEqual(self.call('GET', '/api/live')[0], 503)

    def test_busy_while_a_flash_job_runs(self):
        self.assertTrue(bridge.LOCK.acquire(blocking=False))
        try:
            self.assertEqual(self.call('POST', '/api/live', {'table': self.table()})[0], 409)
            self.assertEqual(self.call('GET', '/api/live')[0], 409)
            self.assertEqual(self.fake.sets, 0)
        finally:
            bridge.LOCK.release()


if __name__ == '__main__':
    unittest.main()
