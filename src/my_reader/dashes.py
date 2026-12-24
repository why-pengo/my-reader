"""Put back the em dashes (U+2014) that docling-parse turns into hyphens or
drops when it joins lines.

The PDF text, read with pypdfium2, keeps every em dash, so it is the reference
for which word pairs had an em dash between them. The functions here are pure
text helpers: they import nothing from pdf or docling.
"""

import re

EM_DASH = "\u2014"

# Punctuation trimmed from the edges of the words around a dash.
_TRIM = "\"'()[]{}.,;:!?*_`"

_PAIR_RE = re.compile(r"([^\s\u2014]+)\s*\u2014\s*([^\s\u2014]+)")


def _trim(word: str) -> str:
    return word.strip(_TRIM)


def dash_pairs(pdf_text: str) -> set[tuple[str, str]]:
    """Return the (left, right) word pairs an em dash joined in *pdf_text*.

    For every U+2014, the runs of non-whitespace, non-em-dash characters
    immediately left and right of it (skipping whitespace and line breaks next
    to the dash) are trimmed of surrounding punctuation. A pair is skipped when
    a side is empty after trimming, or when *pdf_text* also writes the two words
    with a real hyphen as a whole word (the spider-man rule).
    """
    pairs: set[tuple[str, str]] = set()
    for match in _PAIR_RE.finditer(pdf_text):
        left, right = _trim(match.group(1)), _trim(match.group(2))
        if not left or not right:
            continue
        if re.search(rf"(?<!\w){re.escape(left)}-{re.escape(right)}(?!\w)", pdf_text):
            continue
        pairs.add((left, right))
    return pairs


def restore_dashes(markdown: str, pairs, pdf_text: str) -> tuple[str, int]:
    """Replace hyphenated and joined *pairs* in *markdown* with em dashes.

    The pairs are applied in sorted order for determinism. The hyphen and spaced
    forms are covered by one pattern, which keeps the spacing around the dash;
    the joined form (``ab`` for the pair ``(a, b)``) is only restored when both
    words are at least three characters long and the joined word does not appear
    in *pdf_text* as a whole word. Whitespace is never added or removed, so
    blank-line-separated blocks are unchanged. Returns the new markdown and the
    number of dashes restored.
    """
    restored = markdown
    count = 0
    for left, right in sorted(pairs):
        pattern = rf"(?<!\w){re.escape(left)}(\s*)-(\s*){re.escape(right)}(?!\w)"
        restored, replaced = re.subn(
            pattern,
            lambda m: f"{left}{m.group(1)}{EM_DASH}{m.group(2)}{right}",
            restored,
        )
        count += replaced
        if len(left) >= 3 and len(right) >= 3:
            joined = left + right
            if re.search(rf"(?<!\w){re.escape(joined)}(?!\w)", pdf_text) is None:
                joined_pattern = rf"(?<!\w){re.escape(joined)}(?!\w)"
                restored, replaced = re.subn(
                    joined_pattern,
                    lambda m: f"{left}{EM_DASH}{right}",
                    restored,
                )
                count += replaced
    return restored, count
