"""The conversion worker: polls the document table and converts queued PDFs.

One job at a time, no threads and no async: a claim is a single atomic UPDATE
with RETURNING. The design assumes one worker per database (compose runs a
single ``worker`` service), and a conversion that dies mid-flight is requeued
on the next start.
"""

import logging
import os
import re
import shutil
import time
from collections.abc import Callable
from pathlib import Path

from my_reader import converter
from my_reader.cleanup import clean
from my_reader.config import document_dir
from my_reader.db import connect

logger = logging.getLogger(__name__)

POLL_SECONDS = float(os.environ.get("WORKER_POLL_SECONDS", "5"))

#: The conversion seam: the worker calls this, the tests replace it.
Converter = Callable[[Path, Path], str]

#: Matches a markdown image link `![alt](url)` so its target can be rewritten.
_IMAGE_LINK_RE = re.compile(r"!\[([^\]]*)\]\(([^)]*)\)")


def _relative_image_links(markdown: str) -> str:
    """Rewrite every image link to images/<basename of url>.

    Docling may emit absolute paths; the reader only ever serves
    ``images/<name>``, so every target is reduced to its basename.
    """

    def replace(match: re.Match[str]) -> str:
        alt, url = match.group(1), match.group(2)
        return f"![{alt}](images/{Path(url).name})"

    return _IMAGE_LINK_RE.sub(replace, markdown)


def _requeue_interrupted() -> int:
    """Set every document left 'converting' back to 'queued'; return how many."""
    with connect() as conn:
        cursor = conn.execute("UPDATE document SET status = 'queued' WHERE status = 'converting'")
        return cursor.rowcount


def run_once(convert: Converter | None = None) -> str | None:
    """Convert the oldest queued PDF, if any; return its id, or None when idle.

    The claim is one atomic UPDATE ... RETURNING statement, so a row is never
    handed to two claimers. Any failure is recorded on the document
    (status 'failed', error message) and the id is still returned: the loop
    must continue with the next document.
    """
    convert = convert or converter.convert

    with connect() as conn:
        claimed = conn.execute(
            "UPDATE document SET status = 'converting', error = NULL"
            " WHERE id = (SELECT id FROM document WHERE kind = 'pdf' AND status = 'queued'"
            " ORDER BY created_at, rowid LIMIT 1)"
            " RETURNING id"
        ).fetchone()
    if claimed is None:
        return None

    doc_id = claimed["id"]
    directory = document_dir(doc_id)
    images_dir = directory / "images"
    try:
        images_dir.mkdir(parents=True, exist_ok=True)
        markdown = convert(directory / "source.pdf", images_dir)
        cleaned = _relative_image_links(clean(markdown))
        (directory / "book.md").write_text(cleaned, encoding="utf-8")
    except Exception as exception:
        with connect() as conn:
            cursor = conn.execute(
                "UPDATE document SET status = 'failed', error = ? WHERE id = ?",
                (str(exception), doc_id),
            )
            deleted = cursor.rowcount == 0
        if deleted:
            shutil.rmtree(directory, ignore_errors=True)
            logger.info("document %s was deleted during conversion", doc_id)
        else:
            logger.warning("conversion of %s failed: %s", doc_id, exception)
        return doc_id

    with connect() as conn:
        cursor = conn.execute("UPDATE document SET status = 'ready' WHERE id = ?", (doc_id,))
        deleted = cursor.rowcount == 0
    if deleted:
        shutil.rmtree(directory, ignore_errors=True)
        logger.info("document %s was deleted during conversion", doc_id)
    else:
        logger.info("converted %s", doc_id)
    return doc_id


def serve(
    convert: Converter | None = None,
    *,
    poll_seconds: float = POLL_SECONDS,
    iterations: int | None = None,
) -> None:
    """Poll for work until stopped, or for *iterations* loop passes when given."""
    requeued = _requeue_interrupted()
    if requeued:
        logger.info("requeued %d interrupted document(s)", requeued)
    ran = 0
    while True:
        if run_once(convert) is None:
            time.sleep(poll_seconds)
        ran += 1
        if iterations is not None and ran >= iterations:
            return


def main() -> None:
    """Entry point: log setup, then serve forever."""
    logging.basicConfig(level=logging.INFO, format="%(asctime)s worker %(levelname)s %(message)s")
    logger.info("worker started, polling every %gs", POLL_SECONDS)
    serve()


if __name__ == "__main__":
    main()
