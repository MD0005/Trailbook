"""The language files: complete, matching the texts in the code, and served to the browser."""

import json
import re

import pytest
from starlette.testclient import TestClient

from trailbook import languages, sports
from trailbook.api import create_app

STATIC = languages.LANG_DIR.parent / "static"
CODES = [code for code, _ in languages.available() if code != languages.DEFAULT]
TEXT = r'"(?:[^"\\]|\\.)*"'
# texts built at run time: tt(name) of a name the code or the server holds in a list
FORMS = {"pl": 3}


def _keys_in_code() -> set[str]:
    keys = set()
    for path in STATIC.glob("*.js"):
        if path.name == "i18n.js":
            continue
        source = path.read_text(encoding="utf-8")
        keys |= {json.loads(m) for m in re.findall(rf"\btt\(({TEXT})", source)}
        for one, other in re.findall(rf'\bttn\((?:[^"\n]|"(?!,))*?, ({TEXT}), ({TEXT})', source):
            keys.add(f"{json.loads(one)}|{json.loads(other)}")
    return keys


def _holes(text: str) -> list[str]:
    return sorted(re.findall(r"\{\d+\}", text))


def _tags(text: str) -> list[str]:
    return sorted(re.findall(r"</?[a-z][^>]*>", text))


def test_the_languages_on_offer():
    assert languages.available()[0] == ("en", "English")
    assert len(CODES) >= 8
    assert set(CODES) >= {"pl", "nl", "de", "fr", "es", "it", "pt-BR", "da"}


@pytest.mark.parametrize("code", CODES)
def test_language_has_every_text(code):
    strings = languages.read(code)["strings"]
    wanted = _keys_in_code() | set(languages.read("errors"))
    wanted |= {t.en for t in sports.TYPES.values()} | {g[0] for g in sports.GROUPS.values()}
    assert not sorted(wanted - strings.keys())


def test_languages_have_the_same_texts():
    first = languages.read(CODES[0])["strings"].keys()
    for code in CODES[1:]:
        assert languages.read(code)["strings"].keys() == first, code


@pytest.mark.parametrize("code", CODES)
def test_translation_keeps_values_and_tags(code):
    wrong = []
    for key, text in languages.read(code)["strings"].items():
        if "|" in key:
            forms = text.split("|")
            holes = _holes(key.split("|")[1])
            ok = len(forms) == FORMS.get(code, 2) and all(_holes(f) == holes for f in forms[1:])
        else:
            ok = _holes(key) == _holes(text) and _tags(key) == _tags(text)
        if not ok or not text or '"' in re.sub(r"<[^>]*>", "", text):
            wrong.append((key, text))
    assert not wrong


@pytest.mark.parametrize(
    ("accept", "code"),
    [
        (None, "en"),
        ("nl-NL,nl;q=0.9,en;q=0.8", "nl"),
        ("pt-PT", "pt-BR"),
        ("en-US,pl;q=0.9", "en"),
        ("sv,de;q=0.5,da;q=0.7", "da"),
        ("ja,*;q=0.1", "en"),
        ("pl;q=0,x;q=bad", "en"),
    ],
)
def test_language_of_the_browser(accept, code):
    assert languages.of_browser(accept) == code


def test_the_browser_decides_until_someone_chooses(tmp_path):
    client = TestClient(create_app(tmp_path / "t.db"))
    dutch = {"Accept-Language": "nl-NL,nl;q=0.9"}
    assert client.get("/api/settings", headers=dutch).json()["language"] == "nl"
    assert "Instellingen" in client.get("/api/lang.js", headers=dutch).text
    client.put("/api/settings", json={"language": "en"})
    assert client.get("/api/settings", headers=dutch).json()["language"] == "en"
    assert client.get("/api/lang.js", headers=dutch).text == "window.TB_LANG = null;\n"


def test_every_language_has_its_own_address(tmp_path):
    """A browser or a proxy may keep a .js for hours: the page must ask for another address when
    the language changes, and an address must always give the same language."""
    client = TestClient(create_app(tmp_path / "t.db"))

    def address():
        return re.search(r'src="(api/lang\.js[^"]*)"', client.get("/").text)[1].replace(
            "&amp;", "&"
        )

    seen = {}
    for code, _ in languages.available():
        client.put("/api/settings", json={"language": code})
        seen[code] = address()
        assert re.fullmatch(rf"api/lang\.js\?lang={code}&v=[0-9a-f]{{16}}", seen[code])
    assert len(set(seen.values())) == len(seen)
    for code, url in seen.items():
        body = client.get("/" + url).text
        assert (f'"code":"{code}"' in body) == (code != "en")


def test_language_is_served_and_set(tmp_path):
    client = TestClient(create_app(tmp_path / "t.db"))
    assert client.get("/api/lang.js").text == "window.TB_LANG = null;\n"
    assert client.put("/api/settings", json={"language": "xx"}).status_code == 400
    assert client.put("/api/settings", json={"language": "nl"}).status_code == 200
    got = client.get("/api/settings").json()
    assert got["language"] == "nl"
    assert ["nl", "Nederlands"] in got["languages"]
    answer = client.get("/api/lang.js")
    data = json.loads(answer.text.removeprefix("window.TB_LANG = ").rstrip(";\n"))
    assert data["code"] == "nl"
    assert data["strings"]["Settings"] == "Instellingen"
    again = client.get("/api/lang.js", headers={"If-None-Match": answer.headers["etag"]})
    assert again.status_code == 304


@pytest.mark.parametrize("code", CODES)
def test_note_after_a_hash_stays_out_of_the_text(code):
    """ "Light##theme" and "W#" say what the word is for: that part is never shown."""
    strings = languages.read(code)["strings"]
    assert not [k for k, text in strings.items() if "#" in k and "href" not in k and "#" in text]
