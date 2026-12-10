"""Document upload, listing and deletion: the /api/documents REST API."""

import hashlib
import os
import shutil
import sqlite3
import tempfile
import uuid
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, File, HTTPException, Response, UploadFile
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from my_reader.config import data_dir, document_dir
from my_reader.db import connect

router = APIRouter(prefix="/api/documents", tags=["documents"])


class DocumentOut(BaseModel):
    id: str
    title: str
    kind: str
    status: str
    created_at: str
    read_status: str = "unread"
    error: str | None = None


KIND_BY_SUFFIX = {".pdf": "pdf", ".md": "markdown"}

# Uploads are hashed and written in chunks this size, so memory stays flat for any file size.
CHUNK_SIZE = 1024 * 1024


def _stage(file: UploadFile) -> tuple[Path, str]:
    """Stream an upload to DATA_DIR/docs/.incoming; return it and its sha256.

    Staging shares the docs mount with the destination, so the final rename never
    crosses a filesystem in prod (DATA_DIR is a named volume, DATA_DIR/docs a bind mount).
    """
    incoming = data_dir() / "docs" / ".incoming"
    incoming.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256()
    fd, name = tempfile.mkstemp(dir=incoming, suffix=".part")
    with os.fdopen(fd, "wb") as out:
        while chunk := file.file.read(CHUNK_SIZE):
            digest.update(chunk)
            out.write(chunk)
    return Path(name), digest.hexdigest()


def _duplicate(existing_id: str) -> JSONResponse:
    return JSONResponse(
        status_code=409, content={"detail": "document already exists", "id": existing_id}
    )


@router.post("", status_code=201, response_model=DocumentOut)
def upload_document(file: UploadFile = File(...)) -> DocumentOut | JSONResponse:
    name = Path(file.filename or "").name
    kind = KIND_BY_SUFFIX.get(Path(name).suffix.lower())
    if kind is None:
        raise HTTPException(status_code=415, detail="unsupported file type")
    staged, digest = _stage(file)
    doc_id = uuid.uuid4().hex
    title = Path(name).stem
    created_at = datetime.now(timezone.utc).isoformat(timespec="microseconds")
    status = "queued" if kind == "pdf" else "ready"

    try:
        with connect() as conn:
            existing = conn.execute(
                "SELECT id FROM document WHERE sha256 = ?", (digest,)
            ).fetchone()
            if existing is not None:
                return _duplicate(existing["id"])
            directory = document_dir(doc_id)
            directory.mkdir(parents=True)
            try:
                staged.replace(directory / ("source.pdf" if kind == "pdf" else "book.md"))
                conn.execute(
                    "INSERT INTO document (id, title, kind, status, sha256, created_at)"
                    " VALUES (?, ?, ?, ?, ?, ?)",
                    (doc_id, title, kind, status, digest, created_at),
                )
            except sqlite3.IntegrityError:
                shutil.rmtree(directory, ignore_errors=True)
                existing = conn.execute(
                    "SELECT id FROM document WHERE sha256 = ?", (digest,)
                ).fetchone()
                return _duplicate(existing["id"])
            except Exception:
                shutil.rmtree(directory, ignore_errors=True)
                raise
    finally:
        staged.unlink(missing_ok=True)

    return DocumentOut(
        id=doc_id,
        title=title,
        kind=kind,
        status=status,
        created_at=created_at,
    )


@router.get("", response_model=list[DocumentOut])
def list_documents() -> list[DocumentOut]:
    with connect() as conn:
        rows = conn.execute(
            "SELECT d.id, d.title, d.kind, d.status, d.created_at,"
            " COALESCE(p.read_status, 'unread') AS read_status, d.error"
            " FROM document d LEFT JOIN progress p ON p.document_id = d.id"
            " ORDER BY d.created_at DESC, d.rowid DESC"
        ).fetchall()
    return [DocumentOut(**dict(row)) for row in rows]


@router.get("/{document_id}", response_model=DocumentOut)
def get_document(document_id: str) -> DocumentOut:
    with connect() as conn:
        row = conn.execute(
            "SELECT d.id, d.title, d.kind, d.status, d.created_at,"
            " COALESCE(p.read_status, 'unread') AS read_status, d.error"
            " FROM document d LEFT JOIN progress p ON p.document_id = d.id"
            " WHERE d.id = ?",
            (document_id,),
        ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="document not found")
    return DocumentOut(**dict(row))


@router.delete("/{document_id}", status_code=204)
def delete_document(document_id: str) -> Response:
    with connect() as conn:
        existing = conn.execute("SELECT id FROM document WHERE id = ?", (document_id,)).fetchone()
        if existing is None:
            raise HTTPException(status_code=404, detail="document not found")
        # Files first, and any failure but a missing directory aborts the delete: the row
        # stays, so deleting again retries instead of returning 404 over leftover files.
        try:
            shutil.rmtree(document_dir(document_id))
        except FileNotFoundError:
            pass
        conn.execute("DELETE FROM document WHERE id = ?", (document_id,))
    return Response(status_code=204)
