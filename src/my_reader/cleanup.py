"""Repair four Docling markdown extraction defects.

Docling exports carry artefacts that hurt readability:

* chapter numbers stranded on their own line, or as a number-only heading,
  directly before a real heading;
* figure captions emitted as headings instead of bold paragraphs;
* drop caps split from their word by a stray space;
* paragraphs broken mid-sentence across page boundaries.

:func:`clean` is a pure function: it takes markdown text and returns the
repaired text, leaving defect-free documents byte-for-byte unchanged.

The text is split into blocks, each keeping the exact text that separated it from the next,
so untouched blocks rejoin byte-for-byte. A heading line is always a block of its own, with or
without blank lines around it, and a fenced code span is one block, blank lines included,
that no pass changes.
"""

import re
from dataclasses import dataclass

_KIND_HEADING = "heading"
_KIND_LIST = "list"
_KIND_IMAGE = "image"
_KIND_QUOTE = "quote"
_KIND_CODE = "code"
_KIND_PARAGRAPH = "paragraph"

_HEADING_RE = re.compile(r"^#{1,6}\s")
_LEVEL_TWO_HEADING_RE = re.compile(r"^##\s")
_LIST_ITEM_RE = re.compile(r"^\s*(?:[-*+]|\d+[.)])\s")
_IMAGE_RE = re.compile(r"^\s*!\[")
_BLOCK_QUOTE_RE = re.compile(r"^\s*>")
_FENCE_RE = re.compile(r"^\s*(`{3,}|~{3,})")

_NUMBER_HEADING_RE = re.compile(r"^##\s+(\d+)\s*$")
_BARE_NUMBER_RE = re.compile(r"^\s*(\d+)\s*$")
_FIGURE_RE = re.compile(r"^FIGURE \d+:")
_DROP_CAP_RE = re.compile(r"^([A-Z]) ([A-Z])")
_LOWERCASE_START_RE = re.compile(r"^[a-z]")

#: Characters that end a sentence for the paragraph-join pass.
_TERMINAL_CHARS = frozenset({".", "?", "!", ":", '"', "'", "’", "”"})


@dataclass
class _Block:
    text: str
    kind: str
    sep: str  # the exact text between this block and the next one, or the end


def _kind(text: str) -> str:
    """Classify a non-code, non-heading block by its first line."""
    first = text.split("\n", 1)[0]
    if _LIST_ITEM_RE.match(first):
        return _KIND_LIST
    if _IMAGE_RE.match(first):
        return _KIND_IMAGE
    if _BLOCK_QUOTE_RE.match(first):
        return _KIND_QUOTE
    return _KIND_PARAGRAPH


def _spans(lines: list[str]) -> list[tuple[int, int, str | None]]:
    """(first line, last line, kind) of each block; kind None means classify by text."""
    spans: list[tuple[int, int, str | None]] = []
    i, n = 0, len(lines)
    while i < n:
        line = lines[i]
        if not line.strip():
            i += 1
            continue
        fence = _FENCE_RE.match(line)
        if fence:
            marker, end = fence.group(1), i + 1
            while end < n and not lines[end].lstrip().startswith(marker):
                end += 1
            end = min(end, n - 1)
            spans.append((i, end, _KIND_CODE))
            i = end + 1
            continue
        if _HEADING_RE.match(line):
            spans.append((i, i, _KIND_HEADING))
            i += 1
            continue
        start = i
        while (
            i + 1 < n
            and lines[i + 1].strip()
            and not _HEADING_RE.match(lines[i + 1])
            and not _FENCE_RE.match(lines[i + 1])
        ):
            i += 1
        spans.append((start, i, None))
        i += 1
    return spans


def _split(md: str) -> tuple[str, list[_Block]]:
    """Split md into blocks; return the text before the first block, and the blocks."""
    lines = md.split("\n")
    spans = _spans(lines)
    if not spans:
        return md, []
    lead = "".join(line + "\n" for line in lines[: spans[0][0]])
    blocks: list[_Block] = []
    for k, (start, end, kind) in enumerate(spans):
        text = "\n".join(lines[start : end + 1])
        if k + 1 < len(spans):
            gap = lines[end + 1 : spans[k + 1][0]]
            sep = "\n" + "".join(line + "\n" for line in gap)
        else:
            sep = "".join("\n" + line for line in lines[end + 1 :])
        blocks.append(_Block(text, kind or _kind(text), sep))
    return lead, blocks


def _heading_text(line: str) -> str:
    """A heading's own text with leading hashes and spacing stripped."""
    return line.lstrip("#").strip()


def _chapter_number(block: _Block) -> str | None:
    """Digits of a number-only level-2 heading or bare number line, else None."""
    if block.kind == _KIND_CODE or "\n" in block.text:
        return None
    for pattern in (_NUMBER_HEADING_RE, _BARE_NUMBER_RE):
        match = pattern.match(block.text)
        if match:
            return match.group(1)
    return None


def _merge_chapter_numbers(blocks: list[_Block]) -> list[_Block]:
    """Fold each stranded chapter number into the heading directly after it."""
    result: list[_Block] = []
    i = 0
    while i < len(blocks):
        number = _chapter_number(blocks[i])
        if number is not None and i + 1 < len(blocks) and blocks[i + 1].kind == _KIND_HEADING:
            heading = blocks[i + 1]
            text = f"## {number}. {_heading_text(heading.text)}"
            result.append(_Block(text, _KIND_HEADING, heading.sep))
            i += 2
        else:
            result.append(blocks[i])
            i += 1
    return result


def _bold_figure_headings(blocks: list[_Block]) -> list[_Block]:
    """Turn a level-two heading that directly captions a FIGURE paragraph into bold text."""
    for block, following in zip(blocks, blocks[1:]):
        if (
            block.kind == _KIND_HEADING
            and _LEVEL_TWO_HEADING_RE.match(block.text)
            and following.kind == _KIND_PARAGRAPH
            and _FIGURE_RE.match(following.text)
        ):
            block.text = f"**{_heading_text(block.text)}**"
            block.kind = _KIND_PARAGRAPH
    return blocks


def _fix_drop_caps(blocks: list[_Block]) -> list[_Block]:
    """Rejoin a drop cap split from its word in the first paragraph after a heading."""
    for previous, block in zip(blocks, blocks[1:]):
        if (
            previous.kind == _KIND_HEADING
            and block.kind == _KIND_PARAGRAPH
            and _DROP_CAP_RE.match(block.text)
        ):
            block.text = block.text[0] + block.text[2:]
    return blocks


def _join_paragraphs(blocks: list[_Block]) -> list[_Block]:
    """Join paragraphs split mid-sentence, with exactly one space between them."""
    result: list[_Block] = []
    for block in blocks:
        if result:
            last = result[-1]
            ending = last.text.rstrip()
            if (
                last.kind == _KIND_PARAGRAPH
                and block.kind == _KIND_PARAGRAPH
                and ending
                and ending[-1] not in _TERMINAL_CHARS
                and _LOWERCASE_START_RE.match(block.text)
            ):
                last.text = ending + " " + block.text
                last.sep = block.sep
                continue
        result.append(block)
    return result


def clean(md: str) -> str:
    """Return *md* with Docling's four extraction defects repaired."""
    lead, blocks = _split(md)
    blocks = _merge_chapter_numbers(blocks)
    blocks = _bold_figure_headings(blocks)
    blocks = _fix_drop_caps(blocks)
    blocks = _join_paragraphs(blocks)
    return lead + "".join(block.text + block.sep for block in blocks)
