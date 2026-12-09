"""The library's visual values from docs/design.md, as declared in web/src/styles.scss.

The web unit tests run in jsdom, which does not load the app's global stylesheet, so the
values themselves are checked here against the one stylesheet; library.spec.ts checks the
DOM carries the matching classes. Every rule in the app lives in that one file (AGENTS.md).
"""

import re
from pathlib import Path

WEB = Path(__file__).parents[1] / "web" / "src"
STYLES = (WEB / "styles.scss").read_text()
TEMPLATE = (WEB / "app" / "library" / "library.html").read_text()

_RULE = re.compile(r"(?s)([^{}]+)\{([^{}]*)\}")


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


def _assert_declares(selector: str, **expected: str) -> None:
    actual = _declarations(selector)
    for prop, value in expected.items():
        prop = prop.replace("_", "-")
        assert (
            actual.get(prop) == value
        ), f"{selector} {prop} is {actual.get(prop)!r}, want {value!r}"


def test_the_list_layout_row_is_12px_apart_with_a_pdf_or_md_badge_title_meta_and_track():
    _assert_declares(
        ".library__row",
        background="var(--color-bar)",
        border="1px solid var(--color-line)",
        border_radius="14px",
        padding="20px",
    )
    _assert_declares(".library__row + .library__row", margin_top="12px")
    _assert_declares(".library__badge", width="56px", height="72px")
    title = _declarations(".library__title")
    assert title["font-family"].startswith("OpenDyslexic")
    assert title["font-size"] == "19px"
    assert title["font-weight"] == "700"
    _assert_declares(".library__meta", font="14px system-ui, sans-serif")
    _assert_declares(".library__progress-track", background="var(--color-line)")
    _assert_declares(".library__progress-fill", background="var(--color-accent)")


def test_the_header_shows_library_in_opendyslexic_30px_bold_and_an_add_button_accepting_pdf_and_md():
    heading = _declarations(".library__heading")
    assert heading["font-family"].startswith("OpenDyslexic")
    assert heading["font-size"] == "30px"
    assert heading["font-weight"] == "700"
    _assert_declares(".library__add", height="48px", background="var(--color-accent)")
    assert 'accept=".pdf,.md"' in TEMPLATE


def test_a_failed_document_shows_the_error_in_the_warn_colour():
    _assert_declares(".library__error", color="var(--color-warn)")
    warn = re.search(r"--color-warn:\s*(#[0-9a-fA-F]{6})", STYLES)
    assert warn is not None
    assert warn.group(1).lower() == "#f0a08a"


def test_every_control_is_at_least_44_by_44px():
    for selector in (
        ".library__add",
        ".library__delete",
        ".library__confirm-delete",
        ".library__confirm-cancel",
        ".library__title",
        ".library__pdf-link",
    ):
        _assert_declares(selector, min_width="44px", min_height="44px")
