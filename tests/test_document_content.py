"""Acceptance tests for issue 4: content delivery and reading-progress endpoints."""

import base64

MD_BYTES = b"# Chapter One\n\nSynthetic text.\n"
PDF_BYTES = b"%PDF-1.4\n% synthetic test fixture\n%%EOF\n"
# Minimal but structurally valid 1x1 PNG, used as the image fixture bytes.
PNG_BYTES = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mP4z8AAAAMBAQD3A0FDAAAAAElFTkSuQmCC"
)


def upload(client, name, data, content_type):
    return client.post("/api/documents", files={"file": (name, data, content_type)})


def test_get_markdown_returns_200_with_book_md_bytes_and_text_markdown_content_type_when_ready(
    client,
):
    created = upload(client, "notes.md", MD_BYTES, content_type="text/markdown")
    assert created.json()["status"] == "ready"
    doc_id = created.json()["id"]
    response = client.get(f"/api/documents/{doc_id}/markdown")
    assert response.status_code == 200
    assert response.content == MD_BYTES
    assert response.headers["content-type"].startswith("text/markdown")


def test_get_markdown_returns_409_when_document_status_is_not_ready(client):
    created = upload(client, "book.pdf", PDF_BYTES, content_type="application/pdf")
    assert created.json()["status"] == "queued"
    doc_id = created.json()["id"]
    response = client.get(f"/api/documents/{doc_id}/markdown")
    assert response.status_code == 409


def test_get_image_returns_200_with_file_bytes_and_image_content_type(client, data_dir):
    doc_id = upload(client, "notes.md", MD_BYTES, content_type="text/markdown").json()["id"]
    images_dir = data_dir / "docs" / doc_id / "images"
    images_dir.mkdir(parents=True, exist_ok=True)
    (images_dir / "fig1.png").write_bytes(PNG_BYTES)
    response = client.get(f"/api/documents/{doc_id}/images/fig1.png")
    assert response.status_code == 200
    assert response.content == PNG_BYTES
    assert response.headers["content-type"].startswith("image/png")


def test_get_image_returns_404_when_name_has_consecutive_dots_or_slash(client, data_dir):
    doc_id = upload(client, "notes.md", MD_BYTES, content_type="text/markdown").json()["id"]
    images_dir = data_dir / "docs" / doc_id / "images"
    images_dir.mkdir(parents=True, exist_ok=True)
    (images_dir / "fig1.png").write_bytes(PNG_BYTES)
    (images_dir / "a..b.png").write_bytes(PNG_BYTES)
    control = client.get(f"/api/documents/{doc_id}/images/fig1.png")
    assert control.status_code == 200
    dots = client.get(f"/api/documents/{doc_id}/images/a..b.png")
    assert dots.status_code == 404
    slash = client.get(f"/api/documents/{doc_id}/images/%2E%2E%2Fsecret.png")
    assert slash.status_code == 404


def test_get_source_returns_pdf_bytes_with_application_pdf_for_pdf_and_404_for_markdown(client):
    pdf_id = upload(client, "book.pdf", PDF_BYTES, content_type="application/pdf").json()["id"]
    source = client.get(f"/api/documents/{pdf_id}/source")
    assert source.status_code == 200
    assert source.content == PDF_BYTES
    assert source.headers["content-type"].startswith("application/pdf")

    md_id = upload(client, "notes.md", MD_BYTES, content_type="text/markdown").json()["id"]
    assert client.get(f"/api/documents/{md_id}/source").status_code == 404


def test_get_progress_returns_defaults_when_no_progress_is_saved(client):
    doc_id = upload(client, "notes.md", MD_BYTES, content_type="text/markdown").json()["id"]
    response = client.get(f"/api/documents/{doc_id}/progress")
    assert response.status_code == 200
    body = response.json()
    assert body["paragraph_index"] == 0
    assert body["pdf_page"] == 1
    assert body["read_status"] == "unread"
    assert body["view"] == "reflow"


