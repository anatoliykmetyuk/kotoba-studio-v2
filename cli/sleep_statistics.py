"""Serve aggregate counts without a database while the graph cannot change."""
import json
from datetime import date, timedelta
from pathlib import Path
from tempfile import NamedTemporaryFile

from starlette.responses import JSONResponse, Response

from api import statistics
from api.reading_http import reading_access

TOTALS = '/api/v1/statistics'
HISTORY = TOTALS + '/history'
READING = TOTALS + '/reading-history'
PASSIVE = (TOTALS, HISTORY, READING)


class SleepStatistics:
    def __init__(self, runtime, allowed_origin):
        self.path = runtime / 'sleep-statistics.json'
        self.allowed_origin = allowed_origin
        self.data = None

    async def capture(self, client, origin, auth):
        # The lifecycle gate is held, work has drained and the API is still live.
        response = await client.get(origin + '/api/v1/worker/sleep-statistics', headers=auth, timeout=30)
        response.raise_for_status()
        data = response.json()
        with NamedTemporaryFile('w', dir=self.path.parent, delete=False) as out:
            temporary = Path(out.name)
            try:
                json.dump(data, out, separators=(',', ':'))
                out.flush()
                temporary.replace(self.path)
            finally:
                temporary.unlink(missing_ok=True)
        self.data = data

    def response(self, request):
        path = request.scope['path']
        headers = {'Cache-Control':'private, no-store'}
        if path == READING:
            headers = reading_access(request, self.allowed_origin)
            if isinstance(headers, Response):
                return headers
        elif request.method == 'OPTIONS':
            return JSONResponse({'detail':'Method Not Allowed'}, status_code=405, headers={'Allow':'GET'})
        if self.data is None:
            self.data = json.loads(self.path.read_bytes())
        today = statistics.tokyo_day()
        if path == TOTALS:
            body = self.data['totals']
        elif path == HISTORY:
            body = {'today':today, 'days':self.data['days']}
        else:
            first = (date.fromisoformat(today) - timedelta(days=364)).isoformat()
            recorded = set(self.data['recorded'])
            body = {'days':[{'day':r['day'], 'reading':r['reading']} for r in self.data['days']
                            if first <= r['day'] <= today and r['day'] in recorded]}
        return JSONResponse(body, headers=headers)
