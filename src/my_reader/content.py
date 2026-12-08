"""Document content and reading progress: markdown, images, source PDF and progress."""

import mimetypes
from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, HTTPException, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from my_reader.config import data_dir
from my_reader.db import connect

router = APIRouter(prefix="/api/documents", tags=["content"])


class ProgressIn(BaseModel):
    paragraph_index: int = Field(ge=0, le=2**63 - 1)
    pdf_page: int = Field(ge=1, le=2**63 - 1)
    read_status: Literal["unread", "reading", "finished"]
    view: Literal["reflow", "pdf"]


class ProgressOut(BaseModel):
    document_id: str
    paragraph_index: int
    pdf_page: int
    read_status: Literal["unread", "reading", "finished"]
    view: Literal["reflow", "pdf"]
    updated_at: str | None


def _get_document(document_id: str) -> tuple[str, str]:
    """Return (kind, status) for the document, or raise 404."""
    with connect() as conn:
        row = conn.execute(
            "SELECT id, kind, status FROM document WHERE id = ?", (document_id,)
        ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="document not found")
    return row["kind"], row["status"]


@router.get("/{document_id}/markdown", response_class=Response)
def get_markdown(document_id: str) -> Response:
    _, status = _get_document(document_id)
    if status != "ready":
        raise HTTPException(status_code=409, detail="document is not ready")
    path = data_dir() / "docs" / document_id / "book.md"
    if not path.is_file():
        raise HTTPException(status_code=404, detail="markdown not found")
    return Response(path.read_bytes(), media_type="text/markdown")


@router.get("/{document_id}/images/{name}", response_class=Response)
def get_image(document_id: str, name: str) -> Response:
    _get_document(document_id)
    if ".." in name or "/" in name or "\\" in name:
        raise HTTPException(status_code=404, detail="image not found")
    path = data_dir() / "docs" / document_id / "images" / name
    if not path.is_file():
        raise HTTPException(status_code=404, detail="image not found")
    media_type = mimetypes.guess_type(name)[0] or "application/octet-stream"
    return Response(path.read_bytes(), media_type=media_type)


@router.get("/{document_id}/source")
def get_source(document_id: str) -> FileResponse:
    kind, _ = _get_document(document_id)
    if kind != "pdf":
        raise HTTPException(status_code=404, detail="source not found")
    path = data_dir() / "docs" / document_id / "source.pdf"
    if not path.is_file():
        raise HTTPException(status_code=404, detail="source not found")
    return FileResponse(path, media_type="application/pdf")


@router.get("/{document_id}/progress", response_model=ProgressOut)
def get_progress(document_id: str) -> ProgressOut:
    _get_document(document_id)
    with connect() as conn:
        row = conn.execute(
            "SELECT document_id, paragraph_index, pdf_page, read_status, view, updated_at"
            " FROM progress WHERE document_id = ?",
            (document_id,),
        ).fetchone()
    if row is None:
        return ProgressOut(
            document_id=document_id,
            paragraph_index=0,
            pdf_page=1,
            read_status="unread",
            view="reflow",
            updated_at=None,
        )
    return ProgressOut(**dict(row))


@router.put("/{document_id}/progress", response_model=ProgressOut)
def put_progress(document_id: str, progress: ProgressIn) -> ProgressOut:
    _get_document(document_id)
    updated_at = datetime.now(timezone.utc).isoformat(timespec="microseconds")
    with connect() as conn:
        conn.execute(
            "INSERT INTO progress"
            " (document_id, paragraph_index, pdf_page, read_status, view, updated_at)"
            " VALUES (?, ?, ?, ?, ?, ?)"
            " ON CONFLICT(document_id) DO UPDATE SET"
            " paragraph_index=excluded.paragraph_index,"
            " pdf_page=excluded.pdf_page,"
            " read_status=excluded.read_status,"
            " view=excluded.view,"
            " updated_at=excluded.updated_at",
            (
                document_id,
                progress.paragraph_index,
                progress.pdf_page,
                progress.read_status,
                progress.view,
                updated_at,
            ),
        )
    return ProgressOut(
        document_id=document_id,
        paragraph_index=progress.paragraph_index,
        pdf_page=progress.pdf_page,
        read_status=progress.read_status,
        view=progress.view,
        updated_at=updated_at,
    )
