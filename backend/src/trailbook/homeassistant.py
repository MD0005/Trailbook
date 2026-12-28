"""Home Assistant notifications, only when running as an add-on.

Inside the add-on the Supervisor provides `SUPERVISOR_TOKEN` (with `homeassistant_api: true`
in config.yaml) and proxies Home Assistant's REST API at http://supervisor/core/api. Outside
Home Assistant there is no token and every call is a no-op. Only the standard library.
"""

from __future__ import annotations

import json
import logging
import os
import time
import urllib.error
import urllib.request

log = logging.getLogger("trailbook.homeassistant")

API_URL = "http://supervisor/core/api"
TIMEOUT_S = 10.0
RETRY_AFTER_S = 15.0  # a busy Home Assistant is asked once more after this


def available() -> bool:
    return bool(os.environ.get("SUPERVISOR_TOKEN"))


def _request(path: str, data: dict | None = None, method: str | None = None) -> int | None:
    """HTTP status of a call to Home Assistant's REST API (`method`, else POST with `data`,
    else GET); None without a token or when it did not answer, also not when asked again."""
    token = os.environ.get("SUPERVISOR_TOKEN")
    if not token:
        return None
    req = urllib.request.Request(
        f"{API_URL}/{path}",
        data=None if data is None else json.dumps(data).encode(),
        method=method or ("GET" if data is None else "POST"),
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
    )
    for again in (True, False):
        try:
            with urllib.request.urlopen(req, timeout=TIMEOUT_S) as resp:  # noqa: S310 (fixed host)
                return resp.status
        except urllib.error.HTTPError as exc:
            return exc.code
        except (urllib.error.URLError, OSError) as exc:
            if not again:
                log.warning("Home Assistant %s failed: %s", path, exc)
        if again:
            time.sleep(RETRY_AFTER_S)
    return None


def _call(service: str, data: dict) -> bool:
    status = _request(f"services/persistent_notification/{service}", data)
    return status is not None and 200 <= status < 300


def get_json(path: str):
    """The answer of a GET on Home Assistant's REST API, parsed; None without a token, when
    it did not answer or had nothing (e.g. an unknown entity)."""
    token = os.environ.get("SUPERVISOR_TOKEN")
    if not token:
        return None
    req = urllib.request.Request(f"{API_URL}/{path}", headers={"Authorization": f"Bearer {token}"})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT_S) as resp:  # noqa: S310 (fixed host)
            return json.loads(resp.read())
    except urllib.error.HTTPError as exc:
        if exc.code != 404:
            log.warning("Home Assistant %s failed: HTTP %s", path, exc.code)
    except (urllib.error.URLError, OSError, ValueError) as exc:
        log.warning("Home Assistant %s failed: %s", path, exc)
    return None


def set_state(entity_id: str, state: str, attributes: dict) -> bool:
    """Create or update an entity's state (it lives until Home Assistant restarts)."""
    status = _request(f"states/{entity_id}", {"state": state, "attributes": attributes})
    return status is not None and 200 <= status < 300


def has_state(entity_id: str) -> bool | None:
    """Whether Home Assistant knows the entity now (None: no answer)."""
    status = _request(f"states/{entity_id}")
    return None if status is None else status == 200


def remove_state(entity_id: str) -> bool:
    """Remove an entity made with `set_state` (also fine when it is already gone)."""
    status = _request(f"states/{entity_id}", method="DELETE")
    return status is not None and (200 <= status < 300 or status == 404)


def notify(notification_id: str, title: str, message: str) -> bool:
    """Create (or replace) a persistent notification. True when Home Assistant accepted it."""
    return _call("create", {"notification_id": notification_id, "title": title, "message": message})


def dismiss(notification_id: str) -> bool:
    """Remove a persistent notification (also fine when it is already gone)."""
    return _call("dismiss", {"notification_id": notification_id})
