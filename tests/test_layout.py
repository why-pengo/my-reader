"""Tests for the line-ownership repair rule from my-reader#75.

The tests pin the rule in ``my_reader.layout`` and its wiring into Docling's
layout postprocessor. Docling is faked in ``sys.modules``; nothing downloads
models and nothing touches the network.
"""

import sys
from pathlib import Path
from types import ModuleType, SimpleNamespace

import pytest

from my_reader import layout


class _Bounds:
    """A bounding box with Docling's l/t/r/b, built fresh for each line."""

    def __init__(self, left, t, b, r):
        self.l, self.t, self.b, self.r = left, t, b, r

    def to_bounding_box(self):
        return self


def line(index, left=72.0, t=0.0, b=12.0):
    """A line as Docling's TextCell carries it: only a rect, no bare l/t/b."""
    return SimpleNamespace(index=index, rect=_Bounds(left, t, b, left + 200.0))


def box(label, *lines):
    return SimpleNamespace(label=label, cells=list(lines))


def shape(boxes):
    return [[(c.index) for c in b.cells] for b in boxes]


def page_91_boxes():
    """The page-91 boxes from the issue report: two text boxes around one stray."""
    return [
        box("text", line(17, t=100.0, b=112.0)),
        box("text", line(18, t=112.0, b=124.0), line(20, t=136.0, b=148.0)),
        box("text", line(19, t=124.0, b=136.0)),
    ]


def fake_postprocessor_module(monkeypatch, cls):
    """Register a fake ``docling.utils.layout_postprocessor`` holding *cls*."""
    docling = ModuleType("docling")
    utils = ModuleType("docling.utils")
    postprocessor = ModuleType("docling.utils.layout_postprocessor")
    postprocessor.LayoutPostprocessor = cls
    docling.utils = utils
    utils.layout_postprocessor = postprocessor
    monkeypatch.setitem(sys.modules, "docling", docling)
    monkeypatch.setitem(sys.modules, "docling.utils", utils)
    monkeypatch.setitem(sys.modules, "docling.utils.layout_postprocessor", postprocessor)


def test_page_91_stray_lines_join_the_box_above_and_no_empty_box_is_left():
    result = layout.repair(page_91_boxes())

    assert shape(result) == [[17, 18], [19, 20]]
    assert all(b.cells for b in result), "no box may be left empty"
    assert all(b.label == "text" for b in result), "no box may carry another label"


def test_a_box_with_a_gap_keeps_its_longest_run_and_the_other_runs_move():
    boxes = [
        box("text", line(0, t=0.0, b=12.0)),
        box(
            "text",
            line(1, t=12.0, b=24.0),
            line(2, t=24.0, b=36.0),
            line(5, t=60.0, b=72.0),
            line(6, t=72.0, b=84.0),
            line(7, t=84.0, b=96.0),
            line(9, t=108.0, b=120.0),
        ),
        box("text", line(8, t=96.0, b=108.0)),
    ]

    result = layout.repair(boxes)

    assert shape(result) == [[0, 1, 2], [5, 6, 7], [8, 9]]


def test_a_stray_more_than_0_6_line_heights_below_becomes_its_own_box_with_the_old_label():
    boxes = [
        box(
            "list_item",
            line(10),
            line(11, t=120.0, b=132.0),
            line(14, t=200.0, b=212.0),
        ),
        box("list_item", line(12, t=108.0, b=120.0), line(13, t=120.0, b=132.0)),
    ]

    result = layout.repair(boxes)

    assert shape(result) == [[10, 11], [14], [12, 13]]
    assert result[1].label == "list_item", "the new box keeps the old label"
    assert result[0].cells, "the split never leaves the old box empty"


def test_a_split_box_gets_an_id_of_its_own_so_two_boxes_never_share_one(monkeypatch):
    class LayoutPostprocessor:
        def _assign_cells_to_clusters(self, clusters, min_overlap=0.2):
            return clusters

    fake_postprocessor_module(monkeypatch, LayoutPostprocessor)

    layout.install()
    # Page-36 style fixture: box 1 holds a run plus a stray 68 points below
    # line 32's bottom (more than 0.6 x 12), so the rule splits it off.
    boxes = [
        SimpleNamespace(
            id=1,
            label="text",
            cells=[
                line(30, t=100.0, b=112.0),
                line(31, t=112.0, b=124.0),
                line(33, t=200.0, b=212.0),
            ],
        ),
        SimpleNamespace(id=2, label="text", cells=[line(32, t=120.0, b=132.0)]),
    ]
    result = LayoutPostprocessor()._assign_cells_to_clusters(boxes)

    assert len(result) == 3, "the stray splits into a box of its own"
    assert shape(result) == [[30, 31], [33], [32]]
    assert len({b.id for b in result}) == 3, "no two boxes on the page share an id"
    split = next(b for b in result if [c.index for c in b.cells] == [33])
    assert split.label == "text", "the split box keeps the old label"
    assert split.id == 3, "the split allocates one past the page's highest id"


