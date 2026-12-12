"""Build and exercise the disposable container, or use --url for an existing service."""
import argparse
from contextlib import contextmanager
from datetime import UTC, datetime
import json
from pathlib import Path
import subprocess
from time import monotonic, sleep
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from uuid import uuid4

from websockets.sync.client import connect

from app.contracts import RoadScene, SessionInfo, SimulationSnapshot

ROOT = Path(__file__).resolve().parents[2]
ORIGIN = 'http://localhost:5173'


def http(base, path, body=None, method=None):
    data = None if body is None else json.dumps(body).encode()
    request = Request(base + path, data=data, method=method,
                      headers={'Content-Type': 'application/json', 'Origin': ORIGIN})
    with urlopen(request, timeout=30) as response:
        raw = response.read()
        return json.loads(raw) if raw else None


def ready(base):
    deadline = monotonic() + 60
    while True:
        try:
            assert http(base, '/health')['status'] == 'ok'
            return
        except (URLError, TimeoutError, ConnectionError):
            if monotonic() >= deadline:
                raise RuntimeError('Service did not become healthy') from None
            sleep(.5)


def smoke(base):
    ready(base)
    scene = RoadScene.model_validate(http(base, '/api/scenes/turnpike14'))
    info = SessionInfo.model_validate(http(base, '/api/sessions', {
        'sceneId': 'turnpike14', 'seed': 42, 'startTimeISO': '2026-12-14T08:00:00-05:00',
        'speedTarget': 60, 'compare': True,
    }))
    path = '/api/sessions/' + info.scenarioId
    wsbase = base.replace('http:', 'ws:', 1).replace('https:', 'wss:', 1)

    def command(kind, payload):
        return http(base, path + '/command', {
            'commandId': uuid4().hex, 'scenarioId': info.scenarioId,
            'issuedAt': datetime.now(UTC).isoformat(), 'type': kind, 'payload': payload,
        })

    def latest(key):
        with connect(wsbase + '/ws/sessions/' + key, origin=ORIGIN, open_timeout=10) as socket:
            return SimulationSnapshot.model_validate_json(socket.recv(timeout=10))

    try:
        assert info.baselineId and info.odScheduleHash
        lanes = {lane.id: lane for lane in scene.lanes}
        with connect(wsbase + '/ws/sessions/' + info.scenarioId,
                     origin=ORIGIN, open_timeout=10) as socket:
            deadline = monotonic() + 15
            previous = -1
            while monotonic() < deadline:
                frame = SimulationSnapshot.model_validate_json(socket.recv(timeout=10))
                assert frame.simSec >= previous
                previous = frame.simSec
                assert all(v.vehicleClass in lanes[v.laneId].allowedClasses for v in frame.vehicles)
                if len(frame.vehicles) >= 10:
                    break
            assert len(frame.vehicles) >= 10
        command('SET_SPEED', {'speedTarget': 0})
        changed, baseline = latest(info.scenarioId), latest(info.baselineId)
        assert changed.simSec == baseline.simSec and changed.vehicles == baseline.vehicles
        assert changed.metrics == baseline.metrics
        command('TRUCK_ROLLOVER', {'laneId': 's_e_0', 'durationSec': 120})
        changed, baseline = latest(info.scenarioId), latest(info.baselineId)
        assert changed.events and not baseline.events
        assert next(l for l in changed.laneState if l.laneId == 's_e_0').closed
        command('CLEAR', {})
        assert not latest(info.scenarioId).events
    finally:
        http(base, path, method='DELETE')
    try:
        http(base, path + '/metrics')
    except HTTPError as error:
        assert error.code == 404
    else:
        raise AssertionError('Deleted session still exists')
    print('Passed live HTTP/WebSocket smoke test with paired SUMO, permissions, pause, rollover, clear and cleanup.')


@contextmanager
def container(image):
    subprocess.run(['docker', 'build', '-f', 'services/sim/Dockerfile', '-t', image, '.'],
                   cwd=ROOT, check=True)
    key = subprocess.check_output([
        'docker', 'run', '--rm', '-d', '--publish', '127.0.0.1::8000', image,
    ], cwd=ROOT, text=True).strip()
    try:
        port = subprocess.check_output(['docker', 'port', key, '8000/tcp'], text=True).strip()
        yield 'http://' + port
        processes = subprocess.check_output(['docker', 'top', key, '-eo', 'pid,comm'], text=True)
        assert not any(p.split()[-1] == 'sumo' for p in processes.splitlines()), 'SUMO process leaked'
        print('Container has no remaining SUMO processes after session deletion.')
    finally:
        subprocess.run(['docker', 'stop', '--timeout', '10', key], check=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', help='Use an existing server and skip the container build')
    parser.add_argument('--image', default='interstate-sim:local')
    options = parser.parse_args()
    if options.url:
        smoke(options.url.rstrip('/'))
    else:
        with container(options.image) as base:
            smoke(base)
