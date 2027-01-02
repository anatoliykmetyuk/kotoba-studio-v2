import asyncio

import httpx
import pytest


class Stack:
    busy = False
    starts = stops = 0

    async def start(self):
        await asyncio.sleep(0)
        self.starts += 1

    async def demand(self):
        return self.busy

    async def prepare_sleep(self):
        assert not self.busy

    async def stop(self):
        self.stops += 1


def test_wake_coalesces_and_sleep_cannot_interrupt_requests_or_jobs():
    from cli.power import Power

    async def check():
        stack = Stack()
        power = Power(stack, sleeping=True)
        async def read():
            async with power.request():
                assert not await power.sleep(force=True)
        await asyncio.gather(*(read() for _ in range(10)))
        assert stack.starts == 1
        assert not await power.sleep()
        stack.busy = True
        assert not await power.sleep(force=True)
        power.last -= 601
        assert not await power.sleep()
        assert stack.stops == 0
        stack.busy = False
        assert await power.sleep()
        assert await power.sleep(force=True)
        assert power.sleeping and stack.stops == 1
        await read()
        assert stack.starts == 2 and not power.sleeping
    asyncio.run(check())


@pytest.fixture
def services(monkeypatch, tmp_path):
    from unittest.mock import AsyncMock, Mock
    from cli import supervisor

    env = {'KOTOBA_PORT':'3011', 'KOTOBA_WORKER_TOKEN':'synthetic'}
    stack = supervisor.Stack('acceptance', tmp_path, env, None)
    stack.demand = AsyncMock(return_value=False)
    compose, ready = Mock(), Mock()
    monkeypatch.setattr(supervisor.cli, 'stop_worker', Mock())
    monkeypatch.setattr(supervisor.cli, 'compose', compose)
    monkeypatch.setattr(supervisor.cli, 'wait_ready', ready)
    return stack, compose, ready


@pytest.mark.parametrize('failure', ['start', 'ready'])
def test_failed_wake_stops_both_services_before_retry(services, failure):
    async def check():
        stack, compose, ready = services
        stack.marker.write_text('stopped')
        power = stack.power()
        (compose if failure == 'start' else ready).side_effect = [RuntimeError(failure), None]
        with pytest.raises(RuntimeError, match=failure):
            async with power.request():
                pytest.fail('request admitted without readiness')
        assert [c.args[1] for c in compose.call_args_list] == [
            ['start', 'neo4j', 'api'], ['stop', '-t', '60', 'api', 'neo4j']]
        assert power.sleeping and stack.power().sleeping and not power.active
        compose.side_effect = None
        async with power.request():
            assert power.awake and not stack.marker.exists()
            assert not await power.sleep(force=True)
        assert compose.call_args.args[1] == ['start', 'neo4j', 'api']
    asyncio.run(check())


def test_cancelled_wake_waits_for_compose_before_rollback(services):
    import threading

    async def check():
        stack, compose, _ = services
        stack.marker.write_text('stopped')
        power = stack.power()
        loop = asyncio.get_running_loop()
        started, release = asyncio.Event(), threading.Event()

        def run(name, args, **kwargs):
            if args[0] == 'start':
                loop.call_soon_threadsafe(started.set)
                assert release.wait(5)

        async def wake():
            async with power.request():
                pytest.fail('cancelled request admitted')

        compose.side_effect = run
        task = asyncio.create_task(wake())
        try:
            await asyncio.wait_for(started.wait(), timeout=2)
            task.cancel()
            await asyncio.sleep(0)
            assert power.lock.locked() and not stack.power().sleeping
        finally:
            release.set()
            with pytest.raises(asyncio.CancelledError):
                await task
        assert power.sleeping and compose.call_args.args[1][0] == 'stop'
    asyncio.run(check())


@pytest.mark.parametrize('retry', ['monitor', 'restart', 'request'])
def test_failed_rollback_is_not_sleep_and_can_recover(services, retry):
    from cli.power import Gateway

    async def check():
        stack, compose, ready = services
        stack.marker.write_text('stopped')
        power = stack.power()
        compose.side_effect = [None, RuntimeError('rollback'), None]
        ready.side_effect = [RuntimeError('ready'), None]
        with pytest.raises(RuntimeError, match='rollback'):
            async with power.request():
                pytest.fail('request admitted without readiness')
        assert not power.sleeping and not power.active
        def backend(request):
            pytest.fail('health must not query partially started services')
        async with httpx.AsyncClient(transport=httpx.MockTransport(backend)) as upstream:
            app = Gateway(power, upstream, stack.origin)
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test') as client:
                health = (await client.get('/api/v1/health')).json()
                assert not health['ready'] and not health['sleeping']
        if retry == 'request':
            async with power.request():
                assert power.awake and not stack.marker.exists()
                assert not await power.sleep(force=True)
            assert compose.call_args.args[1][0] == 'start'
        else:
            if retry == 'restart':
                power = stack.power()
                assert not power.sleeping
            await monitor_once(power)
            assert power.sleeping and stack.power().sleeping
            assert compose.call_args.args[1][0] == 'stop'
        assert compose.call_count == 3
    asyncio.run(check())


