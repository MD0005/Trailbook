import asyncio

from starlette.testclient import TestClient

from trailbook import auth, ingress
from trailbook.api import create_app


def app_client(tmp_path, monkeypatch, addr, token="x"):
    monkeypatch.delenv(auth.ENV, raising=False)
    monkeypatch.delenv(ingress.ENV, raising=False)
    monkeypatch.setattr(ingress, "supervisor_ips", lambda: set())  # no network lookups
    if token:
        monkeypatch.setenv("SUPERVISOR_TOKEN", token)
    else:
        monkeypatch.delenv("SUPERVISOR_TOKEN", raising=False)
    return TestClient(create_app(tmp_path / "t.db"), client=(addr, 50000))


def test_only_the_supervisor_gets_in(tmp_path, monkeypatch):
    assert app_client(tmp_path, monkeypatch, "172.30.32.2").get("/api/info").status_code == 200
    other = app_client(tmp_path, monkeypatch, "172.30.33.5")
    r = other.get("/api/info")
    assert r.status_code == 403 and "Home Assistant" in r.text
    assert other.get("/").status_code == 403
    assert other.put("/api/settings", json={}).status_code == 403
    assert app_client(tmp_path, monkeypatch, "not-an-address").get("/api/info").status_code == 403


def test_a_header_cannot_stand_in_for_the_address(tmp_path, monkeypatch):
    c = app_client(tmp_path, monkeypatch, "172.30.33.5")
    r = c.get("/api/info", headers={"X-Forwarded-For": "172.30.32.2", "X-Real-IP": "172.30.32.2"})
    assert r.status_code == 403


def test_the_container_itself_and_the_mcp_paths(tmp_path, monkeypatch):
    assert app_client(tmp_path, monkeypatch, "127.0.0.1").get("/api/info").status_code == 200
    other = app_client(tmp_path, monkeypatch, "172.30.33.5")
    # the MCP answers by itself (its own token check), not with the guard's text
    assert "Open Trailbook" not in other.get("/mcp").text
    assert "Open Trailbook" not in other.get("/mcp/file/abc").text
    assert other.get("/mcp/file/a/../../api/info").status_code == 403


def test_the_address_list_can_be_changed(monkeypatch):
    monkeypatch.setenv(ingress.ENV, "10.0.0.7, 172.30.32.2")
    assert ingress.allowed_ips() == {"10.0.0.7", "172.30.32.2"}


def test_no_guard_outside_the_add_on(tmp_path, monkeypatch):
    c = app_client(tmp_path, monkeypatch, "172.30.33.5", token=None)
    assert c.get("/api/info").status_code == 200


def test_the_mcp_port_is_left_to_its_own_guard():
    seen = []

    async def app(scope, receive, send):
        seen.append(scope["path"])

    guard = ingress.IngressGuard(app, mcp_port=8100)
    scope = {"type": "http", "path": "/mcp", "client": ("9.9.9.9", 1), "server": ("h", 8100)}
    asyncio.run(guard(scope, None, None))
    assert seen == ["/mcp"]


def test_the_supervisor_under_another_address_is_found_by_name(tmp_path, monkeypatch):
    c = app_client(tmp_path, monkeypatch, "10.9.8.7")
    monkeypatch.setattr(ingress, "supervisor_ips", lambda: {"10.9.8.7"})
    assert c.get("/api/info").status_code == 200  # not the usual address, but the Supervisor
    stranger = app_client(tmp_path, monkeypatch, "172.30.33.5")
    monkeypatch.setattr(ingress, "supervisor_ips", lambda: {"10.9.8.7"})
    assert stranger.get("/api/info").status_code == 403
