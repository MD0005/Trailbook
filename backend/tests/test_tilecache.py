import os
import time

from trailbook import basemap


def put(cache, name, size, age_s):
    path = cache.dir / "osm" / "1" / "0" / f"{name}.png"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"x" * size)
    t = time.time() - age_s
    os.utime(path, (t, t))
    return path


def test_trim_removes_the_least_recently_used(tmp_path):
    cache = basemap.TileCache(tmp_path, limit_bytes=1000)
    old, mid, new = (put(cache, n, 300, a) for n, a in (("a", 900), ("b", 500), ("c", 100)))
    keep = put(cache, "d", 300, 10)  # 1200 bytes: over the limit, down to 80% = 800
    assert cache.trim() == 2
    assert not old.exists() and not mid.exists()
    assert new.exists() and keep.exists()
    assert cache.trim() == 0  # under the limit: nothing happens


def test_no_limit(tmp_path):
    cache = basemap.TileCache(tmp_path, limit_bytes=0)
    put(cache, "a", 5000, 10)
    assert cache.trim() == 0


def test_limit_from_the_environment(tmp_path, monkeypatch):
    assert basemap.TileCache(tmp_path).limit == basemap.DEFAULT_LIMIT_MB * 1024 * 1024
    monkeypatch.setenv("TRAILBOOK_TILE_CACHE_MB", "2")
    assert basemap.TileCache(tmp_path).limit == 2 * 1024 * 1024
    monkeypatch.setenv("TRAILBOOK_TILE_CACHE_MB", "many")
    assert basemap.TileCache(tmp_path).limit == basemap.DEFAULT_LIMIT_MB * 1024 * 1024


def test_a_tile_read_again_is_kept(tmp_path):
    cache = basemap.TileCache(tmp_path, limit_bytes=800)
    a = put(cache, "a", 300, 3 * 86400)  # the oldest, but read just now
    b = put(cache, "b", 300, 2 * 86400)
    c = put(cache, "c", 300, 100)
    url = basemap.DEFAULT_URL
    assert cache.path(url, 1, 0, 0) == tmp_path / "osm" / "1" / "0" / "0.png"
    os.replace(a, cache.path(url, 1, 0, 0))  # the tile (1, 0, 0) is `a`
    cache.get(url, 1, 0, 0)  # a read marks it as used
    assert cache.trim() == 1
    assert not b.exists() and c.exists() and cache.path(url, 1, 0, 0).exists()


def test_writing_new_tiles_trims(tmp_path, monkeypatch):
    class Resp:
        headers = type("H", (), {"get_content_type": lambda self: "image/png"})()

        def read(self):
            return b"y" * 400

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    monkeypatch.setattr(basemap.urllib.request, "urlopen", lambda r, timeout: Resp())
    monkeypatch.setattr(basemap, "TRIM_EVERY_BYTES", 1)  # look after every tile
    cache = basemap.TileCache(tmp_path, limit_bytes=1000)
    for x in range(6):
        cache.get(basemap.DEFAULT_URL, 2, x, 0)
    size = sum(p.stat().st_size for p in tmp_path.rglob("*.png"))
    assert size <= 1000
