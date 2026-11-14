import json
import logging

import pytest
from fastapi.testclient import TestClient

from embodied_carbon import serve, web


def test_tls_off_without_env(monkeypatch):
    monkeypatch.delenv("ENGINE_TLS_CERT", raising=False)
    monkeypatch.delenv("ENGINE_TLS_KEY", raising=False)
    assert serve.tls_options() == {}


def test_tls_half_set_refuses_to_start(monkeypatch, tmp_path):
    cert = tmp_path / "engine.crt"
    cert.write_text("x")
    monkeypatch.setenv("ENGINE_TLS_CERT", str(cert))
    monkeypatch.setenv("ENGINE_TLS_KEY", str(tmp_path / "missing.key"))
    with pytest.raises(SystemExit):
        serve.tls_options()


def test_tls_on(monkeypatch, tmp_path):
    for name in ("engine.crt", "engine.key"):
        (tmp_path / name).write_text("x")
    monkeypatch.setenv("ENGINE_TLS_CERT", str(tmp_path / "engine.crt"))
    monkeypatch.setenv("ENGINE_TLS_KEY", str(tmp_path / "engine.key"))
    assert serve.tls_options() == {
        "ssl_certfile": str(tmp_path / "engine.crt"),
        "ssl_keyfile": str(tmp_path / "engine.key"),
    }


def test_json_log_line():
    record = logging.LogRecord("engine", logging.INFO, __file__, 1, "request", None, None)
    record.fields = {"status": 200, "path": "/api/health"}
    line = json.loads(serve.JsonFormatter().format(record))
    assert line["msg"] == "request" and line["status"] == 200 and line["level"] == "info"


def test_request_id_passed_back(monkeypatch):
    monkeypatch.setattr(web, "TOKEN", "")
    res = TestClient(web.app).get("/api/samples", headers={"x-request-id": "abc123"})
    assert res.status_code == 200
    assert res.headers["x-request-id"] == "abc123"


def test_wrong_token_refused(monkeypatch):
    monkeypatch.setattr(web, "TOKEN", "right-token")
    res = TestClient(web.app).get("/api/samples", headers={"x-engine-token": "wrong"})
    assert res.status_code == 401
