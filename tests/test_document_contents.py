"""Acceptance tests for issue 46, the contents endpoint."""

from io import BytesIO

from pypdf import PdfWriter

from my_reader.db import connect


def upload(client, name, data, content_type):
    return client.post("/api/documents", files={"file": (name, data, content_type)})


def ready_pdf(client, data_dir, pdf_bytes, book_md):
    """Upload a PDF, force its document to ready, and write book.md beside it."""
    doc_id = upload(client, "book.pdf", pdf_bytes, content_type="application/pdf").json()["id"]
    with connect() as conn:
        conn.execute("UPDATE document SET status = 'ready' WHERE id = ?", (doc_id,))
    doc_dir = data_dir / "docs" / doc_id
    doc_dir.mkdir(parents=True, exist_ok=True)
    (doc_dir / "book.md").write_text(book_md, encoding="utf-8")
    return doc_id


def pdf_with_outline(pages, items):
    """Synthetic PDF with `pages` blank pages and an outline.

    `items` is a list of (title, depth, page_index) triples in outline order,
    with 0-based page indices. Each item is nested under the last item at
    depth-1; moving to a shallower depth drops the deeper parents.
    """
    writer = PdfWriter()
    for _ in range(pages):
        writer.add_blank_page(width=72, height=72)
    parents = {}
    for title, depth, page_index in items:
        for deeper in [d for d in parents if d >= depth]:
            del parents[deeper]
        parent = parents[depth - 1] if depth > 1 else None
        parents[depth] = writer.add_outline_item(title, page_index, parent=parent)
    buffer = BytesIO()
    writer.write(buffer)
    return buffer.getvalue()


def test_pdf_two_level_outline_returns_entries_in_order_with_levels_and_one_based_pages(
    client,
    data_dir,
):
    pdf_bytes = pdf_with_outline(
        4,
        [
            ("Part One", 1, 0),
            ("Chapter A", 2, 1),
            ("Part Two", 1, 2),
            ("Chapter B", 2, 3),
        ],
    )
    book_md = "# Part One\n\n## Chapter A\n\n# Part Two\n\n## Chapter B\n"
    doc_id = ready_pdf(client, data_dir, pdf_bytes, book_md)

    response = client.get(f"/api/documents/{doc_id}/contents")
    assert response.status_code == 200
    entries = response.json()
    assert isinstance(entries, list)
    for entry in entries:
        assert set(entry.keys()) == {"title", "level", "page", "heading"}
    assert [entry["title"] for entry in entries] == [
        "Part One",
        "Chapter A",
        "Part Two",
        "Chapter B",
    ]
    assert [entry["level"] for entry in entries] == [1, 2, 1, 2]
    assert [entry["page"] for entry in entries] == [1, 2, 3, 4]
    assert [entry["heading"] for entry in entries] == [0, 1, 2, 3]


def test_outline_entries_deeper_than_level_two_are_left_out(client, data_dir):
    pdf_bytes = pdf_with_outline(
        4,
        [
            ("First Part", 1, 0),
            ("Middle Chapter", 2, 1),
            ("Deep Section", 3, 2),
            ("Second Part", 1, 3),
        ],
    )
    doc_id = ready_pdf(client, data_dir, pdf_bytes, "Synthetic body text, no headings.\n")

    response = client.get(f"/api/documents/{doc_id}/contents")
    assert response.status_code == 200
    entries = response.json()
    assert isinstance(entries, list)
    for entry in entries:
        assert set(entry.keys()) == {"title", "level", "page", "heading"}
    assert [entry["title"] for entry in entries] == ["First Part", "Middle Chapter", "Second Part"]
    assert [entry["level"] for entry in entries] == [1, 2, 1]


def test_outline_entry_with_colon_matches_period_heading_and_gets_its_index(client, data_dir):
    pdf_bytes = pdf_with_outline(1, [("1: The Surprising Power", 1, 0)])
    book_md = "## 1. The Surprising Power\n\nA paragraph of synthetic text.\n"
    doc_id = ready_pdf(client, data_dir, pdf_bytes, book_md)

    response = client.get(f"/api/documents/{doc_id}/contents")
    assert response.status_code == 200
    entries = response.json()
    assert isinstance(entries, list)
    for entry in entries:
        assert set(entry.keys()) == {"title", "level", "page", "heading"}
    assert len(entries) == 1
    assert entries[0]["title"] == "1: The Surprising Power"
    assert entries[0]["heading"] == 0