def test_an_empty_formula_box_survives_the_repair():
    formula = box("formula")
    boxes = [
        box("text", line(17, t=100.0, b=112.0)),
        box("text", line(18, t=112.0, b=124.0), line(20, t=136.0, b=148.0)),
        box("text", line(19, t=124.0, b=136.0)),
        formula,
    ]

    result = layout.repair(boxes)

    assert shape(result) == [[17, 18], [19, 20], []]
    assert result[-1] is formula, "a box the repair did not empty is kept"
    assert result[-1].label == "formula"


def test_split_ids_do_not_collide_with_the_next_orphan_id(monkeypatch):
    class LayoutPostprocessor:
        def __init__(self, clusters):
            self.all_clusters = list(clusters)

        def _assign_cells_to_clusters(self, clusters, min_overlap=0.2):
            return clusters

    fake_postprocessor_module(monkeypatch, LayoutPostprocessor)
    layout.install()

    boxes = [
        box(
            "text",
            line(30, t=100.0, b=112.0),
            line(31, t=112.0, b=124.0),
            line(33, t=200.0, b=212.0),
        ),
        box("text", line(32, t=120.0, b=132.0)),
    ]
    boxes[0].id, boxes[1].id = 1, 2
    post = LayoutPostprocessor(boxes)

    result = post._assign_cells_to_clusters(boxes)

    assert max(box.id for box in post.all_clusters) + 1 == 4, "the split box joined all_clusters"
    assert {box.id for box in result} == {1, 2, 3}
    assert 4 not in {box.id for box in result}


def test_a_stray_far_below_but_indented_more_than_a_line_height_stays():
    boxes = [
        box(
            "text",
            line(10),
            line(11, t=120.0, b=132.0),
            line(14, left=100.0, t=200.0, b=212.0),
        ),
        box("text", line(12, t=108.0, b=120.0), line(13, t=120.0, b=132.0)),
    ]

    assert shape(layout.repair(boxes)) == [[10, 11, 14], [12, 13]]


def test_a_box_of_single_line_runs_is_not_emptied_by_splitting():
    boxes = [
        box("text", line(9, t=0.0, b=12.0)),
        box("text", line(10, t=200.0, b=212.0), line(12, t=500.0, b=512.0)),
        box("text", line(11, t=300.0, b=312.0)),
    ]

    result = layout.repair(boxes)

    assert shape(result) == [[9], [12], [10], [11]]
    assert all(b.cells for b in result)


def test_a_stray_more_than_half_a_line_height_above_the_previous_line_stays():
    boxes = [
        box("section_header", line(21, t=100.0, b=112.0)),
        box("text", line(23, t=100.0, b=112.0)),
        box("text", line(22, t=88.0, b=100.0), line(24, t=88.0, b=100.0)),
    ]

    assert shape(layout.repair(boxes)) == [[21], [23], [22, 24]]


@pytest.mark.parametrize("label", ["section_header", "table", "picture"])
def test_a_stray_whose_previous_line_is_in_a_heading_table_or_picture_box_stays_where_it_is(
    label,
):
    boxes = [
        box(label, line(23, t=112.0, b=124.0)),
        box(
            "text",
            line(21),
            line(22, t=112.0, b=124.0),
            line(24, t=120.0, b=132.0),
        ),
    ]

    result = layout.repair(boxes)

    assert shape(result) == [[23], [21, 22, 24]]
    assert [b.label for b in result] == [label, "text"]
    assert len(result) == 2, "no fourth box"


def test_boxes_with_no_gaps_come_back_unchanged_and_no_line_is_ever_lost_or_repeated():
    boxes = [
        box("text", line(1, t=0.0, b=12.0), line(2, t=12.0, b=24.0)),
        box("section_header", line(3, t=24.0, b=36.0)),
        box("table", line(4, t=36.0, b=48.0), line(5, t=48.0, b=60.0)),
        box("picture", line(6, t=60.0, b=72.0)),
        box(
            "list_item",
            line(7, t=72.0, b=84.0),
            line(8, t=84.0, b=96.0),
            line(9, t=96.0, b=108.0),
        ),
    ]

    result = layout.repair(boxes)

    before = [(b.label, [c.index for c in b.cells]) for b in boxes]
    after = [(b.label, [c.index for c in b.cells]) for b in result]
    assert after == before
    assert sorted(c.index for b in result for c in b.cells) == sorted(
        c.index for b in boxes for c in b.cells
    )


