import re
import sys
from types import ModuleType, SimpleNamespace

from my_reader import converter
from my_reader.dashes import dash_pairs, restore_dashes


def test_dash_pairs_finds_the_word_on_each_side_of_an_em_dash_also_across_a_line_break():
    pdf = "the plan was simple—\nuntil it was not.\ndid it\n—but all went on."
    pairs = dash_pairs(pdf)
    assert ("simple", "until") in pairs
    assert ("it", "but") in pairs


def test_a_hyphenated_a_b_in_the_markdown_becomes_a_b_when_the_pdf_has_that_pair_around_an_em_dash():
    pdf = "he paused—it was late."
    markdown = "he paused-it was late."
    out, n = restore_dashes(markdown, dash_pairs(pdf), pdf)
    assert out == "he paused—it was late."
    assert n == 1


def test_a_pair_the_pdf_also_writes_with_a_real_hyphen_like_spider_man_is_left_alone():
    pdf = "Peter Parker—the hero. The spider—man joined. Another spider-man swung."
    pairs = dash_pairs(pdf)
    assert ("spider", "man") in dash_pairs("The spider—man joined.")
    assert ("spider", "man") not in pairs
    assert ("Parker", "the") in pairs
    markdown = "spider-man swung."
    out, n = restore_dashes(markdown, pairs, pdf)
    assert out == markdown
    assert n == 0


def test_a_joined_notablesometimes_becomes_notable_sometimes_when_the_pdf_has_notable_sometimes_but_a_joined_word_that_appears_in_the_pdf_text_is_left_alone():
    pdf = "it was notable—sometimes true."
    markdown = "it was notablesometimes true."
    out, n = restore_dashes(markdown, dash_pairs(pdf), pdf)
    assert out == "it was notable—sometimes true."
    assert n == 1

    pdf = "it was great—nothing. the greatnothing spread."
    markdown = "the greatnothing spread."
    out, n = restore_dashes(markdown, dash_pairs(pdf), pdf)
    assert out == markdown
    assert n == 0

    pdf = "as—if you try."
    markdown = "asif you try."
    out, n = restore_dashes(markdown, dash_pairs(pdf), pdf)
    assert out == markdown
    assert n == 0


def test_a_spaced_a_b_becomes_a_b_when_the_pdf_has_that_pair_around_an_em_dash():
    pdf = "he paused — it was late."
    markdown = "he paused - it was late."
    out, n = restore_dashes(markdown, dash_pairs(pdf), pdf)
    assert out == "he paused — it was late."
    assert n == 1


def test_convert_returns_the_markdown_with_the_em_dashes_restored_with_docling_and_pdf_text_replaced_by_fakes_in_the_test(
    tmp_path, monkeypatch
):
    source = tmp_path / "book.pdf"
    source.write_bytes(b"%PDF-1.4 fake")

    # Docling is faked: convert() imports docling_core inside its body.
    docling = ModuleType("docling_core")
    types_module = ModuleType("docling_core.types")
    doc_module = ModuleType("docling_core.types.doc")
    doc_module.ImageRefMode = SimpleNamespace(REFERENCED="referenced")
    types_module.doc = doc_module
    docling.types = types_module
    monkeypatch.setitem(sys.modules, "docling_core", docling)
    monkeypatch.setitem(sys.modules, "docling_core.types", types_module)
    monkeypatch.setitem(sys.modules, "docling_core.types.doc", doc_module)

    class FakeDocument:
        def export_to_markdown(self, **kwargs):
            return "it was late-but we stayed."

    class FakeResult:
        document = FakeDocument()

    class FakeDoclingConverter:
        def convert(self, src):
            return FakeResult()

    monkeypatch.setattr(converter, "_build_converter", lambda: FakeDoclingConverter())
    monkeypatch.setattr(converter, "pdf_text", lambda src: "it was late—but we stayed.")

    out = converter.convert(source, tmp_path / "images")
    assert out == "it was late—but we stayed."


def test_restore_dashes_never_changes_the_number_of_blocks_renderedocument_style_splitting_sees_so_saved_reading_positions_stay_valid():
    markdown = (
        "# Chapter\n"
        "\n"
        "it was late-but we stayed.\n"
        "\n"
        "he was remarkablesometimes kind.\n"
        "\n"
        "the sky was gray - blue at dusk."
    )
    pdf = (
        "Chapter\n"
        "it was late—but we stayed.\n"
        "he was remarkable—sometimes kind.\n"
        "the sky was gray—blue at dusk."
    )
    before = re.split(r"\n\s*\n", markdown.strip())
    out, n = restore_dashes(markdown, dash_pairs(pdf), pdf)
    after = re.split(r"\n\s*\n", out.strip())
    assert len(after) == len(before)
    assert n == 3
    assert "late—but" in out
    assert "remarkable—sometimes" in out
    assert "gray — blue" in out
