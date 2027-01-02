"""macOS host service. Docker control never enters an application container."""
import asyncio
import fcntl
import json
import os
import plistlib
import socket
import subprocess
import sys
import time
from contextlib import contextmanager, suppress

import httpx
import uvicorn

from cli import main as cli
from cli.power import Gateway, Power
from cli.sleep_statistics import SleepStatistics


@contextmanager
def maintenance(runtime, *, wait=True):
    with (runtime / 'maintenance.lock').open('a') as handle:
        fcntl.flock(handle, fcntl.LOCK_EX | (0 if wait else fcntl.LOCK_NB))
        yield


def dictionary_listening():
    # A later test session can start Ichiran while production stays asleep.
    port = int(os.getenv('KOTOBA_ICHIRAN_PORT', '8091'))
    try:
        with socket.create_connection(('127.0.0.1', port), timeout=0.25):
            return True
    except OSError:
        return False


def stop_dictionary():
    # Test stacks share the dictionary but never own its lifetime.
    running = subprocess.check_output(['docker', 'ps', '--format',
        '{{.Label "com.docker.compose.project"}}'], text=True, timeout=15).splitlines()
    if any(project in running for project in ('kotoba-v2-dev', 'kotoba-v2-acceptance')):
        return False
    if 'kotoba-v2-ichiran' in running:
        subprocess.run(['docker', 'compose', '-p', 'kotoba-v2-ichiran', '-f',
                        'compose.ichiran.yaml', 'stop', '-t', '60'], cwd=cli.ROOT,
                       check=True, timeout=150, stdout=sys.stderr)
    return True


class Stack:
    def __init__(self, name, runtime, env, client):
        self.name = name
        self.runtime = runtime
        self.origin = 'http://127.0.0.1:' + cli.upstream_port(env)
        self.auth = {'Authorization':'Bearer ' + env['KOTOBA_WORKER_TOKEN']}
        self.client = client
        self.marker = runtime / 'sleeping'
        self.statistics = SleepStatistics(runtime, env.get('KOTOBA_WISHBOOK_ORIGIN'))
        self.shared = False
        self.dictionary_retry_at = 0

    async def demand(self, *, jobs_only=False):
        try:
            with maintenance(self.runtime, wait=False):
                response = await self.client.get(self.origin + '/api/v1/worker/demand',
                                                 params={'jobsOnly':jobs_only}, headers=self.auth, timeout=8)
                response.raise_for_status()
                busy = response.json().get('busy')
                if not isinstance(busy, bool):
                    raise RuntimeError('Missing work state')
                return busy
        except BlockingIOError:
            return not jobs_only

    def power(self):
        if not self.marker.exists():
            return Power(self)
        stopped = self.marker.read_text() == 'stopped'
        return Power(self, sleeping=stopped, recovering=not stopped)

    async def _compose(self, args, timeout):
        self.marker.write_text('pending')
        command = asyncio.create_task(asyncio.to_thread(cli.compose, self.name, args, timeout=timeout))
        try:
            await asyncio.shield(command)
        except asyncio.CancelledError:
            # Cancelling the caller cannot stop a thread. Keep the gate until it exits.
            with suppress(Exception):
                await command
            raise

    async def start(self):
        await self._compose(['start', 'neo4j', 'api'], timeout=180)
        await asyncio.to_thread(cli.wait_ready, self.origin)
        self.marker.unlink(missing_ok=True)

    async def release_dictionary(self):
        self.dictionary_retry_at = time.monotonic() + 60
        self.shared = not await asyncio.to_thread(stop_dictionary)

    async def prepare_sleep(self):
        await self.statistics.capture(self.client, self.origin, self.auth)
        if self.name == 'production':
            await self.release_dictionary()
        await asyncio.to_thread(cli.stop_worker, self.name)

    async def stop(self):
        await self._compose(['stop', '-t', '60', 'api', 'neo4j'], timeout=150)
        self.marker.write_text('stopped')

    async def ensure_worker(self):
        try:
            with maintenance(self.runtime, wait=False):
                if not await asyncio.to_thread(cli.worker_pid, self.name):
                    cli.start_worker(self.name)
        except BlockingIOError:
            pass  # Recheck after maintenance; don't undo a deliberate worker pause.


