"""Process-local wakeups for the durable and temporary worker queues."""
import asyncio


class TrackWrites:
    """Keep the sleep guard active until the ASGI handler exits, even after disconnect."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope['type'] != 'http':
            return await self.app(scope, receive, send)
        path = scope['path']
        # An idle worker long poll is not demand. An actual claim transitions
        # an already visible pending/running job without removing it.
        writes = (scope['method'] in ('POST', 'PUT', 'PATCH', 'DELETE')
                  and path not in ('/api/v1/worker/claim', '/api/v1/graph/query'))
        if not writes and path not in ('/api/v1/speech/play', '/api/v1/phrase-tools/speech/play'):
            return await self.app(scope, receive, send)
        state = scope['app'].state
        state.writes_started += 1
        try:
            await self.app(scope, receive, send)
        finally:
            state.writes_finished += 1


class WorkerWakeup:
    # Fallback reads also discover expired durable leases and jobs written by
    # another API process. Notifications are an optimization, not queue state.
    RESCAN_SECONDS = 5

    def __init__(self):
        self.loop = asyncio.get_running_loop()
        self.revision = 0
        self.event = asyncio.Event()

    def notify(self):
        self.loop.call_soon_threadsafe(self._notify)

    def _notify(self):
        self.revision += 1
        self.event.set()
        self.event = asyncio.Event()

    async def wait(self, revision, timeout):
        # Capture revision before scanning the queue so a submission between
        # the scan and wait cannot disappear into a cleared event.
        if self.revision != revision:
            return
        try:
            await asyncio.wait_for(self.event.wait(), timeout)
        except TimeoutError:
            pass