def test_outline_entry_with_colon_matches_heading_prefix(client, data_dir):
    pdf_bytes = pdf_with_outline(1, [("THE FUNDAMENTALS: Why Tiny Changes", 1, 0)])
    book_md = "## THE FUNDAMENTALS\n\nA paragraph of synthetic text.\n"
    doc_id = ready_pdf(client, data_dir, pdf_bytes, book_md)

    response = client.get(f"/api/documents/{doc_id}/contents")
    assert response.status_code == 200
    entries = response.json()
    assert isinstance(entries, list)
    for entry in entries:
        assert set(entry.keys()) == {"title", "level", "page", "heading"}
    assert len(entries) == 1
    assert entries[0]["title"] == "THE FUNDAMENTALS: Why Tiny Changes"
    assert entries[0]["heading"] == 0


def test_matching_goes_forward_only(client, data_dir):
    pdf_bytes = pdf_with_outline(1, [("Two", 1, 0), ("Chapter Summary", 1, 0)])
    book_md = "## Chapter Summary\n\n## Two\n\n## Chapter Summary\n"
    doc_id = ready_pdf(client, data_dir, pdf_bytes, book_md)

    response = client.get(f"/api/documents/{doc_id}/contents")
    assert response.status_code == 200
    entries = response.json()
    assert isinstance(entries, list)
    for entry in entries:
        assert set(entry.keys()) == {"title", "level", "page", "heading"}
    assert [entry["title"] for entry in entries] == ["Two", "Chapter Summary"]
    assert [entry["heading"] for entry in entries] == [1, 2]


def test_outline_entry_with_no_matching_heading_has_null_heading_and_is_listed(client, data_dir):
    pdf_bytes = pdf_with_outline(1, [("Known", 1, 0), ("Missing", 1, 0)])
    book_md = "## Known\n"
    doc_id = ready_pdf(client, data_dir, pdf_bytes, book_md)

    response = client.get(f"/api/documents/{doc_id}/contents")
    assert response.status_code == 200
    entries = response.json()
    assert isinstance(entries, list)
    for entry in entries:
        assert set(entry.keys()) == {"title", "level", "page", "heading"}
    assert [entry["title"] for entry in entries] == ["Known", "Missing"]
    assert [entry["heading"] for entry in entries] == [0, None]
    missing = entries[1]
    assert missing["page"] == 1


def test_hash_line_inside_fenced_code_block_is_not_a_heading(client):
    book_md = "# Real\n\n```text\n# Not a heading\n```\n\n## Second\n"
    doc_id = upload(client, "notes.md", book_md.encode(), content_type="text/markdown").json()["id"]

    response = client.get(f"/api/documents/{doc_id}/contents")
    assert response.status_code == 200
    entries = response.json()
    assert isinstance(entries, list)
    for entry in entries:
        assert set(entry.keys()) == {"title", "level", "page", "heading"}
    assert len(entries) == 2
    assert entries[0] == {"title": "Real", "level": 1, "page": None, "heading": 0}
    assert entries[1] == {"title": "Second", "level": 2, "page": None, "heading": 1}


def test_hash_lines_inside_html_blocks_and_list_items_are_not_headings(client):
    book_md = (
        "<!--\n# Hidden\n-->\n\n# Visible\n\n"
        "<div>\n# In a div\n</div>\n\n- item\n\n  # In a list\n\n## Second\n"
    )
    doc_id = upload(client, "notes.md", book_md.encode(), content_type="text/markdown").json()["id"]

    response = client.get(f"/api/documents/{doc_id}/contents")
    assert response.status_code == 200
    assert [(e["title"], e["heading"]) for e in response.json()] == [("Visible", 0), ("Second", 1)]


