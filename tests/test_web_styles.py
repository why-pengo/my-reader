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
        # A ``//`` comment line above a rule sticks to its selector list (the regex takes
        # everything up to the brace), so drop comment lines before matching selectors.
        selectors = "\n".join(
            line for line in selectors.splitlines() if not line.lstrip().startswith("//")
        )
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


READER_TEMPLATE = (WEB / "app" / "reader" / "reader.html").read_text()


def test_the_reader_shows_a_64px_top_bar_with_a_back_link_the_title_a_pdf_link_and_an_aa_button():
    _assert_declares(
        ".reader__top",
        height="64px",
        background="var(--color-bar)",
        border_bottom="1px solid var(--color-line)",
    )
    for cls in ("reader__back", "reader__title", "reader__pdf", "reader__aa"):
        assert cls in READER_TEMPLATE


def test_the_reader_shows_a_56px_bottom_bar_with_chapter_n_of_m_a_progress_track_and_percentage():
    _assert_declares(".reader__bottom", height="56px")
    _assert_declares(".reader__track", height="4px", background="var(--color-line)")
    _assert_declares(".reader__fill", background="var(--color-accent)")


def test_the_text_column_is_centred_with_max_width_equal_to_the_column_width_setting_and_padding_96px_top_40px_sides_120px_bottom():
    _assert_declares(".reader__column", margin="0 auto", max_width="var(--column-width)")
    _assert_declares(".reader__column", padding="96px 40px 120px")
    _assert_declares(":root", **{"--column-width": "100%"})


def test_the_column_width_includes_its_padding_so_every_slider_step_narrows_the_text():
    _assert_declares(".reader__column", box_sizing="border-box")


def test_h1_renders_at_1_45em_bold_and_h2_at_1_1em_bold_in_the_accent_colour():
    _assert_declares(".reader__column h1", font_size="1.45em", font_weight="700")
    _assert_declares(
        ".reader__column h2", font_size="1.1em", font_weight="700", color="var(--color-accent)"
    )


def test_no_reader_column_rule_declares_a_literal_line_height():
    # The line-height slider sets ``--line-height`` on the store; a literal line height on
    # any ``.reader__column`` rule (the chapter headings included) would pin that text and
    # the slider would never move it, so every such rule must declare ``var(--line-height)``.
    for selectors, body in _RULE.findall(STYLES):
        # A ``//`` comment line above a rule sticks to its selector list (the regex takes
        # everything up to the brace), so drop comment lines before matching selectors.
        selectors = "\n".join(
            line for line in selectors.splitlines() if not line.lstrip().startswith("//")
        )
        for selector in (part.strip() for part in selectors.split(",")):
            if not selector.startswith(".reader__column"):
                continue
            for line in body.splitlines():
                line = line.strip().rstrip(";")
                if line.startswith("line-height:"):
                    value = " ".join(line.split(":", 1)[1].split())
                    assert (
                        "var(--line-height)" in value
                    ), f"{selector} hard-codes line-height: {value}"
    # The heading itself must carry no line-height at all, so it inherits the store's.
    assert "line-height" not in _declarations(".reader__column h1")


def test_figures_render_on_a_white_backing_with_an_8px_radius_and_filter_invert_1_hue_rotate_180deg():
    _assert_declares(
        ".reader__block img",
        background="#fff",
        border_radius="8px",
        filter="invert(1) hue-rotate(180deg)",
    )


def test_every_reader_control_is_at_least_44_by_44px():
    for selector in (".reader__back", ".reader__pdf", ".reader__aa"):
        _assert_declares(selector, min_width="44px", min_height="44px")


def test_a_saved_paragraph_scrolls_clear_of_the_64px_top_bar():
    _assert_declares(".reader__block", scroll_margin_top="64px")


def test_the_settings_sheet_is_a_bottom_sheet_with_20px_top_corners():
    # ``_declarations`` keeps values as written, and the sheet will carry ``bottom: 0``,
    # so the declaration reads '0', not '0px'.
    _assert_declares(
        ".settings-sheet",
        position="fixed",
        bottom="0",
        background="var(--color-bar)",
        border_radius="20px 20px 0 0",
    )


def test_every_control_in_the_settings_sheet_is_at_least_44_by_44px():
    for selector in (
        ".settings-sheet__slider",
        ".settings-sheet__palette",
        ".settings-sheet__done",
    ):
        _assert_declares(selector, min_width="44px", min_height="44px")


