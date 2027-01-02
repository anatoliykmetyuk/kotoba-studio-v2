"""One lifecycle gate for foreground traffic, idle expiry and local CLI sleep."""
import asyncio
import subprocess
import time
from contextlib import asynccontextmanager, nullcontext

import httpx
from starlette.requests import Request, ClientDisconnect
from starlette.responses import JSONResponse

from cli.sleep_statistics import PASSIVE


class Sleeping(Exception):
    """No foreground request has started the stack."""


class Power:
    def __init__(self, stack, *, sleeping=False, recovering=False, idle=600):
        self.stack = stack
        self.sleeping = sleeping
        self.recovering = recovering
        self.idle = idle
        self.last = time.monotonic()
        self.active = 0
        self.lock = asyncio.Lock()
        self.waking = asyncio.Event()
        self.check_jobs = asyncio.Event()

    @property
    def awake(self):
        return not self.sleeping and not self.recovering

    async def _stop(self):
        self.recovering = True
        await self.stack.stop()
        self.recovering = False
        self.sleeping = True

    async def _wake(self):
        self.sleeping = False
        self.recovering = True
        try:
            await self.stack.start()
        except (Exception, asyncio.CancelledError):
            await self._stop()
            raise
        self.recovering = False
        self.check_jobs.set()

    @asynccontextmanager
    async def request(self, *, foreground=True, join=False):
        # A same-origin PWA fetch can overtake its launch signal over HTTP/2.
        # Wait briefly for that signal, but never manufacture one on timeout.
        if join and not foreground and self.sleeping:
            try:
                await asyncio.wait_for(self.waking.wait(), timeout=1)
            except TimeoutError:
                pass
        async with self.lock:
            if not self.awake:
                if not foreground:
                    raise Sleeping
                self.waking.set()
                try:
                    await self._wake()
                finally:
                    self.waking.clear()
            self.active += 1
        try:
            yield
        finally:
            if foreground:
                self.last = time.monotonic()
            self.active -= 1

    async def sleep(self, *, force=False):
        async with self.lock:
            if self.sleeping:
                return True
            if self.active:
                return False
            if self.recovering:
                # No worker or request was admitted; demand may be unreachable.
                await self._stop()
                return True
            if not force and time.monotonic() - self.last < self.idle:
                return False
            if await self.stack.demand():
                return False
            await self.stack.prepare_sleep()
            try:
                await self._stop()
            except Exception:
                # Only a normal sleep attempts to restore the running stack.
                await self._wake()
                raise
            return True


HOP = {b'connection', b'proxy-connection', b'keep-alive', b'proxy-authenticate',
       b'proxy-authorization', b'te', b'trailer', b'transfer-encoding', b'upgrade'}


def headers(raw):
    excluded = HOP | {part.strip().lower() for k, v in raw if k.lower() == b'connection'
                      for part in v.split(b',')}
    return [(k.lower(), v) for k, v in raw if k.lower() not in excluded]


class Gateway:
    """Only proxy to our own loopback nginx. Never retry a submitted write."""
    def __init__(self, power, client, origin):
        self.power = power
        self.client = client
        self.origin = httpx.URL(origin)

    async def __call__(self, scope, receive, send):
        request = Request(scope, receive)
        path = scope['path']
        power = self.power
        health = path == '/api/v1/health'
        api = path.startswith('/api/') and not health
        wake = path == '/api/v1/wake' and request.method == 'GET'
        site = request.headers.get('sec-fetch-site')
        statistics = path in PASSIVE and request.method in ('GET', 'OPTIONS')
        explicit = (wake and site in (None, 'same-origin')
                    and request.headers.get('sec-fetch-dest', 'empty') == 'empty'
                    and not any(k in request.headers for k in ('purpose', 'sec-purpose', 'x-moz')))
        write = request.method in ('POST', 'PUT', 'PATCH', 'DELETE') and not path.startswith('/api/v1/worker/')
        foreground = explicit or write or (not statistics and request.headers.get('x-kotoba-foreground') == '1')
        if health and not power.awake:
            return await JSONResponse({'ready': False, 'sleeping': power.sleeping, 'workerReady': False},
                                      headers={'Cache-Control':'no-store'})(scope, receive, send)
        sent = False
        try:
            async with power.request(foreground=foreground, join=site == 'same-origin') if api else nullcontext():
                if wake:
                    return await JSONResponse({'ready': True}, headers={'Cache-Control':'no-store'})(scope, receive, send)
                # Preserve encoded path/query, range, compressed bodies and redirects.
                raw = scope['raw_path']
                if scope['query_string']:
                    raw += b'?' + scope['query_string']
                url = self.origin.copy_with(raw_path=raw)
                upstream = httpx.Request(request.method, url, headers=headers(scope['headers']),
                                         content=request.stream())
                if request.method == 'GET' and path in ('/api/v1/speech/play', '/api/v1/phrase-tools/speech/play'):
                    # These endpoints wait for generated audio before replying.
                    await power.stack.ensure_worker()
                response = await self.client.send(upstream, stream=True)
                if api and request.method == 'POST':
                    power.check_jobs.set()
                try:
                    await send({'type':'http.response.start', 'status':response.status_code,
                                'headers':headers(response.headers.raw)})
                    sent = True
                    async for chunk in response.aiter_raw():
                        await send({'type':'http.response.body', 'body':chunk, 'more_body':True})
                    await send({'type':'http.response.body', 'body':b''})
                finally:
                    await response.aclose()
        except Sleeping:
            if statistics and power.sleeping:
                try:
                    response = power.stack.statistics.response(request)
                except (OSError, ValueError, KeyError, TypeError):
                    pass  # Missing or damaged snapshot: never wake or invent counts.
                else:
                    return await response(scope, receive, send)
            return await JSONResponse({'message':'Kotoba is asleep. Open the app or run ./kotoba wake.',
                                       'sleeping':power.sleeping}, status_code=503,
                                      headers={'Cache-Control':'no-store'})(scope, receive, send)
        except ClientDisconnect:
            return
        except (httpx.HTTPError, OSError, subprocess.SubprocessError, RuntimeError):
            if sent:
                raise
            await JSONResponse({'message':'Kotoba is unavailable. Retry when it reconnects.'},
                               status_code=502 if power.awake else 503,
                               headers={'Retry-After':'3'})(scope, receive, send)
