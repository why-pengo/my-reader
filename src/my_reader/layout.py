"""Repair lines Docling's layout model hands to the wrong box.

Docling's layout model sometimes gives a paragraph's last line to the wrong
box. This module repairs that by reassigning those lines using the page's
line order. Docling is imported only inside install(), so the API image and
make check never need it.
"""

import copy
import functools

# Docling's DocItemLabel is a str subclass.
FLOW = frozenset({"text", "list_item"})


def _bounds(cell: object) -> tuple[float, float, float]:
    """The line's (l, t, b): its own attributes, or those of its bounding box."""
    if hasattr(cell, "l") and hasattr(cell, "t") and hasattr(cell, "b"):
        return (cell.l, cell.t, cell.b)
    rect = cell.rect
    bbox = rect.to_bounding_box() if hasattr(rect, "to_bounding_box") else rect
    return (bbox.l, bbox.t, bbox.b)


def _runs(cells: list) -> list[list]:
    """The cells sorted by index, in maximal runs of consecutive indices."""
    runs: list[list] = []
    for cell in sorted(cells, key=lambda cell: cell.index):
        if runs and cell.index == runs[-1][-1].index + 1:
            runs[-1].append(cell)
        else:
            runs.append([cell])
    return runs


def _left(box: object) -> float:
    """The smallest l among the lines the box still holds; 0.0 if it holds none."""
    if not box.cells:
        return 0.0
    return min(_bounds(cell)[0] for cell in box.cells)


def repair(boxes: list) -> list:
    """Hand stray lines back in place and return the boxes, empties dropped.

    A flow box keeps its longest run (none when every run is a single line);
    every other run moves into the box owning the line above it when the gap
    fits within half a line height above and three fifths below, or splits
    off into a box of its own when it falls further, lines up with the old
    box's left edge, and leaves that box holding lines.
    """
    owner: dict[int, object] = {}
    lines: dict[int, object] = {}
    for box in boxes:
        for cell in box.cells:
            owner[cell.index] = box
            lines[cell.index] = cell

    strays: list[list] = []
    for box in boxes:
        if box.label not in FLOW:
            continue
        runs = _runs(box.cells)
        if len(runs) < 2:
            continue
        if all(len(run) == 1 for run in runs):
            strays.extend(runs)
            continue
        keep = max(runs, key=len)
        strays.extend(run for run in runs if run is not keep)

    strays.sort(key=lambda run: run[0].index)
    for run in strays:
        first = run[0]
        src = owner[first.index]
        dst = owner.get(first.index - 1)
        if dst is None:
            continue
        _, prev_top, prev_bottom = _bounds(lines[first.index - 1])
        first_left, first_top, _ = _bounds(first)
        height = prev_bottom - prev_top
        gap = first_top - prev_bottom
        run_ids = {id(cell) for cell in run}
        if dst is not src and dst.label in FLOW and -0.5 * height <= gap <= 0.6 * height:
            src.cells = [cell for cell in src.cells if id(cell) not in run_ids]
            dst.cells.extend(run)
            for cell in run:
                owner[cell.index] = dst
        elif gap > 0.6 * height and abs(first_left - _left(src)) <= height:
            remaining = [cell for cell in src.cells if id(cell) not in run_ids]
            if remaining:
                src.cells = remaining
                new_box = copy.copy(src)
                new_box.cells = list(run)
                position = next(i for i, box in enumerate(boxes) if box is src)
                boxes.insert(position + 1, new_box)
                for cell in run:
                    owner[cell.index] = new_box

    boxes[:] = [box for box in boxes if box.cells]
    return boxes


def install() -> None:
    """Wrap Docling's private line-assignment step with repair()."""
    import importlib

    module = importlib.import_module("docling.utils.layout_postprocessor")
    owner = module.LayoutPostprocessor
    method = getattr(owner, "_assign_cells_to_clusters", None)
    if method is None:
        raise RuntimeError(
            "Docling's LayoutPostprocessor._assign_cells_to_clusters is gone; "
            "my_reader.layout.install() cannot repair line ownership (my-reader#75)"
        )
    if getattr(method, "_my_reader_repair", False):
        return

    @functools.wraps(method)
    def _assign_cells_to_clusters(self, clusters: list, *args, **kwargs):
        result = method(self, clusters, *args, **kwargs)
        return repair(result)

    _assign_cells_to_clusters._my_reader_repair = True
    owner._assign_cells_to_clusters = _assign_cells_to_clusters
