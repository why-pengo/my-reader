"""The bundled OpenDyslexic fonts and the web app manifest, as the build ships them.

Issue #24: the reader renders in a locally bundled OpenDyslexic — no CDN, no external
URL — and the app installs as a PWA from a web app manifest linked from index.html.
The web unit tests run in jsdom, which neither loads the global stylesheet nor fetches
fonts or the manifest, so the criteria are checked here against the build inputs:
web/src/styles.scss, the files under web/public, web/src/index.html and angular.json.
"""

import json
import re
import struct
from collections import namedtuple
from pathlib import Path

WEB = Path(__file__).parents[1] / "web"
PUBLIC = WEB / "public"
# Strip SCSS line comments first: a comment glued to a selector (e.g. the one above
# .reader) would otherwise end up inside the selector text the rule parser matches on.
STYLES = re.sub(r"(?m)^\s*//[^\n]*$", "", (WEB / "src" / "styles.scss").read_text())
INDEX = (WEB / "src" / "index.html").read_text()
ANGULAR = json.loads((WEB / "angular.json").read_text())

_RULE = re.compile(r"(?s)([^{}]+)\{([^{}]*)\}")
_FACE = re.compile(r"(?s)@font-face\s*\{([^{}]*)\}")
_URL = re.compile(r"url\(\s*['\"]?([^'\")]+)['\"]?\s*\)")
_LINK = re.compile(r"(?i)<link\b[^>]*>")
_ATTR = re.compile(r"([\w-]+)\s*=\s*\"([^\"]*)\"")
_SIZES = re.compile(r"(\d+)x(\d+)")

FontFace = namedtuple("FontFace", "raw declarations")


def _declarations(selector: str) -> dict[str, str]:
    """The declarations of the rule whose selector list contains ``selector``."""
    for selectors, body in _RULE.findall(STYLES):
        if selector in [part.strip() for part in selectors.split(",")]:
            declarations = {}
            for line in body.splitlines():
                line = line.strip().rstrip(";")
                if ":" in line and not line.startswith("@"):
                    prop, value = line.split(":", 1)
                    declarations[prop.strip()] = " ".join(value.split())
            return declarations
    raise AssertionError(f"no rule for {selector} in web/src/styles.scss")


def _font_faces() -> list[FontFace]:
    """Every ``@font-face`` block in the stylesheet: its raw text and declarations."""
    faces = []
    for raw in _FACE.findall(STYLES):
        declarations = {}
        for line in raw.splitlines():
            line = line.strip().rstrip(";")
            if ":" in line:
                prop, value = line.split(":", 1)
                declarations[prop.strip()] = " ".join(value.split())
        faces.append(FontFace(raw, declarations))
    return faces


def _opendyslexic_face(weight: str) -> FontFace:
    """The OpenDyslexic ``@font-face`` block declaring ``weight``."""
    for face in _font_faces():
        family = face.declarations.get("font-family", "").strip("\"'")
        if family == "OpenDyslexic" and face.declarations.get("font-weight") == weight:
            return face
    raise AssertionError(f"no @font-face for OpenDyslexic weight {weight} in web/src/styles.scss")


def _font_url(face: FontFace) -> str:
    """The ``url(...)`` path of an ``@font-face`` block's ``src``."""
    match = _URL.search(face.declarations.get("src", ""))
    if match is None:
        raise AssertionError(f"@font-face block has no url(): {face.raw!r}")
    return match.group(1)


def _manifest() -> dict:
    """The parsed web app manifest under web/public."""
    path = PUBLIC / "manifest.webmanifest"
    assert path.is_file(), f"{path} does not exist"
    return json.loads(path.read_text())


def test_styles_declare_opendyslexic_regular_and_bold_from_bundled_files_with_no_external_url():
    for weight in ("400", "700"):
        face = _opendyslexic_face(weight)
        assert (
            "http://" not in face.raw and "https://" not in face.raw
        ), f"@font-face for weight {weight} references an external URL: {face.raw!r}"
        src = face.declarations.get("src", "").replace('"', "'")
        assert "format('woff2')" in src, f"weight {weight} src is not woff2: {src!r}"
        url = _font_url(face)
        assert url.startswith("/fonts/"), f"weight {weight} url is not under /fonts/: {url!r}"
        font_file = PUBLIC / url.lstrip("/")
        assert font_file.is_file(), f"{font_file} does not exist"


def test_the_built_app_serves_both_font_files():
    for weight in ("400", "700"):
        url = _font_url(_opendyslexic_face(weight))
        font_file = PUBLIC / url.lstrip("/")
        assert font_file.is_file(), f"{font_file} does not exist"
        assert font_file.read_bytes()[:4] == b"wOF2", f"{font_file} is not a woff2 file"
    assets = ANGULAR["projects"]["web"]["architect"]["build"]["options"]["assets"]
    assert any(
        entry.get("input") == "public" and entry.get("glob") == "**/*" for entry in assets
    ), f"angular.json does not copy public/**/* into the build: {assets!r}"


def test_the_reader_text_and_the_library_titles_and_header_use_opendyslexic():
    for selector in (".reader", ".library__heading", ".library__title"):
        family = _declarations(selector)["font-family"]
        assert family.startswith("OpenDyslexic"), f"{selector} font-family is {family!r}"


def test_the_app_serves_a_web_app_manifest_with_name_icons_and_display_standalone_linked_from_index_html():
    manifest = _manifest()
    name = manifest.get("name")
    assert isinstance(name, str) and name, f"manifest name is not a non-empty string: {name!r}"
    icons = manifest.get("icons")
    assert isinstance(icons, list) and icons, f"manifest icons is not a non-empty list: {icons!r}"
    for icon in icons:
        assert icon.get("src"), f"icon has no src: {icon!r}"
        assert icon.get("sizes"), f"icon has no sizes: {icon!r}"
    assert manifest.get("display") == "standalone", "manifest display is not standalone"
    hrefs = []
    for tag in _LINK.findall(INDEX):
        attrs = dict(_ATTR.findall(tag))
        if "manifest" in attrs.get("rel", "").lower():
            hrefs.append(attrs.get("href", ""))
    assert hrefs, 'index.html has no <link rel="manifest">'
    assert any(
        href.split("?")[0].endswith("manifest.webmanifest") for href in hrefs
    ), f"index.html manifest link does not point at the manifest file: {hrefs!r}"


def test_the_manifest_icons_exist_in_the_build_at_the_sizes_it_lists():
    manifest = _manifest()
    for icon in manifest.get("icons", []):
        path = PUBLIC / icon["src"].lstrip("/")
        assert path.is_file(), f"{path} does not exist"
        data = path.read_bytes()
        assert data[:8] == b"\x89PNG\r\n\x1a\n", f"{path} is not a PNG file"
        width, height = struct.unpack(">II", data[16:24])
        match = _SIZES.fullmatch(icon["sizes"].strip())
        assert match, f"icon sizes {icon['sizes']!r} is not WxH"
        assert (width, height) == (
            int(match.group(1)),
            int(match.group(2)),
        ), f"{path} is {width}x{height}, manifest lists {icon['sizes']!r}"