def test_the_selected_palette_button_has_a_2px_accent_ring():
    _assert_declares(
        ".settings-sheet__palette--selected", box_shadow="0 0 0 2px var(--color-accent)"
    )


def test_the_reader_text_uses_the_text_size_line_height_letter_and_word_spacing_settings():
    # The four reading variables live on .reader__column, not .reader, so the bars and the
    # settings sheet never inherit the reader text's typography.
    _assert_declares(
        ".reader__column",
        font_size="var(--text-size)",
        line_height="var(--line-height)",
        letter_spacing="var(--letter-spacing)",
        word_spacing="var(--word-spacing)",
    )
    column = _declarations(".reader__column")
    assert "px" not in column["font-size"]
    assert re.fullmatch(r"[0-9.]+", column["line-height"]) is None


def test_the_reader_bars_and_settings_sheet_use_fixed_ui_typography():
    # The bars and the sheet are UI chrome, not reading text: they get a literal font size
    # and normal spacing instead of the reader text variables, so a 34px / 2.4 setting
    # cannot overflow the 64px top bar or restyle the sheet's controls.
    for selector in (".reader__top", ".reader__bottom", ".settings-sheet"):
        _assert_declares(
            selector,
            line_height="normal",
            letter_spacing="normal",
            word_spacing="normal",
        )
        declarations = _declarations(selector)
        font_size = declarations["font-size"]
        assert (
            "px" in font_size and "var(" not in font_size
        ), f"{selector} font-size is {font_size!r}, want a literal px value"
        for variable in ("--text-size", "--line-height", "--letter-spacing", "--word-spacing"):
            for prop, value in declarations.items():
                assert variable not in value, f"{selector} {prop} mentions {variable}: {value!r}"


def test_the_settings_sheet_template_carries_the_sheet_classes():
    # Read lazily: the template does not exist until the implementation lands, and a
    # missing file must fail this test alone, not the whole module's collection.
    template = (WEB / "app" / "settings-sheet" / "settings-sheet.html").read_text()
    for cls in (
        "settings-sheet",
        "settings-sheet__slider",
        "settings-sheet__palette",
        "settings-sheet__done",
    ):
        assert cls in template


def test_the_bars_in_the_reader_and_the_pdf_view_use_system_ui_not_opendyslexic():
    PDF_TEMPLATE = (WEB / "app" / "pdf" / "pdf.html").read_text()
    for selector in (".reader__top", ".reader__bottom", ".pdf__top", ".pdf__bottom"):
        declarations = _declarations(selector)
        font = declarations["font-family"]
        assert "system-ui" in font
        assert "OpenDyslexic" not in font
    assert "pdf__top" in PDF_TEMPLATE and "pdf__bottom" in PDF_TEMPLATE


def test_long_lines_wrap_inside_the_column_so_the_page_never_scrolls_sideways():
    # Docling can turn a book's index into code blocks, and notes carry long URLs: both
    # widened the page to 10x the window on the first real book (0.2.0).
    _assert_declares(".reader__column", overflow_wrap="anywhere")
    _assert_declares(".reader__column pre", white_space="pre-wrap")


def test_the_contents_sheet_is_a_bottom_sheet_with_20px_top_corners():
    _assert_declares(
        ".contents-sheet",
        position="fixed",
        bottom="0",
        background="var(--color-bar)",
        border_radius="20px 20px 0 0",
    )


def test_the_current_contents_entry_is_marked_in_the_accent_colour():
    _assert_declares(".contents-sheet__entry--current", color="var(--color-accent)")


def test_level_2_contents_entries_sit_24px_further_in_than_level_1():
    # The level 1 entries carry the 16px side padding; the level 2 entries sit a further
    # 24px in, so their left padding is the 16px entry padding plus the 24px indent: 40px.
    _assert_declares(".contents-sheet__entry", padding="0 16px")
    _assert_declares(".contents-sheet__entry--level-2", padding_left="40px")


def test_every_control_in_the_contents_sheet_and_the_reader_contents_button_is_at_least_44_by_44px():
    for selector in (".reader__contents", ".contents-sheet__entry", ".contents-sheet__done"):
        _assert_declares(selector, min_width="44px", min_height="44px")
    assert "reader__contents" in READER_TEMPLATE


def test_the_pdf_view_contents_button_is_at_least_44_by_44px():
    template = (WEB / "app" / "pdf" / "pdf.html").read_text()
    _assert_declares(".pdf__contents", min_width="44px", min_height="44px")
    assert "pdf__contents" in template
