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

from contextspy.api.security import LocalOnlyMiddleware
from contextspy.api.websocket import ConnectionManager
from contextspy.db.database import dispose_engine, init_db, startup_vacuum

logger = logging.getLogger(__name__)

_ws_manager = ConnectionManager()


def get_ws_manager() -> ConnectionManager:
    return _ws_manager


def create_app(settings=None) -> FastAPI:
    from contextspy.config import Settings

    if settings is None:
        settings = Settings.load()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        # Startup
        _ws_manager.set_loop(asyncio.get_event_loop())
        settings.ensure_dirs()
        init_db(settings.storage.db_path)
        startup_vacuum(settings)
        # Start proxy
        from contextspy.proxy.runner import start_proxy
        start_proxy(settings, _ws_manager)
        yield
        # Shutdown
        from contextspy.proxy.runner import stop_proxy
        stop_proxy()
        dispose_engine()

    app = FastAPI(title="ContextSpy", lifespan=lifespan)
    app.add_middleware(LocalOnlyMiddleware, bind_addr=settings.web.bind_addr)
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
            if not request.url.path.startswith("/api"):
                return FileResponse(str(ui_dist / "index.html"))
            return JSONResponse({"detail": "Not found"}, status_code=404)

    return app


def create_app_local(settings=None) -> FastAPI:
    """FastAPI app factory for local reverse-proxy mode.

    Like create_app but starts reverse-proxy listeners instead of the forward
    proxy.  The CA-cert check and forward proxy are both skipped — no TLS
    interception is needed when the upstream is a plain-HTTP localhost server.
    """
    from contextspy.config import Settings

    if settings is None:
        settings = Settings.load()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        _ws_manager.set_loop(asyncio.get_event_loop())
        settings.ensure_dirs()
        init_db(settings.storage.db_path)
        startup_vacuum(settings)
        from contextspy.proxy.runner import start_local_proxies
        start_local_proxies(settings, _ws_manager)
        yield
        from contextspy.proxy.runner import stop_local_proxies
        stop_local_proxies()
        dispose_engine()

    app = FastAPI(title="ContextSpy (local)", lifespan=lifespan)
    app.add_middleware(LocalOnlyMiddleware, bind_addr=settings.web.bind_addr)
    app.state.settings = settings
    app.state.ws_manager = _ws_manager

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

    @app.websocket("/api/ws")
    async def websocket_endpoint(websocket: WebSocket):
        await _ws_manager.connect(websocket)
        try:
            while True:
                await websocket.receive_text()
        except WebSocketDisconnect:
            _ws_manager.disconnect(websocket)

    ui_dist = Path(__file__).parent.parent / "_web"
    if ui_dist.exists():
        app.mount("/", StaticFiles(directory=str(ui_dist), html=True), name="ui")

        @app.exception_handler(404)
        async def spa_fallback(request: Request, exc: Exception) -> FileResponse | JSONResponse:
            if not request.url.path.startswith("/api"):
                return FileResponse(str(ui_dist / "index.html"))
            return JSONResponse({"detail": "Not found"}, status_code=404)

    return app
