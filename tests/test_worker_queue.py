"""Worker waits release the event loop and wake without idle database writes."""
import asyncio
import importlib
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient

from api.worker_queue import WorkerWakeup

api = importlib.import_module('api.app')
HEADERS = {'Authorization': 'Bearer queue-test-worker'}
DEMAND = '/api/v1/worker/demand'


def test_notification_between_scan_and_wait_is_not_lost():
    async def check():
        wakeup = WorkerWakeup()
        revision = wakeup.revision
        await asyncio.to_thread(wakeup.notify)
        await asyncio.sleep(0)
        await asyncio.wait_for(wakeup.wait(revision, 10), timeout=.2)
    asyncio.run(check())


def test_notification_wakes_all_waiters_from_another_thread():
    async def check():
        wakeup = WorkerWakeup()
        waiters = [asyncio.create_task(wakeup.wait(wakeup.revision, 10)) for _ in range(3)]
        await asyncio.sleep(0)
        await asyncio.to_thread(wakeup.notify)
        await asyncio.wait_for(asyncio.gather(*waiters), timeout=.2)
    asyncio.run(check())


@pytest.fixture
def waiting_client(monkeypatch, tmp_path):
    class EmptyGraph:
        def __init__(self):
            self.scanned = threading.Event()
            self.reads = 0
        def initialize(self):pass
        def close(self):pass
        def read(self, fn):
            self.reads += 1
            self.scanned.set()
            return fn(self)
        def run(self, *_args, **_kwargs):return []
        def write(self, *_args, **_kwargs):
            raise AssertionError('An idle claim cannot write the database')
    monkeypatch.setattr(api, 'Graph', EmptyGraph)
    monkeypatch.setenv('KOTOBA_MEDIA_DIR', str(tmp_path))
    monkeypatch.setenv('KOTOBA_WORKER_TOKEN', 'queue-test-worker')
    with TestClient(api.app) as client:
        yield client, api.app.state.graph


def test_waiting_claim_wakes_for_phrase_submission_and_does_not_block_health(waiting_client):
    client, graph = waiting_client
    with ThreadPoolExecutor(max_workers=1) as pool:
        pending = pool.submit(client.post, '/api/v1/worker/claim?wait=2', headers=HEADERS)
        assert graph.scanned.wait(timeout=1)
        assert client.get('/api/v1/health').status_code == 200
        assert client.get(DEMAND, headers=HEADERS).json() == {'busy': False}
        start = time.monotonic()
        submitted = client.post('/api/v1/phrase-tools/translation', json={'text': '猫'})
        claimed = pending.result(timeout=1)
        assert time.monotonic() - start < 1
    assert claimed.status_code == 200
    assert claimed.json()['job']['id'] == submitted.json()['jobId']


def test_idle_wait_is_bounded_and_uses_periodic_read_only_recovery(waiting_client, monkeypatch):
    client, graph = waiting_client
    monkeypatch.setattr(WorkerWakeup, 'RESCAN_SECONDS', .02)
    start = time.monotonic()
    result = client.post('/api/v1/worker/claim?wait=.065', headers=HEADERS)
    assert result.json() == {'job': None}
    assert .06 <= time.monotonic() - start < 1
    assert 3 <= graph.reads <= 6
    before = graph.reads
    assert client.post('/api/v1/worker/claim', headers=HEADERS).json() == {'job': None}
    assert graph.reads == before + 1


def test_wait_authentication_and_bounds_are_checked_before_scanning(waiting_client):
    client, graph = waiting_client
    assert client.post('/api/v1/worker/claim?wait=25').status_code == 401
    assert client.post('/api/v1/worker/claim?wait=26', headers=HEADERS).status_code == 422
    assert client.post('/api/v1/worker/claim?wait=-1', headers=HEADERS).status_code == 422
    assert graph.reads == 0


