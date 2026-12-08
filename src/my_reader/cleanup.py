"""Repair four Docling markdown extraction defects.

Docling exports carry artefacts that hurt readability:

* chapter numbers stranded on their own line, or as a number-only heading,
  directly before a real heading;
* figure captions emitted as headings instead of bold paragraphs;
* drop caps split from their word by a stray space;
* paragraphs broken mid-sentence across page boundaries.

:func:`clean` is a pure function: it takes markdown text and returns the
repaired text, leaving defect-free documents byte-for-byte unchanged.
"""

import re

_KIND_HEADING = "heading"
_KIND_LIST = "list"
_KIND_IMAGE = "image"
_KIND_QUOTE = "quote"
_KIND_PARAGRAPH = "paragraph"

_HEADING_RE = re.compile(r"^#{1,6}\s")
_LIST_ITEM_RE = re.compile(r"^\s*(?:[-*+]|\d+[.)])\s")
_IMAGE_RE = re.compile(r"^\s*!\[")
_BLOCK_QUOTE_RE = re.compile(r"^\s*>")

_NUMBER_HEADING_RE = re.compile(r"^##\s+(\d+)\s*$")
_BARE_NUMBER_RE = re.compile(r"^\s*(\d+)\s*$")
_FIGURE_RE = re.compile(r"^FIGURE \d+:")
_DROP_CAP_RE = re.compile(r"^([A-Z]) ([A-Z])")
_LOWERCASE_START_RE = re.compile(r"^[a-z]")

#: Characters that end a sentence for the paragraph-join pass.
_TERMINAL_CHARS = frozenset({".", "?", "!", ":", '"', "'", "\u2019", "\u201d"})


def _first_line(block: str) -> str:
    """The first line of a block."""
    return block.split("\n", 1)[0]


def _block_kind(block: str) -> str:
    """Classify a block by its first line."""
    first = _first_line(block)
    if _HEADING_RE.match(first):
        return _KIND_HEADING
    if _LIST_ITEM_RE.match(first):
        return _KIND_LIST
    if _IMAGE_RE.match(first):
        return _KIND_IMAGE
    if _BLOCK_QUOTE_RE.match(first):
        return _KIND_QUOTE
    return _KIND_PARAGRAPH


def _heading_text(line: str) -> str:
    """A heading's own text with leading hashes and spacing stripped."""
    return line.lstrip("#").strip()


def _chapter_number(line: str) -> str | None:
    """Digits of a number-only level-2 heading or bare number line, else None."""
    for pattern in (_NUMBER_HEADING_RE, _BARE_NUMBER_RE):
        match = pattern.match(line)
        if match:
            return match.group(1)
    return None


def _merge_chapter_numbers(blocks: list[str]) -> list[str]:
    """Fold each stranded chapter number into the heading directly after it."""
    result: list[str] = []
    i = 0
    while i < len(blocks):
        lines = blocks[i].split("\n")
        number = _chapter_number(lines[0])
        if number is not None and len(lines) >= 2 and _HEADING_RE.match(lines[1]):
            # Number and heading share a block (a single newline between them).
            merged = f"## {number}. {_heading_text(lines[1])}"
            result.append("\n".join([merged, *lines[2:]]))
            i += 1
        elif (
            number is not None
            and len(lines) == 1
            and i + 1 < len(blocks)
            and _HEADING_RE.match(_first_line(blocks[i + 1]))
        ):
            # The number is a whole block; the heading starts the next one.
            next_lines = blocks[i + 1].split("\n")
            merged = f"## {number}. {_heading_text(next_lines[0])}"
            result.append("\n".join([merged, *next_lines[1:]]))
            i += 2
        else:
            result.append(blocks[i])
            i += 1
    return result


def _bold_figure_headings(blocks: list[str]) -> list[str]:
    """Turn a heading that directly captions a FIGURE paragraph into bold text."""
    result = list(blocks)
    for i in range(len(result) - 1):
        if (
            _block_kind(result[i]) == _KIND_HEADING
            and _block_kind(result[i + 1]) == _KIND_PARAGRAPH
            and _FIGURE_RE.match(result[i + 1])
        ):
            lines = result[i].split("\n")
            bolded = f"**{_heading_text(lines[0])}**"
            result[i] = "\n".join([bolded, *lines[1:]])
    return result


def _fix_drop_caps(blocks: list[str]) -> list[str]:
    """Rejoin a drop cap that lost its space to the following word."""
    result = list(blocks)
    for i in range(1, len(result)):
        after_heading = _block_kind(result[i - 1]) == _KIND_HEADING
        is_paragraph = _block_kind(result[i]) == _KIND_PARAGRAPH
        if after_heading and is_paragraph and _DROP_CAP_RE.match(result[i]):
            result[i] = result[i][0] + result[i][2:]
    return result


def _join_paragraphs(blocks: list[str]) -> list[str]:
    """Join paragraphs split mid-sentence, repeating until nothing joins."""
    while True:
        result: list[str] = []
        joined = False
        i = 0
        while i < len(blocks):
            joinable = (
                i + 1 < len(blocks)
                and _block_kind(blocks[i]) == _KIND_PARAGRAPH
                and _block_kind(blocks[i + 1]) == _KIND_PARAGRAPH
                and bool(blocks[i])
                and blocks[i][-1] not in _TERMINAL_CHARS
                and _LOWERCASE_START_RE.match(blocks[i + 1]) is not None
            )
            if joinable:
                result.append(blocks[i] + " " + blocks[i + 1])
                i += 2
                joined = True
            else:
                result.append(blocks[i])
                i += 1
        blocks = result
        if not joined:
            return blocks


def clean(md: str) -> str:
    """Return *md* with Docling's four extraction defects repaired."""
    blocks = md.split("\n\n")
    blocks = _merge_chapter_numbers(blocks)
    blocks = _bold_figure_headings(blocks)
    blocks = _fix_drop_caps(blocks)
    blocks = _join_paragraphs(blocks)
    return "\n\n".join(blocks)
