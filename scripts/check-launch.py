"""Exercise the installed Linux CLI in a disposable home. Never log the sign-in link."""
import http.client
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from urllib.parse import urlsplit, parse_qs


def check(home):
    env = dict(HOME=home, FREEHAND_HOME=str(Path(home) / 'data'), PATH='/usr/bin:/bin',
               FREEHAND_WEB_IDLE_S='60', NO_PROXY='localhost,127.0.0.1')

    def launch():
        proc = subprocess.run([sys.executable, '-m', 'freehand', 'web', '--background'],
                              cwd=home, env=env, capture_output=True, timeout=60, check=True)
        return json.loads(proc.stdout)

    first = launch()
    url = urlsplit(first['url'])
    assert url.scheme == 'http' and url.hostname == '127.0.0.1' and url.port
    token, = parse_qs(url.query)['token']

    def request(method, path):
        conn = http.client.HTTPConnection('127.0.0.1', url.port, timeout=10)
        try:
            conn.request(method, path, '{}' if method == 'POST' else None,
                         {'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json'})
            response = conn.getresponse()
            assert response.status == 200, (path, response.status)
            return json.loads(response.read())
        finally:
            conn.close()

    try:
        second = launch()
        assert second['url'] == first['url'] and second['reused'] and not second['stale']
        assert request('GET', '/api/state')['version'] == first['version']
        print('Background daemon: cold start, reuse and session list OK')
    finally:
        request('POST', '/api/shutdown')


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as home:
        check(home)