async def monitor(power):
    stack = power.stack
    power.check_jobs.set()
    while True:
        with suppress(TimeoutError):
            await asyncio.wait_for(power.check_jobs.wait(), timeout=10)
        power.check_jobs.clear()
        try:
            if await power.sleep():
                if (stack.name == 'production' and time.monotonic() >= stack.dictionary_retry_at
                        and await asyncio.to_thread(dictionary_listening)):
                    async with power.lock:
                        if power.sleeping:
                            await stack.release_dictionary()
                continue
            async with power.lock:
                if power.awake and await stack.demand(jobs_only=True):
                    await stack.ensure_worker()
        except Exception as error:
            print('Lifecycle check failed:', type(error).__name__, file=sys.stderr, flush=True)


async def serve(name):
    runtime, env = cli.environment(name)
    async with httpx.AsyncClient(trust_env=False, timeout=210) as client:
        stack = Stack(name, runtime, env, client)
        power = stack.power()

        async def local(reader, writer):
            try:
                command = await asyncio.wait_for(reader.readline(), timeout=5)
                if command != b'sleep\n':
                    result = {'error':'Unknown local command'}
                elif await power.sleep(force=True):
                    result = {'sleeping':True, 'dictionaryShared':stack.shared}
                else:
                    result = {'error':'Busy: a request, job or maintenance is active. Retry when finished.'}
            except Exception as error:
                result = {'error':'Sleep failed: ' + type(error).__name__}
            writer.write(json.dumps(result).encode() + b'\n')
            await writer.drain()
            writer.close()

        path = runtime / 'power.sock'
        path.unlink(missing_ok=True)
        server = await asyncio.start_unix_server(local, path=str(path))
        path.chmod(0o600)
        config = uvicorn.Config(Gateway(power, client, stack.origin), host='127.0.0.1',
                                port=int(env['KOTOBA_PORT']), lifespan='off', ws='none',
                                proxy_headers=False, access_log=False, log_level='warning')
        async with server:
            watcher = asyncio.create_task(monitor(power))
            try:
                await uvicorn.Server(config).serve()
            finally:
                watcher.cancel()
                path.unlink(missing_ok=True)


def control(runtime, command):
    try:
        with socket.socket(socket.AF_UNIX) as sock:
            sock.settimeout(320)
            sock.connect(str(runtime / 'power.sock'))
            sock.sendall((command + '\n').encode())
            with sock.makefile() as stream:
                result = json.loads(stream.readline())
    except (OSError, ValueError) as error:
        raise SystemExit('Cannot contact the local wake service. Check ./kotoba status or run ./kotoba start.') from error
    if 'error' in result:
        raise SystemExit(result['error'])
    return result


def label(name):
    return 'local.kotoba-studio-v2.' + name


def unload(name, runtime):
    target = f'gui/{os.getuid()}/{label(name)}'
    if subprocess.run(['launchctl', 'print', target], capture_output=True).returncode == 0:
        subprocess.run(['launchctl', 'bootout', target], check=True)
    (runtime / 'power.sock').unlink(missing_ok=True)


def install(name, runtime, env):
    # Build before taking the old listener down. Register in this login session only.
    cli.compose(name, ['build', 'api', 'web'])
    unload(name, runtime)
    cli.stop_worker(name)
    cli.compose(name, ['up', '-d', '--no-build'])
    cli.wait_ready('http://127.0.0.1:' + cli.upstream_port(env))
    (runtime / 'sleeping').unlink(missing_ok=True)
    if name == 'acceptance':
        cli.start_worker(name)  # Some outage fixtures pause it before the first import.
    plist = runtime / 'gateway.plist'
    path = '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin'
    plist.write_bytes(plistlib.dumps({
        'Label':label(name), 'WorkingDirectory':str(cli.ROOT),
        'ProgramArguments':[str(cli.ROOT / '.venv/bin/python'), '-m', 'cli.supervisor', name],
        'KeepAlive':True, 'EnvironmentVariables':{'PATH':path},
        'StandardErrorPath':str(runtime / 'gateway.log'), 'Umask':0o077,
    }))
    subprocess.run(['launchctl', 'bootstrap', f'gui/{os.getuid()}', str(plist)], check=True)
    cli.wait_ready('http://127.0.0.1:' + env['KOTOBA_PORT'])


if __name__ == '__main__':
    asyncio.run(serve(sys.argv[1]))
