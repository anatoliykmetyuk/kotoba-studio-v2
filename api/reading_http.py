"""Shared HTTP policy for live and sleeping Wishbook responses."""
from starlette.requests import Request
from starlette.responses import JSONResponse, Response


def reading_access(request: Request, allowed: str | None) -> dict[str, str] | Response:
    origin = request.headers.get('Origin')
    headers = {'Cache-Control': 'private, no-store', 'Vary': 'Origin'}
    if origin is not None:
        if not origin.startswith('https://') or origin != allowed:
            return JSONResponse({'detail':'Origin is not permitted'}, status_code=403, headers=headers)
        headers['Access-Control-Allow-Origin'] = origin
    if request.method != 'OPTIONS':
        return headers
    headers['Vary'] += ', Access-Control-Request-Method, Access-Control-Request-Headers, Access-Control-Request-Private-Network'
    if ('Access-Control-Allow-Origin' not in headers
            or request.headers.get('Access-Control-Request-Method') != 'GET'
            or request.headers.get('Access-Control-Request-Headers')):
        return Response(status_code=403, headers=headers)
    headers['Access-Control-Allow-Methods'] = 'GET'
    if request.headers.get('Access-Control-Request-Private-Network') == 'true':
        headers['Access-Control-Allow-Private-Network'] = 'true'
    return Response(status_code=204, headers=headers)
