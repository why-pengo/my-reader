"""Document content and reading progress: markdown, images, source PDF and progress."""

import mimetypes
import re
from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, HTTPException, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from pypdf import PdfReader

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


class ContentEntry(BaseModel):
    title: str
    level: int
    page: int | None
    heading: int | None


def _get_document(document_id: str) -> tuple[str, str]:
    """Return (kind, status) for the document, or raise 404."""
    with connect() as conn:
        row = conn.execute(
            "SELECT id, kind, status FROM document WHERE id = ?", (document_id,)
        ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="document not found")
    return row["kind"], row["status"]


def _normalize(text: str) -> str:
    """Normalize text for heading comparison."""
    text = text.lower()
    text = text.replace("\u2018", "'").replace("\u2019", "'")
    text = text.replace("\u201c", '"').replace("\u201d", '"')
    text = re.sub(r"[\W_]+", " ", text)
    return text.strip()


def _headings(markdown: str) -> list[tuple[int, str, int]]:
    """Return (depth, title, index) for each ATX heading, skipping fenced code blocks."""
    result: list[tuple[int, str, int]] = []
    in_fence = False
    fence_char: str | None = None
    fence_len = 0
    index = 0
    for line in markdown.splitlines():
        if not in_fence:
            m_open = re.match(r"^ {0,3}(`{3,}|~{3,})", line)
            if m_open:
                fence_char = m_open.group(1)[0]
                fence_len = len(m_open.group(1))
                in_fence = True
            else:
                m = re.match(r"^( {0,3})(#{1,6})(?:[ \t]+(.*))?[ \t]*$", line)
                if m:
                    depth = len(m.group(2))
                    title = m.group(3) or ""
                    title = re.sub(r"[ \t]+#+\s*$", "", title).strip()
                    result.append((depth, title, index))
                    index += 1
        else:
            m_close = re.match(r"^ {0,3}(`{3,}|~{3,})[ \t]*$", line)
            if m_close:
                close_char = m_close.group(1)[0]
                close_len = len(m_close.group(1))
                if close_char == fence_char and close_len >= fence_len:
                    in_fence = False
                    fence_char = None
                    fence_len = 0
    return result


def _heading_entries(headings: list[tuple[int, str, int]]) -> list[ContentEntry]:
    """Create ContentEntry list from headings at the two smallest distinct depths."""
    if not headings:
        return []
    distinct_depths = sorted(set(h[0] for h in headings))
    target_depths = distinct_depths[:2]
    level_map = {d: i + 1 for i, d in enumerate(target_depths)}
    entries: list[ContentEntry] = []
    for depth, title, idx in headings:
        if depth in level_map:
            entries.append(
                ContentEntry(title=title, level=level_map[depth], page=None, heading=idx)
            )
    return entries


def _outline(reader: PdfReader) -> list[tuple[str, int | None, int]]:
    """Walk PDF outline: level 1 items and their direct children at level 2; skip deeper."""

    def walk(items: list, level: int) -> list[tuple[str, int | None, int]]:
        entries: list[tuple[str, int | None, int]] = []
        i = 0
        while i < len(items):
            item = items[i]
            if isinstance(item, list):
                # Nested list: recurse at next level if we haven't exceeded level 2
                if level < 2:
                    entries.extend(walk(item, level + 1))
            else:
                # Destination
                if level <= 2:
                    title = item["/Title"]
                    pg = reader.get_destination_page_number(item)
                    page = pg + 1 if isinstance(pg, int) and pg >= 0 else None
                    entries.append((title, page, level))
                    # Check if next item is a child list
                    if i + 1 < len(items) and isinstance(items[i + 1], list):
                        if level < 2:
                            entries.extend(walk(items[i + 1], level + 1))
                        i += 1
            i += 1
        return entries

    return walk(reader.outline, 1)


def _match(
    outline_entries: list[ContentEntry],
    headings: list[tuple[int, str, int]],
) -> list[ContentEntry]:
    """Match outline entries to headings in forward-only order."""
    norm_headings = [(h[2], _normalize(h[1])) for h in headings]  # (index, normalized)
    cursor = 0
    result: list[ContentEntry] = []
    for entry in outline_entries:
        norm_entry = _normalize(entry.title)
        matched_idx: int | None = None
        for j in range(cursor, len(norm_headings)):
            h_idx, norm_h = norm_headings[j]
            if norm_h == norm_entry or norm_h + " " == norm_entry[: len(norm_h) + 1]:
                matched_idx = h_idx
                cursor = h_idx + 1
                break
        result.append(
            ContentEntry(
                title=entry.title,
                level=entry.level,
                page=entry.page,
                heading=matched_idx,
            )
        )
    return result


@router.get("/{document_id}/markdown", response_class=Response)
def get_markdown(document_id: str) -> Response:
    _, status = _get_document(document_id)
    if status != "ready":
        raise HTTPException(status_code=409, detail="document is not ready")
    path = data_dir() / "docs" / document_id / "book.md"
    if not path.is_file():
        raise HTTPException(status_code=404, detail="markdown not found")
    return Response(path.read_bytes(), media_type="text/markdown")


@router.get("/{document_id}/contents", response_model=list[ContentEntry])
def get_contents(document_id: str) -> list[ContentEntry]:
    kind, status = _get_document(document_id)
    if status != "ready":
        raise HTTPException(status_code=409, detail="document is not ready")
    doc_dir = data_dir() / "docs" / document_id
    book_md_path = doc_dir / "book.md"
    book_md = ""
    if book_md_path.is_file():
        try:
            book_md = book_md_path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            book_md = ""
    headings = _headings(book_md)
    if kind == "pdf":
        source_pdf_path = doc_dir / "source.pdf"
        if source_pdf_path.is_file():
            reader = PdfReader(str(source_pdf_path))
            outline_entries = _outline(reader)
            if outline_entries:
                # Convert outline entries to ContentEntry list (without heading yet)
                outline_content_entries = [
                    ContentEntry(title=t, level=lvl, page=pg, heading=None)
                    for t, pg, lvl in outline_entries
                ]
                return _match(outline_content_entries, headings)
    # Fallback: use heading entries from book.md
    return _heading_entries(headings)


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
