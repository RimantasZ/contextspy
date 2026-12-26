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
from fastapi import FastAPI
from fastapi.testclient import TestClient

from contextspy.api.security import LocalOnlyMiddleware


def _client(bind="127.0.0.1"):
    app = FastAPI()
    app.add_middleware(LocalOnlyMiddleware, bind_addr=bind)

    @app.post("/x")
    def x():
        return {"ok": True}

    return TestClient(app, base_url="http://localhost:8000")


def test_same_origin_and_no_origin_allowed():
    c = _client()
    assert c.post("/x").status_code == 200
    assert c.post("/x", headers={"Origin": "http://localhost:8000"}).status_code == 200


def test_cross_origin_rejected():
    assert _client().post("/x", headers={"Origin": "https://evil.example"}).status_code == 403


def test_rebound_host_rejected():
    assert _client().post("/x", headers={"Host": "evil.example:8000"}).status_code == 403