def test_put_progress_echoes_stored_values_and_get_returns_them_with_updated_at(client):
    doc_id = upload(client, "notes.md", MD_BYTES, content_type="text/markdown").json()["id"]
    payload = {"paragraph_index": 12, "pdf_page": 3, "read_status": "reading", "view": "pdf"}
    put = client.put(f"/api/documents/{doc_id}/progress", json=payload)
    assert put.status_code == 200
    put_body = put.json()
    assert put_body["paragraph_index"] == 12
    assert put_body["pdf_page"] == 3
    assert put_body["read_status"] == "reading"
    assert put_body["view"] == "pdf"
    assert put_body["document_id"] == doc_id
    first_updated_at = put_body["updated_at"]
    assert isinstance(first_updated_at, str) and first_updated_at

    second_payload = {
        "paragraph_index": 20,
        "pdf_page": 5,
        "read_status": "finished",
        "view": "reflow",
    }
    second_put = client.put(f"/api/documents/{doc_id}/progress", json=second_payload)
    assert second_put.status_code == 200
    second_body = second_put.json()
    assert second_body["paragraph_index"] == 20
    assert second_body["pdf_page"] == 5
    assert second_body["read_status"] == "finished"
    assert second_body["view"] == "reflow"
    second_updated_at = second_body["updated_at"]
    assert second_updated_at > first_updated_at

    fetched = client.get(f"/api/documents/{doc_id}/progress")
    assert fetched.status_code == 200
    body = fetched.json()
    assert body["paragraph_index"] == 20
    assert body["pdf_page"] == 5
    assert body["read_status"] == "finished"
    assert body["view"] == "reflow"
    assert body["updated_at"] == second_updated_at


def test_put_progress_rejects_invalid_values_with_422_and_does_not_change_get(client):
    doc_id = upload(client, "notes.md", MD_BYTES, content_type="text/markdown").json()["id"]
    progress_url = f"/api/documents/{doc_id}/progress"
    before = client.get(progress_url).json()

    too_low = client.put(
        progress_url,
        json={"paragraph_index": -1, "pdf_page": 1, "read_status": "unread", "view": "reflow"},
    )
    assert too_low.status_code == 422

    bad_status = client.put(
        progress_url,
        json={"paragraph_index": 0, "pdf_page": 1, "read_status": "paused", "view": "reflow"},
    )
    assert bad_status.status_code == 422

    paragraph_index_overflow = client.put(
        progress_url,
        json={
            "paragraph_index": 2**63,
            "pdf_page": 1,
            "read_status": "unread",
            "view": "reflow",
        },
    )
    assert paragraph_index_overflow.status_code == 422

    pdf_page_overflow = client.put(
        progress_url,
        json={
            "paragraph_index": 0,
            "pdf_page": 2**63,
            "read_status": "unread",
            "view": "reflow",
        },
    )
    assert pdf_page_overflow.status_code == 422

    after = client.get(progress_url).json()
    for key in ("paragraph_index", "pdf_page", "read_status", "view"):
        assert after[key] == before[key]


def test_list_documents_includes_read_status_unread_or_saved_value(client):
    md_id = upload(client, "notes.md", MD_BYTES, content_type="text/markdown").json()["id"]
    pdf_id = upload(client, "book.pdf", PDF_BYTES, content_type="application/pdf").json()["id"]

    listing = client.get("/api/documents").json()
    by_id = {doc["id"]: doc for doc in listing}
    assert md_id in by_id and pdf_id in by_id
    assert "read_status" in by_id[md_id]
    assert "read_status" in by_id[pdf_id]
    assert by_id[md_id]["read_status"] == "unread"
    assert by_id[pdf_id]["read_status"] == "unread"

    payload = {"paragraph_index": 5, "pdf_page": 2, "read_status": "reading", "view": "reflow"}
    put = client.put(f"/api/documents/{md_id}/progress", json=payload)
    assert put.status_code == 200

    listing = client.get("/api/documents").json()
    by_id = {doc["id"]: doc for doc in listing}
    assert by_id[md_id]["read_status"] == "reading"
    assert by_id[pdf_id]["read_status"] == "unread"
