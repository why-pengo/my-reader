"""The Docling conversion step, isolated so the API image never needs Docling.

Docling and torch are imported inside the functions here, so the API image and
`make check` never need them: this module imports cleanly with neither installed.
"""

import functools
from pathlib import Path


@functools.cache
def _build_converter():
    """Build the DocumentConverter once; initializing the model pipelines is
    the expensive part, and the converter caches them per instance."""
    # Imported here, not at module level: Docling pulls in torch, which belongs
    # only in the worker image (see Dockerfile.worker), never in the API image
    # or the test environment.
    from docling.datamodel.base_models import InputFormat
    from docling.datamodel.pipeline_options import PdfPipelineOptions
    from docling.document_converter import DocumentConverter, PdfFormatOption

    options = PdfPipelineOptions()
    options.do_ocr = False
    options.images_scale = 2.0
    options.generate_picture_images = True
    return DocumentConverter(
        format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=options)}
    )


def convert(source: Path, images_dir: Path) -> str:
    """Convert the PDF at *source* to markdown.

    Each picture Docling extracts is written as a PNG into *images_dir*, and the
    returned markdown links to them with relative URIs of the form
    ``images/<name>.png``.
    """
    from docling_core.types.doc import ImageRefMode

    document = _build_converter().convert(source).document
    return document.export_to_markdown(
        image_mode=ImageRefMode.REFERENCED,
        image_dir=images_dir,
        image_uri_prefix="images/",
    )