def test_markdown_document_returns_headings_at_two_smallest_depths_with_null_pages(client):
    book_md = "# A\n\n### B\n\n### C\n\n##### D\n"
    doc_id = upload(client, "notes.md", book_md.encode(), content_type="text/markdown").json()["id"]

    response = client.get(f"/api/documents/{doc_id}/contents")
    assert response.status_code == 200
    entries = response.json()
    assert isinstance(entries, list)
    for entry in entries:
        assert set(entry.keys()) == {"title", "level", "page", "heading"}
    assert [entry["title"] for entry in entries] == ["A", "B", "C"]
    assert [entry["level"] for entry in entries] == [1, 2, 2]
    assert [entry["heading"] for entry in entries] == [0, 1, 2]
    assert all(entry["page"] is None for entry in entries)


def test_pdf_with_no_outline_falls_back_to_book_md_headings(client, data_dir):
    writer = PdfWriter()
    for _ in range(2):
        writer.add_blank_page(width=72, height=72)
    buffer = BytesIO()
    writer.write(buffer)
    doc_id = ready_pdf(client, data_dir, buffer.getvalue(), "# One\n\n## Two\n")

    response = client.get(f"/api/documents/{doc_id}/contents")
    assert response.status_code == 200
    entries = response.json()
    assert isinstance(entries, list)
    for entry in entries:
        assert set(entry.keys()) == {"title", "level", "page", "heading"}
    assert [entry["title"] for entry in entries] == ["One", "Two"]
    assert [entry["level"] for entry in entries] == [1, 2]
    assert [entry["heading"] for entry in entries] == [0, 1]
    assert all(entry["page"] is None for entry in entries)


def test_contents_returns_409_when_not_ready_and_404_for_unknown_id(client):
    writer = PdfWriter()
    writer.add_blank_page(width=72, height=72)
    buffer = BytesIO()
    writer.write(buffer)
    doc_id = upload(client, "book.pdf", buffer.getvalue(), content_type="application/pdf").json()[
        "id"
    ]
    with connect() as conn:
        status = conn.execute("SELECT status FROM document WHERE id = ?", (doc_id,)).fetchone()[
            "status"
        ]
    assert status == "queued"

    queued = client.get(f"/api/documents/{doc_id}/contents")
    assert queued.status_code == 409

    unknown = client.get("/api/documents/does-not-exist/contents")
    assert unknown.status_code == 404


def test_unicode_letters_and_digits_are_kept_when_matching_headings(client, data_dir):
    pdf_bytes = pdf_with_outline(1, [("第二章", 1, 0)])
    book_md = "# 第一章\n\n# 第二章\n"
    doc_id = ready_pdf(client, data_dir, pdf_bytes, book_md)

    response = client.get(f"/api/documents/{doc_id}/contents")
    assert response.status_code == 200
    entries = response.json()
    assert len(entries) == 1
    assert entries[0] == {"title": "第二章", "level": 1, "page": 1, "heading": 1}


def test_fence_closes_only_on_matching_character_and_length(client):
    book_md = "# Top\n\n````text\n```\n# Inside\n````\n\n## Real\n"
    doc_id = upload(client, "notes.md", book_md.encode(), content_type="text/markdown").json()["id"]

    response = client.get(f"/api/documents/{doc_id}/contents")
    assert response.status_code == 200
    entries = response.json()
    assert entries == [
        {"title": "Top", "level": 1, "page": None, "heading": 0},
        {"title": "Real", "level": 2, "page": None, "heading": 1},
    ]


def test_atx_headings_allow_three_spaces_bare_hash_and_keep_hash_in_title(client):
    book_md = "   # Indented Three\n\n    # Indented Four\n\n#\n\n## C#\n"
    doc_id = upload(client, "notes.md", book_md.encode(), content_type="text/markdown").json()["id"]

    response = client.get(f"/api/documents/{doc_id}/contents")
    assert response.status_code == 200
    entries = response.json()
    assert entries == [
        {"title": "Indented Three", "level": 1, "page": None, "heading": 0},
        {"title": "", "level": 1, "page": None, "heading": 1},
        {"title": "C#", "level": 2, "page": None, "heading": 2},
    ]
