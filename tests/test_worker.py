import re

import my_reader.worker as worker
from my_reader.cleanup import clean
from my_reader.db import connect

IMAGE_NAME = "figure-1.png"
PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"fake-png-body"


def queue(doc_id, kind="pdf", status="queued", created_at="2026-12-08T00:00:00+00:00"):
    """Insert a document row with the given fields."""
    with connect() as conn:
        conn.execute(
            "INSERT INTO document (id, title, kind, status, sha256, created_at)"
            " VALUES (?, ?, ?, ?, ?, ?)",
            (doc_id, doc_id, kind, status, f"sha-{doc_id}", created_at),
        )
        conn.commit()


def row(doc_id):
    """Return the (status, error) row for a document."""
    with connect() as conn:
        status, error = conn.execute(
            "SELECT status, error FROM document WHERE id = ?", (doc_id,)
        ).fetchone()
    return status, error


class _FakeConverter:
    """Stand-in for Docling: records calls, writes a tiny fake image, returns markdown."""

    def __init__(self, markdown="# Book\n", images=(IMAGE_NAME,), error=None):
        self.markdown = markdown
        self.images = images
        self.error = error
        self.calls = []

    def __call__(self, source, images_dir):
        self.calls.append((source, images_dir))
        if self.error is not None:
            raise self.error
        for name in self.images:
            (images_dir / name).write_bytes(PNG_BYTES)
        return self.markdown


def fake(markdown="# Book\n", images=(IMAGE_NAME,), error=None):
    """Build a fake converter callable."""
    return _FakeConverter(markdown=markdown, images=images, error=error)


def test_a_queued_document_is_set_to_converting_before_conversion_starts(data_dir):
    queue("doc-1")
    seen = []

    def convert(source, images_dir):
        seen.append((source.parent.name, row(source.parent.name)[0]))
        return "# Book\n"

    assert worker.run_once(convert) == "doc-1"
    assert seen == [("doc-1", "converting")]


def test_a_successful_conversion_writes_book_md_and_images_and_sets_status_ready(data_dir):
    queue("doc-1")
    markdown = "# Book\n\n![Figure 1](images/figure-1.png)\n"
    convert = fake(markdown=markdown)

    assert worker.run_once(convert) == "doc-1"

    assert row("doc-1")[0] == "ready"
    book_md = data_dir / "docs" / "doc-1" / "book.md"
    assert book_md.read_text() == clean(markdown)
    image = data_dir / "docs" / "doc-1" / "images" / IMAGE_NAME
    assert image.read_bytes() == PNG_BYTES


def test_image_links_in_book_md_are_relative_and_of_the_form_images_name_png(data_dir):
    queue("doc-1")
    images_dir = data_dir / "docs" / "doc-1" / "images"
    absolute = f"# Book\n\n![Figure 1]({images_dir / IMAGE_NAME})\n"
    convert = fake(markdown=absolute)

    assert worker.run_once(convert) == "doc-1"

    book_md = (data_dir / "docs" / "doc-1" / "book.md").read_text()
    links = re.findall(r"!\[[^\]]*\]\(([^)]+)\)", book_md)
    assert links
    for link in links:
        assert re.fullmatch(r"images/[^/]+\.png", link)
    assert links == [f"images/{IMAGE_NAME}"]
    assert (data_dir / "docs" / "doc-1" / links[0]).exists()


def test_the_converted_markdown_is_passed_through_cleanup_clean_before_it_is_written(data_dir):
    queue("doc-1")
    raw = "## 1\n\n# Introduction\n\nBody text.\n"
    convert = fake(markdown=raw)

    assert worker.run_once(convert) == "doc-1"

    book_md = (data_dir / "docs" / "doc-1" / "book.md").read_text()
    assert book_md == clean(raw)
    assert "## 1\n\n# Introduction" not in book_md


def test_a_converter_exception_sets_status_failed_with_the_error_message_and_the_next_queued_document_is_still_converted(
    data_dir,
):
    queue("doc-1", created_at="2026-12-08T00:00:01+00:00")
    queue("doc-2", created_at="2026-12-08T00:00:02+00:00")

    def convert(source, images_dir):
        if source.parent.name == "doc-1":
            raise RuntimeError("docling exploded")
        (images_dir / IMAGE_NAME).write_bytes(PNG_BYTES)
        return "# Book\n"

    assert worker.run_once(convert) == "doc-1"
    status, error = row("doc-1")
    assert status == "failed"
    assert error == "docling exploded"

    assert worker.run_once(convert) == "doc-2"
    assert row("doc-2")[0] == "ready"
    assert (data_dir / "docs" / "doc-2" / "book.md").read_text() == "# Book\n"


def test_queued_documents_are_converted_oldest_first(data_dir):
    queue("doc-new", created_at="2026-12-08T00:00:02+00:00")
    queue("doc-old", created_at="2026-12-08T00:00:01+00:00")
    convert = fake()

    assert worker.run_once(convert) == "doc-old"
    assert worker.run_once(convert) == "doc-new"
    assert [source.parent.name for source, _ in convert.calls] == ["doc-old", "doc-new"]


def test_a_document_left_converting_when_the_worker_starts_is_set_back_to_queued(data_dir):
    queue("doc-1", status="converting")
    seen = []

    def convert(source, images_dir):
        seen.append((source.parent.name, row(source.parent.name)[0]))
        return "# Book\n"

    worker.serve(convert, iterations=1, poll_seconds=0)

    assert row("doc-1")[0] == "ready"
    assert seen == [("doc-1", "converting")]


def test_markdown_documents_are_never_picked_up_by_the_worker(data_dir):
    queue("doc-md", kind="markdown")
    queue("doc-pdf")
    convert = fake()

    assert worker.run_once(convert) == "doc-pdf"
    assert worker.run_once(convert) is None
    assert row("doc-md")[0] == "queued"
    assert [source.parent.name for source, _ in convert.calls] == ["doc-pdf"]


def test_a_document_deleted_during_conversion_leaves_no_files(data_dir):
    """The worker must remove the directory it recreated when its final status
    UPDATE matches no row, so a deleted document leaves no files behind."""
    queue("doc-1")

    def convert(source, images_dir):
        (images_dir / IMAGE_NAME).write_bytes(PNG_BYTES)
        with connect() as conn:
            conn.execute("DELETE FROM document WHERE id = 'doc-1'")
        return "# Book\n"

    assert worker.run_once(convert) == "doc-1"
    assert not (data_dir / "docs" / "doc-1").exists()
