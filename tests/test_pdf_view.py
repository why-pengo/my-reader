"""The PDF view's palette rules from docs/design.md, as declared in web/src/styles.scss.

The web unit tests run in jsdom, which does not load the app's global stylesheet, so the
declarations are checked here against the one stylesheet; pdf.spec.ts checks the DOM
carries the matching classes. The stylesheet is read inside the test, so a missing file
or rule fails this test alone rather than the collection.
"""

import re
from pathlib import Path

WEB = Path(__file__).parents[1] / "web" / "src"
STYLES = WEB / "styles.scss"

_RULE = re.compile(r"(?s)([^{}]+)\{([^{}]*)\}")


def _declarations(css: str, selector: str) -> dict[str, str]:
    """The declarations of the rule whose selector list contains ``selector``."""
    for selectors, body in _RULE.findall(css):
        if selector in [part.strip() for part in selectors.split(",")]:
            declarations = {}
            for line in body.splitlines():
                line = line.strip().rstrip(";")
                if ":" in line and not line.startswith("@"):
                    prop, value = line.split(":", 1)
                    declarations[prop.strip()] = " ".join(value.split())
            return declarations
    raise AssertionError(f"no rule for {selector} in web/src/styles.scss")


def _assert_declares(css: str, selector: str, **expected: str) -> None:
    actual = _declarations(css, selector)
    for prop, value in expected.items():
        prop = prop.replace("_", "-")
        assert (
            actual.get(prop) == value
        ), f"{selector} {prop} is {actual.get(prop)!r}, want {value!r}"


def test_pdf_pages_render_on_the_palette_background_with_filter_invert_1_hue_rotate_180deg():
    css = STYLES.read_text()
    _assert_declares(css, ".pdf__page", background="var(--color-bg)")
    _assert_declares(css, ".pdf__canvas", filter="invert(1) hue-rotate(180deg)")