@pytest.mark.parametrize('restored', [True, False])
def test_failed_sleep_recovers_once_or_rolls_back(services, restored):
    async def check():
        stack, compose, ready = services
        power = stack.power()
        compose.side_effect = [RuntimeError('stop'), None, None]
        if not restored:
            ready.side_effect = RuntimeError('ready')
        with pytest.raises(RuntimeError, match='stop' if restored else 'ready'):
            await power.sleep(force=True)
        assert power.sleeping == stack.power().sleeping == (not restored)
        assert power.awake == stack.power().awake == restored
        assert [c.args[1][0] for c in compose.call_args_list] == (
            ['stop', 'start'] if restored else ['stop', 'start', 'stop'])
    asyncio.run(check())


def test_gateway_preserves_method_and_query_and_does_not_wake_for_status_or_assets():
    from cli.power import Power, Gateway

    async def check():
        stack = Stack()
        power = Power(stack, sleeping=True)
        seen = []
        async def backend(request):
            seen.append((request.method, request.url.raw_path, await request.aread()))
            assert request.url.host == '127.0.0.1'
            return httpx.Response(200, stream=httpx.ByteStream(b'raw'), headers={'ETag':'test'})
        async with httpx.AsyncClient(transport=httpx.MockTransport(backend)) as upstream:
            app = Gateway(power, upstream, 'http://127.0.0.1:13011')
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test') as c:
                assert (await c.get('/api/v1/health')).json()['sleeping']
                assert (await c.get('/sw.js')).content == b'raw'
                assert stack.starts == 0
                r = await c.put('/api/v1/settings?x=%2F', content=b'payload')
                assert r.headers['etag'] == 'test'
                assert seen == [('GET', b'/sw.js', b''), ('PUT', b'/api/v1/settings?x=%2F', b'payload')]
                assert stack.starts == 1 and not power.active
                assert await power.sleep(force=True)
                assert (await c.get('/api/v1/wake')).json()['ready']
                assert stack.starts == 2
    asyncio.run(check())


def test_only_playback_gets_start_a_worker_inside_an_active_request():
    from cli.power import Gateway, Power

    async def check():
        stack = Stack()
        power = Power(stack, sleeping=True)
        workers = []

        async def ensure_worker():
            workers.append((power.sleeping, power.active))

        stack.ensure_worker = ensure_worker
        def backend(request):
            return httpx.Response(200, stream=httpx.ByteStream(b'ok'))

        async with httpx.AsyncClient(transport=httpx.MockTransport(backend)) as upstream:
            app = Gateway(power, upstream, 'http://127.0.0.1:13011')
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test') as c:
                await c.get('/assets/speech/play')
                assert power.sleeping and not workers
                await c.get('/api/v1/unknown/speech/play')
                await c.post('/api/v1/speech/play')
                await c.head('/api/v1/phrase-tools/speech/play')
                assert not workers
                await c.get('/api/v1/speech/play?text=test')
                await c.get('/api/v1/phrase-tools/speech/play?text=test')
                assert workers == [(False, 1), (False, 1)]
    asyncio.run(check())


async def monitor_once(power):
    from unittest.mock import AsyncMock
    from cli import supervisor

    power.check_jobs.wait = AsyncMock(side_effect=[True, asyncio.CancelledError])
    with pytest.raises(asyncio.CancelledError):
        await supervisor.monitor(power)


@pytest.mark.parametrize('wake_first', [True, False])
def test_dictionary_retry_serializes_with_wake(monkeypatch, tmp_path, wake_first):
    import threading
    from unittest.mock import AsyncMock, Mock
    from cli import supervisor
    from cli.power import Power

    async def check():
        env = {'KOTOBA_PORT':'3010', 'KOTOBA_WORKER_TOKEN':'synthetic'}
        stack = supervisor.Stack('production', tmp_path, env, None)
        stack.start = AsyncMock()
        stack.shared = True
        power = Power(stack, sleeping=True)
        loop = asyncio.get_running_loop()
        paused = asyncio.Event()
        release = threading.Event()

        def pause():
            loop.call_soon_threadsafe(paused.set)
            return release.wait(5)

        async def wake():
            async with power.request():
                assert not power.sleeping

        # Pause either the port probe (wake should win) or the stop (wake must wait).
        stop = Mock(side_effect=None if wake_first else pause, return_value=True)
        monkeypatch.setattr(supervisor, 'dictionary_listening', pause if wake_first else lambda: True)
        monkeypatch.setattr(supervisor, 'stop_dictionary', stop)
        watcher = asyncio.create_task(monitor_once(power))
        try:
            await asyncio.wait_for(paused.wait(), timeout=2)
            request = asyncio.create_task(wake())
            await asyncio.sleep(0)
            assert request.done() == wake_first
        finally:
            release.set()
            await watcher
        await request
        stack.start.assert_awaited_once()
        assert stop.call_count == (0 if wake_first else 1)
    asyncio.run(check())


