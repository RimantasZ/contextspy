# Copyright 2026 Rimantas Zukaitis
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.
from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from contextspy.api.websocket import ConnectionManager
from contextspy.db.database import dispose_engine, init_db, startup_vacuum

logger = logging.getLogger(__name__)

_ws_manager = ConnectionManager()


def get_ws_manager() -> ConnectionManager:
    return _ws_manager


def create_app(settings=None) -> FastAPI:
    return _create_app(settings, local=False)


def create_app_local(settings=None) -> FastAPI:
    """Start reverse-proxy listeners instead of the forward proxy."""
    return _create_app(settings, local=True)


def _create_app(settings, *, local: bool) -> FastAPI:
    from contextspy.api.mcp import create_mcp_server
    from contextspy.config import Settings

    if settings is None:
        settings = Settings.load()

    mcp = create_mcp_server() if settings.web.bind_addr in {"127.0.0.1", "localhost", "::1"} else None

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        # Startup
        _ws_manager.set_loop(asyncio.get_event_loop())
        settings.ensure_dirs()
        init_db(settings.storage.db_path)
        startup_vacuum(settings)
        from contextspy.proxy import runner
        start = runner.start_local_proxies if local else runner.start_proxy
        stop = runner.stop_local_proxies if local else runner.stop_proxy
        start(settings, _ws_manager)
        try:
            if mcp:
                async with mcp.session_manager.run():
                    yield
            else:
                yield
        finally:
            stop()
            dispose_engine()

    app = FastAPI(title="ContextSpy (local)" if local else "ContextSpy", lifespan=lifespan)
    if mcp:
        app.add_route("/mcp", mcp.streamable_http_app())
    app.state.settings = settings
    app.state.ws_manager = _ws_manager

    # Routers
    from contextspy.api.routers import proxy as proxy_router
    from contextspy.api.routers import requests as requests_router
    from contextspy.api.routers import sessions as sessions_router
    from contextspy.api.routers import stats as stats_router
    from contextspy.api.routers import tokenize as tokenize_router

    app.include_router(sessions_router.router, prefix="/api")
    app.include_router(requests_router.router, prefix="/api")
    app.include_router(stats_router.router, prefix="/api")
    app.include_router(proxy_router.router, prefix="/api")
    app.include_router(tokenize_router.router, prefix="/api")

    # WebSocket
    @app.websocket("/api/ws")
    async def websocket_endpoint(websocket: WebSocket):
        await _ws_manager.connect(websocket)
        try:
            while True:
                # Keep connection alive; we only push from server side
                await websocket.receive_text()
        except WebSocketDisconnect:
            _ws_manager.disconnect(websocket)

    # Serve built React UI (production)
    ui_dist = Path(__file__).parent.parent / "_web"
    if ui_dist.exists():
        app.mount("/", StaticFiles(directory=str(ui_dist), html=True), name="ui")

        @app.exception_handler(404)
        async def spa_fallback(request: Request, exc: Exception) -> FileResponse | JSONResponse:
            if not request.url.path.startswith(("/api", "/mcp")):
                return FileResponse(str(ui_dist / "index.html"))
            return JSONResponse({"detail": "Not found"}, status_code=404)

    return app
