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