@pytest.mark.parametrize('project', ['kotoba-v2-acceptance', 'kotoba-v2-dev'])
def test_sleeping_production_cleans_up_later_dictionary_sessions(monkeypatch, tmp_path, project):
    from contextlib import nullcontext
    from unittest.mock import Mock
    from cli import supervisor
    from cli.power import Power

    async def check():
        env = {'KOTOBA_PORT':'3010', 'KOTOBA_WORKER_TOKEN':'synthetic'}
        stack = supervisor.Stack('production', tmp_path, env, None)
        power = Power(stack, sleeping=True)
        docker = Mock()
        monkeypatch.setattr(supervisor, 'subprocess', docker)
        monkeypatch.delenv('KOTOBA_ICHIRAN_PORT', raising=False)
        connect = Mock(side_effect=ConnectionRefusedError)
        monkeypatch.setattr(supervisor.socket, 'create_connection', connect)
        await monitor_once(power)
        assert not docker.mock_calls

        connect.side_effect = None
        connect.return_value = nullcontext()
        docker.check_output.return_value = f'kotoba-v2-ichiran\n{project}\n'
        await monitor_once(power)
        assert stack.shared and connect.call_args.args[0] == ('127.0.0.1', 8091)
        await monitor_once(power)
        docker.check_output.assert_called_once()
        docker.run.assert_not_called()

        docker.check_output.return_value = 'kotoba-v2-ichiran\n'
        stack.dictionary_retry_at = 0  # Backoff expired.
        await monitor_once(power)
        assert power.sleeping and not stack.shared
        docker.run.assert_called_once()
        assert 'stop' in docker.run.call_args.args[0]

        stack.name = 'acceptance'
        stack.dictionary_retry_at = 0
        await monitor_once(power)
        assert docker.check_output.call_count == 2
    asyncio.run(check())


def test_unknown_demand_and_maintenance_fail_closed(tmp_path):
    from cli.power import Power
    from cli.supervisor import Stack as Services, maintenance

    async def check():
        def backend(request):
            assert request.headers['authorization'] == 'Bearer synthetic'
            return httpx.Response(200, json={})
        async with httpx.AsyncClient(transport=httpx.MockTransport(backend)) as client:
            stack = Services('acceptance', tmp_path, {'KOTOBA_PORT':'3011','KOTOBA_WORKER_TOKEN':'synthetic'}, client)
            with pytest.raises(RuntimeError):
                await stack.demand()
            with maintenance(tmp_path):
                assert not await Power(stack).sleep(force=True)
    asyncio.run(check())


def test_sleep_is_local_only(monkeypatch):
    from cli import main
    monkeypatch.setattr('sys.argv', ['kotoba', '--url', 'https://other.example', 'sleep'])
    monkeypatch.setattr(main, 'environment', lambda name: (None, {'KOTOBA_PORT':'3010'}))
    with pytest.raises(SystemExit) as error:
        main.main()
    assert error.value.code == 2


def test_cli_sleep_uses_local_supervisor(monkeypatch, capsys, tmp_path):
    from cli import main, supervisor
    monkeypatch.setattr('sys.argv', ['kotoba', 'sleep'])
    monkeypatch.setattr(main, 'environment', lambda name: (tmp_path, {'KOTOBA_PORT':'3010'}))
    def control(runtime, command):
        assert (runtime, command) == (tmp_path, 'sleep')
        return {'sleeping':True}
    monkeypatch.setattr(supervisor, 'control', control)
    main.main()
    assert '"sleeping": true' in capsys.readouterr().out


def test_generation_does_not_pin_a_model_while_sleeping(monkeypatch):
    monkeypatch.setenv('KOTOBA_WORKER_TOKEN','synthetic')
    from worker import main
    def capture(self, url, *, json):
        assert json['keep_alive'] == 0
        raise StopIteration
    monkeypatch.setattr(httpx.Client, 'post', capture)
    with pytest.raises(StopIteration):
        main.generate('test', {}, {})
