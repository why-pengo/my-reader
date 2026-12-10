PDF_BYTES = b"%PDF-1.4\n% synthetic test fixture\n%%EOF\n"
MD_BYTES = b"# Chapter One\n\nSynthetic text.\n"


def upload(client, name, data, content_type="application/octet-stream"):
    return client.post("/api/documents", files={"file": (name, data, content_type)})


def test_uploading_a_pdf_creates_a_document_with_kind_pdf_and_status_queued_and_returns_201_with_its_id(
    client,
):
    response = upload(client, "book.pdf", PDF_BYTES, content_type="application/pdf")
    assert response.status_code == 201
    body = response.json()
    assert isinstance(body["id"], str) and body["id"]
    fetched = client.get(f"/api/documents/{body['id']}")
    assert fetched.status_code == 200
    assert fetched.json()["kind"] == "pdf"
    assert fetched.json()["status"] == "queued"


def test_uploading_a_md_file_creates_a_document_with_kind_markdown_and_status_ready_and_stores_it_as_book_md(
    client, data_dir
):
    response = upload(client, "notes.md", MD_BYTES, content_type="text/markdown")
    assert response.status_code == 201
    doc_id = response.json()["id"]
    fetched = client.get(f"/api/documents/{doc_id}")
    assert fetched.status_code == 200
    assert fetched.json()["kind"] == "markdown"
    assert fetched.json()["status"] == "ready"
    assert (data_dir / "docs" / doc_id / "book.md").read_bytes() == MD_BYTES


def test_uploading_any_other_file_type_returns_415(client, data_dir):
    response = upload(client, "notes.txt", b"just some plain text\n")
    assert response.status_code == 415
    assert client.get("/api/documents").json() == []
    docs = data_dir / "docs"
    assert not docs.exists() or not any(docs.iterdir())


def test_uploading_the_same_bytes_twice_returns_409_with_the_existing_documents_id(client):
    first = upload(client, "book.pdf", PDF_BYTES, content_type="application/pdf")
    assert first.status_code == 201
    first_id = first.json()["id"]
    second = upload(client, "copy.pdf", PDF_BYTES, content_type="application/pdf")
    assert second.status_code == 409
    assert second.json()["id"] == first_id
    assert len(client.get("/api/documents").json()) == 1


def test_title_defaults_to_the_file_name_without_its_extension(client):
    response = upload(client, "My Book.pdf", PDF_BYTES, content_type="application/pdf")
    assert response.status_code == 201
    assert response.json()["title"] == "My Book"


def test_a_pdf_upload_is_stored_as_source_pdf(client, data_dir):
    response = upload(client, "book.pdf", PDF_BYTES, content_type="application/pdf")
    assert response.status_code == 201
    doc_id = response.json()["id"]
    assert (data_dir / "docs" / doc_id / "source.pdf").read_bytes() == PDF_BYTES


def test_listing_documents_returns_id_title_kind_status_and_created_at_newest_first(client):
    first = upload(client, "first.md", MD_BYTES, content_type="text/markdown")
    assert first.status_code == 201
    second = upload(client, "second.pdf", PDF_BYTES, content_type="application/pdf")
    assert second.status_code == 201
    first_id, second_id = first.json()["id"], second.json()["id"]
    listing = client.get("/api/documents").json()
    assert [d["id"] for d in listing] == [second_id, first_id]
    for d in listing:
        assert {"id", "title", "kind", "status", "created_at"} <= set(d)
    assert listing[0]["title"] == "second"


def test_getting_an_unknown_document_returns_404(client):
    response = upload(client, "notes.md", MD_BYTES, content_type="text/markdown")
    assert response.status_code == 201
    doc_id = response.json()["id"]
    assert client.get(f"/api/documents/{doc_id}").status_code == 200
    assert client.get("/api/documents/does-not-exist").status_code == 404


def test_deleting_a_document_removes_its_row_its_progress_row_and_its_directory(client, data_dir):
    from my_reader.db import connect

    response = upload(client, "notes.md", MD_BYTES, content_type="text/markdown")
    assert response.status_code == 201
    doc_id = response.json()["id"]
    with connect() as conn:
        conn.execute(
            "INSERT INTO progress (document_id, paragraph_index, pdf_page, read_status,"
            " view, updated_at) VALUES (?, 3, 2, 'reading', 'reflow', ?)",
            (doc_id, "2026-12-07T23:00:00+00:00"),
        )
        conn.commit()
    assert client.delete(f"/api/documents/{doc_id}").status_code == 204
    assert client.get(f"/api/documents/{doc_id}").status_code == 404
    assert client.get("/api/documents").json() == []
    with connect() as conn:
        (count,) = conn.execute(
            "SELECT COUNT(*) FROM progress WHERE document_id = ?", (doc_id,)
        ).fetchone()
    assert count == 0
    assert not (data_dir / "docs" / doc_id).exists()


def test_an_upload_is_hashed_and_stored_in_bounded_chunks(client, data_dir, monkeypatch):
    from my_reader import documents

    monkeypatch.setattr(documents, "CHUNK_SIZE", 7)
    data = PDF_BYTES * 50
    first = upload(client, "big.pdf", data, content_type="application/pdf")
    assert first.status_code == 201
    stored = data_dir / "docs" / first.json()["id"] / "source.pdf"
    assert stored.read_bytes() == data
    second = upload(client, "again.pdf", data, content_type="application/pdf")
    assert second.status_code == 409
    assert second.json()["id"] == first.json()["id"]
    assert not any((data_dir / "docs" / ".incoming").iterdir())


def test_a_failed_file_removal_keeps_the_document_so_deleting_can_be_retried(
    client, data_dir, monkeypatch
):
    import pytest

    from my_reader import documents

    doc_id = upload(client, "book.pdf", PDF_BYTES, content_type="application/pdf").json()["id"]

    def refuse(path, **kwargs):
        raise PermissionError(path)

    monkeypatch.setattr(documents.shutil, "rmtree", refuse)
    with pytest.raises(PermissionError):
        client.delete(f"/api/documents/{doc_id}")
    assert client.get(f"/api/documents/{doc_id}").status_code == 200


def test_deleting_a_document_whose_directory_is_already_gone_returns_204(client, data_dir):
    import shutil

    doc_id = upload(client, "book.pdf", PDF_BYTES, content_type="application/pdf").json()["id"]
    shutil.rmtree(data_dir / "docs" / doc_id)
    assert client.delete(f"/api/documents/{doc_id}").status_code == 204
    assert client.get(f"/api/documents/{doc_id}").status_code == 404


def test_uploads_are_staged_inside_the_docs_mount_so_the_final_move_stays_on_one_filesystem(
    data_dir,
):
    from io import BytesIO

    from starlette.datastructures import UploadFile

    from my_reader.documents import _stage

    staged, _ = _stage(UploadFile(filename="book.pdf", file=BytesIO(PDF_BYTES)))
    try:
        staging_dir = data_dir / "docs" / ".incoming"
        assert staged.parent == staging_dir
        assert staging_dir.is_dir()
    finally:
        staged.unlink(missing_ok=True)
