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
import asyncio
from datetime import datetime, timezone

import httpx
import pytest
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client

from contextspy.api.main import create_app, create_app_local
from contextspy.config import Settings
from contextspy.db import crud
from contextspy.db.database import get_db
from contextspy.db.models import BlockContent, BlockRecord, Request, ToolStat
from contextspy.proxy import runner


@pytest.mark.parametrize("factory", [create_app, create_app_local])
def test_mcp_live_reads(factory, tmp_path, monkeypatch):
    for name in ("start_proxy", "stop_proxy", "start_local_proxies", "stop_local_proxies"):
        monkeypatch.setattr(runner, name, lambda *args: None)
    settings = Settings(config_dir=tmp_path)
    settings.storage.db_path = tmp_path / "test.db"
    app = factory(settings)

    async def exercise():
        async with (
            app.router.lifespan_context(app),
            httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                              base_url="http://127.0.0.1:5173") as http,
            streamable_http_client("http://127.0.0.1:5173/mcp", http_client=http) as (read, write, _),
            ClientSession(read, write) as client,
        ):
            await client.initialize()
            tools = (await client.list_tools()).tools
            assert {t.name for t in tools} == {
                "list_sessions", "get_stats", "list_requests", "get_request",
                "list_blocks", "get_tool_stats", "get_hotspots", "compare_sessions", "compare_tools",
            }
            assert all(t.annotations.readOnlyHint for t in tools)

            async def call(name, **args):
                result = await client.call_tool(name, args)
                assert not result.isError, result.content
                assert "SECRET" not in result.model_dump_json()
                return result.structuredContent

            assert (await call("list_sessions"))["sessions"] == []
            with get_db() as db:
                sid = crud.create_session(db, "live").id
                db.add(Request(id="r", timestamp=datetime.now(timezone.utc), session_id=sid,
                               session_seq=1, provider="openai", endpoint="/v1/responses",
                               tokens_total_input=10, raw_request_body="SECRET", raw_response_body="SECRET"))
                db.flush()
                db.add(BlockContent(hash="hash", content="SECRET"))
                for i in range(2):
                    db.add(BlockRecord(request_id="r", direction="input", block_type="text",
                                       position=i, token_count=5, content_hash="hash"))

            assert (await call("list_sessions"))["sessions"][0]["id"] == sid
            assert (await call("get_stats", session_id=sid))["tokens_total_input"] == 10
            assert (await call("list_requests", session_id=sid))["requests"][0]["id"] == "r"
            assert (await call("list_requests", provider="other"))["requests"] == []
            assert (await call("get_request", request_id="r"))["tokens_total_input"] == 10
            page = await call("list_blocks", request_id="r", limit=1)
            assert page["next_offset"] == 1
            assert (await call("list_blocks", request_id="r", offset=1))["blocks"][0]["position"] == 1
            assert (await call("get_tool_stats", request_id="r"))["tools"] == []
            assert (await call("get_hotspots", session_id=sid, group="block"))["rows"][0]["total_tokens"] == 10
            with get_db() as db:
                base = db.get(Request, "r")
                base.tokens_tool_results = 5
                base.duration_ms = 100
                base.status_code = 200
                base.cache_read_tokens = 2
                base.cache_creation_tokens = 6
                base.provider_input_tokens = 10
                crud.end_session(db, sid)
                other = crud.create_session(db, "other").id
                crud.end_session(db, other)
                empty = crud.create_session(db, "empty").id
                for i in range(2):
                    db.add(Request(id=f"other{i}", session_id=other, session_seq=i+1,
                                   timestamp=datetime.now(timezone.utc), provider="openai",
                                   endpoint="/v1/responses", tokens_total_input=8,
                                   tokens_tool_results=2, status_code=500 if i else None,
                                   provider_input_tokens=8, cache_read_tokens=4 if i else None))
                db.flush()
                db.add_all([
                    ToolStat(request_id="r", tool_name="removed", definition_tokens=1),
                    ToolStat(request_id="r", tool_name="shared", definition_tokens=1, result_tokens=5),
                    ToolStat(request_id="other0", tool_name="shared", definition_tokens=5, result_tokens=1),
                    ToolStat(request_id="other1", tool_name="added", definition_tokens=2),
                ])

            args = {"baseline_id": sid, "session_ids": [sid, other, empty]}
            report = await call("compare_sessions", **args)
            assert report["baseline"]["metrics"]["cache_read_pct"] == 20
            changed, blank = report["comparisons"]
            assert changed["session"]["id"] == other
            assert changed["delta"]["tokens_total_input"] == 6
            assert changed["change_pct"]["tokens_total_input"] == 60
            assert changed["change_pct"]["input_per_request"] == -20
            assert changed["delta"]["tool_results_pct"] == -25
            assert changed["delta"]["cache_read_pct"] == 30
            assert changed["metrics"]["cache_reporting_requests"] == 1
            assert changed["metrics"]["error_pct"] == 100
            assert changed["change_pct"]["error_count"] is None
            assert changed["delta"]["latency_p95_ms"] is None
            assert blank["metrics"]["input_per_request"] is None
            assert blank["metrics"]["cache_read_pct"] is None

            first = await call("compare_tools", **args, limit=1)
            assert first["total_tools"] == 3
            shared = first["tools"][0]
            assert shared["tool_name"] == "shared"
            delta = shared["comparisons"][0]["delta"]
            assert delta == {"definition_tokens": 4, "result_tokens": -4,
                             "total_tokens": 0, "tokens_per_request": -3,
                             "definition_tokens_per_request": 1.5, "result_tokens_per_request": -4.5}
            rest = await call("compare_tools", baseline_id=sid, session_ids=[other, empty],
                              offset=first["next_offset"])
            assert rest["next_offset"] is None
            added, removed = rest["tools"]
            assert not added["baseline"]["present"]
            assert added["comparisons"][0]["change_pct"]["total_tokens"] is None
            assert not removed["comparisons"][0]["present"]
            assert removed["comparisons"][0]["change_pct"]["total_tokens"] == -100
            assert removed["comparisons"][1]["metrics"]["tokens_per_request"] is None
            for name in ("compare_sessions", "compare_tools"):
                for ids in ([], [sid], [other, other], ["missing"], [other] * 11):
                    assert (await client.call_tool(name, {"baseline_id": sid, "session_ids": ids})).isError

            assert (await client.call_tool("get_request", {"request_id": "missing"})).isError
            assert (await client.call_tool("list_requests", {"limit": 51})).isError
            assert (await http.get("/api/sessions")).status_code == 200
            assert (await http.post("/mcp", json={}, headers={"Origin": "https://example.org"})).status_code == 403

    asyncio.run(exercise())


def test_no_mcp_for_network_bind():
    settings = Settings()
    settings.web.bind_addr = "0.0.0.0"
    assert not any(getattr(r, "path", None) == "/mcp" for r in create_app(settings).routes)