def test_install_applies_the_rule_to_what_the_original_method_returns_and_a_second_call_does_not_wrap_it_again(
    monkeypatch,
):
    calls = []

    class LayoutPostprocessor:
        def _assign_cells_to_clusters(self, clusters, min_overlap=0.2):
            calls.append((clusters, min_overlap))
            return clusters

    fake_postprocessor_module(monkeypatch, LayoutPostprocessor)

    layout.install()
    repaired = LayoutPostprocessor()._assign_cells_to_clusters(page_91_boxes())
    assert shape(repaired) == [[17, 18], [19, 20]]
    assert len(calls) == 1, "the original method ran once"

    method = LayoutPostprocessor._assign_cells_to_clusters
    layout.install()
    assert (
        LayoutPostprocessor._assign_cells_to_clusters is method
    ), "a second install must not wrap the method again"

    again = LayoutPostprocessor()._assign_cells_to_clusters(page_91_boxes())
    assert shape(again) == [[17, 18], [19, 20]]
    assert len(calls) == 2, "one more call still repairs once, not twice"


def test_install_raises_an_error_that_names_the_method_when_it_is_missing(monkeypatch):
    class LayoutPostprocessor:
        pass

    fake_postprocessor_module(monkeypatch, LayoutPostprocessor)

    with pytest.raises(RuntimeError, match="_assign_cells_to_clusters"):
        layout.install()


def test_build_converter_calls_install_before_it_builds_the_converter(monkeypatch):
    from my_reader import converter

    events = []

    class InputFormat:
        PDF = "pdf"

    class PdfPipelineOptions:
        do_ocr = True
        images_scale = 1.0
        generate_picture_images = False

    class DocumentConverter:
        def __init__(self, format_options=None):
            events.append("build")
            self.format_options = format_options

    class PdfFormatOption:
        def __init__(self, pipeline_options=None):
            self.pipeline_options = pipeline_options

    docling = ModuleType("docling")
    datamodel = ModuleType("docling.datamodel")
    base_models = ModuleType("docling.datamodel.base_models")
    base_models.InputFormat = InputFormat
    pipeline_options = ModuleType("docling.datamodel.pipeline_options")
    pipeline_options.PdfPipelineOptions = PdfPipelineOptions
    document_converter = ModuleType("docling.document_converter")
    document_converter.DocumentConverter = DocumentConverter
    document_converter.PdfFormatOption = PdfFormatOption
    docling.datamodel = datamodel
    datamodel.base_models = base_models
    datamodel.pipeline_options = pipeline_options
    docling.document_converter = document_converter
    monkeypatch.setitem(sys.modules, "docling", docling)
    monkeypatch.setitem(sys.modules, "docling.datamodel", datamodel)
    monkeypatch.setitem(sys.modules, "docling.datamodel.base_models", base_models)
    monkeypatch.setitem(sys.modules, "docling.datamodel.pipeline_options", pipeline_options)
    monkeypatch.setitem(sys.modules, "docling.document_converter", document_converter)

    monkeypatch.setattr(converter, "install", lambda: events.append("install"), raising=False)

    converter._build_converter.cache_clear()
    try:
        converter._build_converter()
    finally:
        converter._build_converter.cache_clear()

    assert events.count("install") == 1, "install ran exactly once"
    assert events[0] == "install", "install ran before the converter was built"


def test_the_worker_dockerfile_runs_install_during_the_build():
    root = Path(__file__).resolve().parents[1]
    lines = (root / "Dockerfile.worker").read_text().splitlines()

    sync_lines = [
        i for i, text in enumerate(lines) if "uv sync --locked" in text and "--extra worker" in text
    ]
    assert sync_lines, "Dockerfile.worker has no uv sync --locked --extra worker line"
    install_lines = [
        i for i, text in enumerate(lines) if text.lstrip().startswith("RUN") and "install()" in text
    ]
    assert install_lines, "Dockerfile.worker has no RUN line calling install()"
    assert min(install_lines) > sync_lines[0], "install() must run after the install"