def test_demand_requires_authentication_without_advertising_worker_readiness(waiting_client):
    client, graph = waiting_client
    assert client.get(DEMAND).status_code == 401
    assert client.get(DEMAND, headers={'Authorization': 'Bearer wrong'}).status_code == 401
    assert graph.reads == 0
    result = client.get(DEMAND, headers=HEADERS)
    assert result.status_code == 200
    assert result.headers['cache-control'] == 'no-store'
    assert result.json() == {'busy': False}
    assert client.get('/api/v1/health').json()['workerReady'] is False
    client.post('/api/v1/worker/claim', headers=HEADERS)
    assert client.get('/api/v1/health').json()['workerReady'] is True


@pytest.mark.parametrize('state, busy', [('pending', True), ('running', True), ('ready', False), ('failed', False)])
def test_demand_probes_durable_jobs_without_payloads_or_lease_filters(waiting_client, monkeypatch, state, busy):
    client, graph = waiting_client
    def probe(query, *, states):
        # Both properties of the Job_queue index; createdAt is required by OML.
        assert 'MATCH (j:Job)' in query and 'j.jobState IN $states' in query
        assert 'j.createdAt IS NOT NULL' in query and 'lease' not in query
        assert query.endswith('RETURN 1 AS busy LIMIT 1')
        return [{'busy': 1}] if state in states else []
    monkeypatch.setattr(graph, 'run', probe)
    assert client.get(DEMAND, headers=HEADERS).json() == {'busy': busy}
    assert graph.reads == 1


def test_demand_includes_pending_and_running_phrase_work_without_claiming_it(waiting_client):
    client, graph = waiting_client
    queue = api.app.state.phrase_jobs
    job_id = queue.submit('translation', {'text': '猫'})['jobId']
    assert client.get(DEMAND, headers=HEADERS).json() == {'busy': True}
    job = queue.claim()
    assert job['id'] == job_id
    assert client.get(DEMAND, headers=HEADERS).json() == {'busy': True}
    assert graph.reads == 0
    queue.complete(job_id, job['attempts'], {'translation': 'cat'})
    assert client.get(DEMAND, headers=HEADERS).json() == {'busy': False}
    assert queue.view(job_id)['result'] == {'translation': 'cat'}


@pytest.mark.parametrize('running', [False, True])
def test_demand_ignores_expired_phrase_work_without_mutating_it(waiting_client, running):
    client, _ = waiting_client
    queue = api.app.state.phrase_jobs
    now = 0
    queue.clock = lambda: now
    job_id = queue.submit('speech', {'text': '猫'})['jobId']
    if running:
        queue.claim()
    assert client.get(DEMAND, headers=HEADERS).json() == {'busy': True}
    now = queue.LEASE_SECONDS if running else queue.REQUEST_SECONDS
    assert client.get(DEMAND, headers=HEADERS).json() == {'busy': False}
    assert queue.entries[job_id]['job']['jobState'] == ('running' if running else 'pending')
    queue.cleanup()
    assert queue.view(job_id)['state'] == 'failed'
    assert client.get(DEMAND, headers=HEADERS).json() == {'busy': False}


@pytest.mark.parametrize('method, path, query', [
    ('PUT', '/api/v1/settings', b''),
    ('GET', '/api/v1/speech/play', b'text=test'),
    ('POST', '/api/v1/worker/job/complete', b''),
])
def test_demand_guards_disconnected_writes_until_rollback(waiting_client, monkeypatch, method, path, query):
    client, graph = waiting_client
    entered, release = threading.Event(), threading.Event()
    def write(*args, **kwargs):
        entered.set()
        assert release.wait(timeout=2)
        raise api.Conflict('Rolled back')
    monkeypatch.setattr(graph, 'write', write)
    monkeypatch.setattr(graph, 'find', lambda key: None, raising=False)

    # Once the body is delivered the peer disconnects; ASGI still runs the handler.
    scope = {'type': 'http', 'method': method, 'path': path, 'query_string': query,
             'headers': [(b'content-type', b'application/json'),
                         (b'authorization', HEADERS['Authorization'].encode())]}
    body = [{'type': 'http.request', 'body': b'{"attempt":1}'}]
    async def receive():
        return body.pop() if body else {'type': 'http.disconnect'}
    async def send(message):
        if message['type'] == 'http.response.start':
            assert message['status'] == 409
    request = client.portal.start_task_soon(api.app, scope, receive, send)
    try:
        assert entered.wait(timeout=1)
        assert client.get(DEMAND, headers=HEADERS).json() == {'busy': True}
        assert client.get(DEMAND+'?jobsOnly=true', headers=HEADERS).json() == {'busy': False}
    finally:
        release.set()
        request.result(timeout=1)
    assert client.get(DEMAND, headers=HEADERS).json() == {'busy': False}


