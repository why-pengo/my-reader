"""Document upload, listing and deletion: the /api/documents REST API."""

import hashlib
import shutil
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, File, HTTPException, Response, UploadFile
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from my_reader.config import data_dir
from my_reader.db import connect

router = APIRouter(prefix="/api/documents", tags=["documents"])


class DocumentOut(BaseModel):
    id: str
    title: str
    kind: str
    status: str
    created_at: str


KIND_BY_SUFFIX = {".pdf": "pdf", ".md": "markdown"}


def _document_dir(doc_id: str) -> Path:
    """Where a document's stored source bytes live."""
    return data_dir() / "docs" / doc_id


@router.post("", status_code=201, response_model=DocumentOut)
def upload_document(file: UploadFile = File(...)) -> DocumentOut | JSONResponse:
    name = Path(file.filename or "").name
    kind = KIND_BY_SUFFIX.get(Path(name).suffix.lower())
    if kind is None:
        raise HTTPException(status_code=415, detail="unsupported file type")
    payload = file.file.read()
    digest = hashlib.sha256(payload).hexdigest()
    doc_id = uuid.uuid4().hex
    title = Path(name).stem
    created_at = datetime.now(timezone.utc).isoformat(timespec="microseconds")

    with connect() as conn:
        existing = conn.execute("SELECT id FROM document WHERE sha256 = ?", (digest,)).fetchone()
        if existing is not None:
            return JSONResponse(
                status_code=409,
                content={"detail": "document already exists", "id": existing["id"]},
            )
        directory = _document_dir(doc_id)
        directory.mkdir(parents=True)
        try:
            stored = directory / ("source.pdf" if kind == "pdf" else "book.md")
            stored.write_bytes(payload)
            status = "queued" if kind == "pdf" else "ready"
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
            return JSONResponse(
                status_code=409,
                content={"detail": "document already exists", "id": existing["id"]},
            )
        except Exception:
            shutil.rmtree(directory, ignore_errors=True)
            raise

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
            "SELECT id, title, kind, status, created_at FROM document"
            " ORDER BY created_at DESC, rowid DESC"
        ).fetchall()
    return [DocumentOut(**dict(row)) for row in rows]


@router.get("/{document_id}", response_model=DocumentOut)
def get_document(document_id: str) -> DocumentOut:
    with connect() as conn:
        row = conn.execute(
            "SELECT id, title, kind, status, created_at FROM document WHERE id = ?",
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
        shutil.rmtree(_document_dir(document_id), ignore_errors=True)
        conn.execute("DELETE FROM document WHERE id = ?", (document_id,))
    return Response(status_code=204)