def test_demand_does_not_miss_a_submission_during_the_database_probe(waiting_client, monkeypatch):
    client, graph = waiting_client
    release = threading.Event()
    def probe(*args, **kwargs):
        assert release.wait(timeout=2)
        return []
    monkeypatch.setattr(graph, 'run', probe)
    with ThreadPoolExecutor(max_workers=1) as pool:
        check = pool.submit(client.get, DEMAND, headers=HEADERS)
        try:
            assert graph.scanned.wait(timeout=1)
            assert client.post('/api/v1/phrase-tools/speech', json={'text': '猫'}).status_code == 202
        finally:
            release.set()
        assert check.result(timeout=1).json() == {'busy': True}


def test_demand_does_not_report_idle_when_the_database_is_unavailable(waiting_client, monkeypatch):
    client, graph = waiting_client
    def unavailable(*args, **kwargs):
        raise api.ServiceUnavailable('unavailable')
    monkeypatch.setattr(graph, 'read', unavailable)
    assert client.get(DEMAND, headers=HEADERS).status_code == 503


def test_native_worker_uses_bounded_wait_without_a_post_job_sleep(monkeypatch):
    monkeypatch.setenv('KOTOBA_WORKER_TOKEN', 'queue-test-worker')
    from worker import main as worker
    stop = threading.Event()
    calls = []
    class Reply:
        def __init__(self, body):self.body = body
        def raise_for_status(self):pass
        def json(self):return self.body
    class Client:
        def post(self, url, **kwargs):
            calls.append((url, kwargs))
            if url.endswith('/claim'):
                if len(calls) == 1:
                    return Reply({'job': {'id': 'job', 'kind': 'translation', 'attempts': 1, 'payload': {}}})
                stop.set()
                return Reply({'job': None})
            return Reply({})
    monkeypatch.setattr(worker, 'CLIENT', Client())
    monkeypatch.setattr(worker, 'STOP', stop)
    monkeypatch.setattr(worker, 'perform', lambda _: {'translation': 'cat'})
    monkeypatch.setattr(worker.signal, 'signal', lambda *_: None)
    worker.main()
    assert [url.rsplit('/', 1)[-1] for url, _ in calls] == ['claim', 'complete', 'claim']
    assert calls[0][1] == {'params': {'wait': 25}}
    assert calls[2][1] == {'params': {'wait': 25}}


def test_disconnected_long_poll_does_not_claim_work_after_wakeup(monkeypatch):
    async def check():
        disconnected = False
        scans = []
        class Request:
            async def is_disconnected(self):return disconnected
        class Wakeup:
            revision = 0
            RESCAN_SECONDS = 5
            async def wait(self, *_):
                nonlocal disconnected
                disconnected = True
        monkeypatch.setattr(api.app.state, 'worker_wakeup', Wakeup(), raising=False)
        monkeypatch.setattr(api, 'require_worker', lambda _: None)
        def scan():
            scans.append(1)
            return {'job':None} if len(scans)==1 else {'job':{'id':'must-remain-pending'}}
        monkeypatch.setattr(api, 'claim_next', scan)
        assert await api.claim(Request(), wait=1) == {'job':None}
        assert len(scans) == 1
    asyncio.run(check())
